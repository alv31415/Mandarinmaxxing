// Builds data/reference.db from three open datasets (downloaded into data/raw/ on first run):
//   CC-CEDICT        dictionary: word -> pinyin + English definitions
//   Make Me a Hanzi  per-character decomposition, radical and etymology
//   complete-hsk     HSK word list with level and frequency rank (used for suggestions)
// Safe to re-run: it only rebuilds reference data. Your cards (data/user.db) are opened, to reach
// the dictionary through the app's own code. No card is changed; but opening the deck brings its
// tables up to date with this version of the app, exactly as starting the app does (MIGRATIONS in lib/db.js).
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import path from 'node:path';
import { openDb, tx, DATA_DIR } from '../lib/db.js';
import { download } from './download.js';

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
  // Gives up when nothing arrives for a minute, and never leaves a half-downloaded file behind (scripts/download.js).
  await download(url, dest);
}

/** What to throw when a downloaded file is damaged. The file is deleted, so that running this again downloads it afresh. */
function unreadable(file, why) {
  rmSync(path.join(RAW, file), { force: true });
  return new Error(`${file} could not be read (${why}). It was deleted: run this again to download it afresh.`);
}
/** Reads a downloaded file; one that cannot be read is treated as damaged. */
function raw(file, read) {
  try { return read(readFileSync(path.join(RAW, file))); } catch (e) { throw unreadable(file, e.message); }
}
/**
 * A file can open perfectly well and still not be the right file: a café's log-in page saved in its
 * place, or a download that was only the first part. Each dataset is therefore also counted: far
 * fewer rows than it really has means it is damaged. Thrown inside the transaction below, this
 * undoes everything stored so far, and the dictionary you had is back as it was.
 */
function atLeast(count, least, file, what) {
  if (count < least) throw unreadable(file, `it holds only ${count} ${what}, far fewer than the real file`);
}
// Read before anything is deleted from the dictionary, so a damaged file stops the run with the old dictionary intact.
const cedict = raw('cedict.txt.gz', (bytes) => gunzipSync(bytes).toString('utf8'));
const hanzi = raw('makemeahanzi.txt', (bytes) => bytes.toString('utf8').split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line)));
const hsk = raw('hsk.json', (bytes) => JSON.parse(bytes.toString('utf8')));
// A file can also be perfectly good JSON about something else (a website's "Not Found" message, say).
// So each entry is looked at for the parts the code below relies on. Without this the run would stop
// halfway with an error about the code, the file would stay, and every later run would stop the same way.
if (!hanzi.every((c) => typeof c?.character === 'string' && (c.pinyin == null || Array.isArray(c.pinyin)))) throw unreadable('makemeahanzi.txt', 'its lines are not characters');
if (!Array.isArray(hsk) || !hsk.every((w) => typeof w?.simplified === 'string' && Array.isArray(w.level))) throw unreadable('hsk.json', 'it is not a list of words');

const db = openDb();
// tx() makes everything inside it one single change (a "transaction"): if anything fails on the way,
// all of it is undone and the old dictionary stays.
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
  atLeast(n, 50000, 'cedict.txt.gz', 'entries'); // the real one has over 120,000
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
  atLeast(n, 5000, 'makemeahanzi.txt', 'characters'); // the real one has over 9,000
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
  atLeast(n, 5000, 'hsk.json', 'words'); // the real one has about 11,000
  console.log(`HSK words: ${n}`);
});
console.log('reference data ready → data/reference.db');
