// Builds data/reference.db from three open datasets (downloaded into data/raw/ on first run):
//   CC-CEDICT        dictionary: word -> pinyin + English definitions
//   Make Me a Hanzi  per-character decomposition, radical and etymology
//   complete-hsk     HSK word list with level and frequency rank (used for suggestions)
// Safe to re-run: it only rebuilds reference data. Your cards (data/user.db) are opened, to reach
// the dictionary through the app's own code. No card is changed; but opening the deck brings its
// tables up to date with this version of the app, exactly as starting the app does (MIGRATIONS in lib/db.js).
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { openDb, tx, DATA_DIR } from '../lib/db.js';

const RAW = path.join(DATA_DIR, 'raw');
const SOURCES = {
  'cedict.txt.gz': 'https://www.mdbg.net/chinese/export/cedict/cedict_1_0_ts_utf-8_mdbg.txt.gz',
  'makemeahanzi.txt': 'https://raw.githubusercontent.com/skishore/makemeahanzi/master/dictionary.txt',
  'hsk.json': 'https://raw.githubusercontent.com/drkameleon/complete-hsk-vocabulary/main/complete.json',
};

// --if-missing: do nothing when the dictionary is already built. install.sh and the launcher
// call it this way on every start, so the download happens once.
if (process.argv.includes('--if-missing') && openDb().prepare('SELECT 1 FROM ref.dict LIMIT 1').get()) process.exit(0);
if (process.argv.includes('--if-missing')) console.log('Building the dictionary (about 16 MB to download, a minute or so; first time only)…');

mkdirSync(RAW, { recursive: true });
for (const [file, url] of Object.entries(SOURCES)) {
  const dest = path.join(RAW, file);
  if (existsSync(dest)) continue;
  console.log(`downloading ${file} …`);
  // Give up after two minutes without an answer, instead of waiting for ever on a dead connection.
  const res = await fetch(url, { signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`download failed (${res.status}) for ${url}`);
  // Written under another name and renamed when complete: a download cut off half-way never
  // leaves a file that the next run would take for a finished one.
  writeFileSync(dest + '.part', Buffer.from(await res.arrayBuffer()));
  renameSync(dest + '.part', dest);
}

/** Reads a downloaded file. One that cannot be read is deleted, so that running this again downloads it afresh. */
function raw(file, read) {
  const dest = path.join(RAW, file);
  try { return read(readFileSync(dest)); } catch (e) {
    rmSync(dest, { force: true });
    throw new Error(`${file} could not be read (${e.message}). It was deleted: run this again to download it afresh.`);
  }
}
// Read before anything is deleted from the dictionary, so a damaged file stops the run with the old dictionary intact.
const cedict = raw('cedict.txt.gz', (bytes) => gunzipSync(bytes).toString('utf8'));
const hanzi = raw('makemeahanzi.txt', (bytes) => bytes.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line)));
const hsk = raw('hsk.json', (bytes) => JSON.parse(bytes.toString('utf8')));

const db = openDb();
tx(db, () => {
  db.exec('DELETE FROM ref.dict; DELETE FROM ref.chars; DELETE FROM ref.hsk;');

  // CC-CEDICT line format:  繁體 简体 [pin1 yin1] /definition 1/definition 2/
  const insDict = db.prepare('INSERT INTO ref.dict(simp, trad, pinyin, defs) VALUES(?, ?, ?, ?)');
  let n = 0;
  for (const line of cedict.split('\n')) {
    const m = /^(\S+) (\S+) \[([^\]]*)\] \/(.*)\/\s*$/.exec(line);
    if (!m) continue;
    insDict.run(m[2], m[1], m[3], m[4]); n++;
  }
  console.log(`dictionary entries: ${n}`);

  // Make Me a Hanzi: one JSON object per line.
  const insChar = db.prepare('INSERT OR REPLACE INTO ref.chars VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)');
  n = 0;
  for (const c of hanzi) {
    const e = c.etymology || {};
    insChar.run(c.character, c.definition ?? null, (c.pinyin || []).join(','), c.decomposition ?? null, c.radical ?? null,
      e.type ?? null, e.hint ?? null, e.semantic ?? null, e.phonetic ?? null);
    n++;
  }
  console.log(`characters: ${n}`);

  // HSK list. level: prefer the current standard ("new-N", where 7 means bands 7-9).
  const insHsk = db.prepare('INSERT OR REPLACE INTO ref.hsk VALUES(?, ?, ?, ?, ?)');
  n = 0;
  for (const w of hsk) {
    const lv = (prefix) => { const l = w.level.find((x) => x.startsWith(prefix + '-')); return l ? +l.split('-')[1] : null; };
    const f = w.forms?.[0];
    insHsk.run(w.simplified, lv('new') ?? lv('newest') ?? lv('old'), w.frequency ?? null,
      f?.transcriptions?.pinyin ?? '', (f?.meanings || []).slice(0, 3).join('; '));
    n++;
  }
  console.log(`HSK words: ${n}`);
});
console.log('reference data ready → data/reference.db');
