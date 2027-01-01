// Downloads one file for scripts/setup.js, so that a bad connection can never leave a damaged file
// that looks finished, and can never make the set-up wait for ever.
import { createWriteStream, renameSync, rmSync } from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

/**
 * Saves what is at `url` as `dest`.
 *
 * It is written under another name (dest + '.part') and renamed when complete: if the connection
 * drops, the next run does not find a file and downloads it again.
 *
 * `quiet` is how long, in ms, nothing may arrive before we give up. It is a limit on silence, not on
 * the whole download: a file may take minutes on a slow line, and that is fine as long as something
 * keeps arriving. Every piece that arrives sets the clock back to zero.
 *
 * `most` is how large the file may be, in bytes. The largest we ask for is about 10 MB, so something many
 * times that size is not our file, and must not fill the disk.
 */
export async function download(url, dest, { quiet = 60_000, most = 500 * 1024 * 1024 } = {}) {
  const part = dest + '.part';
  const giveUp = new AbortController(); // calling giveUp.abort() ends the request, wherever it is
  let clock;
  const restart = () => {
    clearTimeout(clock);
    clock = setTimeout(() => giveUp.abort(new Error(`nothing arrived for ${Math.round(quiet / 1000)} seconds`)), quiet);
  };
  restart();
  try {
    const res = await fetch(url, { signal: giveUp.signal });
    if (!res.ok) throw new Error(`the server answered ${res.status}`);
    // each piece of the file passes through here on its way to the disk, to restart the clock and to be counted
    let size = 0;
    const watch = new Transform({ transform(piece, _, done) {
      restart();
      size += piece.length;
      if (size > most) done(new Error(`it is larger than ${Math.round(most / 1024 / 1024)} MB`)); else done(null, piece);
    } });
    await pipeline(Readable.fromWeb(res.body), watch, createWriteStream(part));
    renameSync(part, dest);
  } catch (e) {
    rmSync(part, { force: true });
    const why = giveUp.signal.aborted ? giveUp.signal.reason.message : e.cause?.message || e.message;
    throw new Error(`Could not download ${url}: ${why}`, { cause: e });
  } finally { clearTimeout(clock); }
}
