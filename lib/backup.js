// Putting a backup back: "Upload a backup" on the Settings page. (Making one is backupFile() in lib/db.js.)
//
// The backup replaces the deck; the two are not mixed. The same card can have a different history in
// each, and there is no right way to join two histories. So before anything is replaced:
//
//   1. the file is checked    checkedCopy(): is it a backup of this app, whole, and not from a newer version?
//   2. you see what it holds  previewBackup(): its cards and its last review, beside those of your deck
//   3. your deck is kept      keepDeck(): a copy goes into data/earlier/, from where it can be brought back
//   4. it is replaced         replaceDeck(): in one transaction, so all of it or, if anything fails, nothing
//
// A backup may be somebody else's file, and a deck can name websites: a word list from a link has an
// address, and the settings hold the sites you allowed the app to get lists from. That answer is yours,
// not the file's. So the sites you allowed stay as they are, the backup's are not taken, and a linked
// list that came with the backup is not checked for changes until you allow its site on Discover.
//
// The app stays open throughout. The rows are copied into the open database, table by table, and the
// file itself is never put in the place of user.db: swapping a database file under a running program
// is what damages databases.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb, tx, migrate, ALL_DIRECTIONS, DATA_DIR, MIGRATIONS, USER_SCHEMA } from './db.js';
import { counts, nextCard } from './scheduler.js';
import { listNotes } from './notes.js';
import { stats } from './stats.js';
import { listTexts } from './texts.js';
import { toneState } from './tones.js';
import { listLists } from './wordlists.js';
import { repairReadings } from './list-updates.js';
import { soundListRow, forgetProblems } from './list-sources.js';
import { forgetRewrites } from './ai.js';
import { httpError } from './errors.js';
import { gone } from '../public/shared/messages.js';

const EARLIER = path.join(DATA_DIR, 'earlier'); // the decks that were replaced
const KEEP = 5;                                 // how many of them are kept; the oldest goes when there are more

const NOT_OURS = 'That isn’t a Mandarinmaxxing backup. Choose a .db file you saved with “Download a backup”.';
const DAMAGED = 'That backup is damaged and can’t be used. Your deck hasn’t changed.';

/** What a deck holds, in the few numbers by which you recognise it. */
const summaryOf = (db) => ({
  cards: db.prepare('SELECT COUNT(*) AS n FROM notes').get().n,
  reviews: db.prepare('SELECT COUNT(*) AS n FROM reviews').get().n,
  lastReview: db.prepare('SELECT MAX(ts) AS t FROM reviews').get().t,
  lastAdded: db.prepare('SELECT MAX(created_at) AS t FROM notes').get().t,
});

const tablesOf = (db) => db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all().map((t) => t.name);
const columnsOf = (db, table) => db.prepare(`PRAGMA main.table_info(${table})`).all();

/** What a column may hold, by the type our own tables give it. SQLite itself lets any value into any column. */
const MAY_HOLD = { TEXT: "'text', 'null'", INTEGER: "'integer', 'real', 'null'", REAL: "'integer', 'real', 'null'" };

// The values that would do harm unnoticed, by table: what must not be true of any row. A card in state 7, say,
// is a number like any other to SQLite, but no query of the app asks for state 7, so the card would never come back.
const LAST_DATE = 8.64e15; // in ms: the last moment a JavaScript date can hold
const notADate = (column) => `${column} NOT BETWEEN 0 AND ${LAST_DATE}`;
const badMemory = ['state NOT IN (0, 1, 2, 3)', notADate('due'), notADate('last_review'), 'stability NOT BETWEEN 0 AND 1e9',
  'difficulty NOT BETWEEN 0 AND 10', 'reps < 0', 'lapses < 0'].join(' OR '); // what the schedule keeps about a card or a tone pair (lib/fsrs.js)
const IMPOSSIBLE = {
  cards: `${badMemory} OR direction NOT IN (${ALL_DIRECTIONS.map((d) => `'${d}'`).join(', ')})`,
  tone_pairs: `${badMemory} OR ${notADate('met_at')}`,
  tone_answers: `"right" NOT IN (0, 1) OR practice NOT IN (0, 1) OR ${notADate('ts')}`,
  reviews: `rating NOT IN (1, 2, 3, 4) OR ${notADate('ts')} OR json_extract(prev, '$.state') NOT IN (0, 1, 2, 3)`, // prev: what "Undo" puts back
};

/**
 * Opens an uploaded file as a database we can copy from, or refuses it with a reason (400).
 * `work` receives the open copy and the place it is stored; the copy is deleted afterwards.
 *
 * The file is not trusted: anyone can send you a "backup". A database can hold more than rows. A
 * trigger is a command that runs by itself when a row changes, and a view is a query that runs when
 * read. A backup has neither. So a file with a trigger is refused, views are thrown away, and later only
 * the rows of our own tables are read.
 */
function checkedCopy(bytes, work) {
  // every SQLite file starts with these words
  if (!Buffer.isBuffer(bytes) || bytes.subarray(0, 16).toString('latin1') !== 'SQLite format 3\0') throw httpError(400, NOT_OURS);
  const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-upload-')), file = path.join(dir, 'backup.db');
  let copy;
  try {
    writeFileSync(file, bytes);
    copy = new DatabaseSync(file);
    try {
      copy.exec('PRAGMA trusted_schema = OFF'); // nothing written in the file's own tables may call our functions
      const things = copy.prepare('SELECT type, name, rootpage FROM sqlite_master').all();
      const notes = columnsOf(copy, 'notes').map((c) => c.name);
      // rootpage is where in the file a table starts; a "virtual" table, run by a piece of program instead of stored, has none
      const runs = things.some((t) => t.type === 'trigger' || (t.type === 'table' && !t.rootpage));
      // Our cards have these three columns. (card_key is not asked for: a backup from the app's first weeks has none yet, and gets it below.)
      if (runs || !['hanzi', 'pinyin', 'english'].every((c) => notes.includes(c))) throw httpError(400, NOT_OURS);
      if (copy.prepare('PRAGMA integrity_check(1)').get().integrity_check !== 'ok') throw httpError(400, DAMAGED);
      if (copy.prepare('PRAGMA user_version').get().user_version > MIGRATIONS.length) {
        throw httpError(400, 'That backup comes from a newer version of the app. Update the app and try again.');
      }
      for (const { name } of things.filter((t) => t.type === 'view')) copy.exec(`DROP VIEW "${name.replaceAll('"', '""')}"`);
      // An older backup is brought up to date the way an older deck is when the app starts (openDb() in lib/db.js).
      copy.exec(USER_SCHEMA);
      migrate(copy);
      const db = openDb();
      for (const table of tablesOf(db)) {
        const there = columnsOf(copy, table).map((c) => c.name), ours = columnsOf(db, table);
        if (!ours.every((c) => there.includes(c.name))) throw httpError(400, DAMAGED);
        const wrong = ours.map((c) => `typeof("${c.name}") NOT IN (${MAY_HOLD[c.type]})`).join(' OR ');
        if (copy.prepare(`SELECT 1 FROM "${table}" WHERE ${wrong} LIMIT 1`).get()) throw httpError(400, DAMAGED);
        if (IMPOSSIBLE[table] && copy.prepare(`SELECT 1 FROM "${table}" WHERE ${IMPOSSIBLE[table]} LIMIT 1`).get()) throw httpError(400, DAMAGED);
      }
      // A word list is one of the catalogue, or comes from an address the app would accept today (https, a public site).
      if (!copy.prepare('SELECT id, url FROM word_lists').all().every(soundListRow)) throw httpError(400, DAMAGED);
    } catch (e) {
      if (e.status) throw e;
      console.error('The uploaded backup could not be read:', e.message);
      throw httpError(400, DAMAGED); // SQLite could not make sense of the file
    }
    return work(copy, file);
  } finally {
    if (copy?.isOpen) copy.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

/** What uploading this backup would do, for the page to show first. Nothing is changed. */
export function previewBackup(bytes, db = openDb()) {
  return { backup: checkedCopy(bytes, summaryOf), now: summaryOf(db) };
}

/** Puts a copy of the present deck into data/earlier/. Returns its path, or null when there is nothing worth keeping. */
function keepDeck(db) {
  const { cards, reviews } = summaryOf(db);
  if (!cards && !reviews) return null;
  mkdirSync(EARLIER, { recursive: true });
  const file = path.join(EARLIER, `deck-${Date.now()}.db`); // the time is in the name: that is how the page knows when
  db.prepare('VACUUM INTO ?').run(file); // a complete copy, as backupFile() makes; it fails if the file exists already
  return file;
}

/** Copies every row of the checked copy at `file` over the deck. All of it or, if anything fails, none of it. */
function replaceDeck(file, db) {
  let attached = false;
  try {
    // Both must be set outside the transaction. While foreign keys are off, tables can be emptied and
    // filled in any order; whether all the links between them are right is asked once, at the end.
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare('ATTACH DATABASE ? AS upload').run(file);
    attached = true;
    tx(db, () => {
      // Which sites the app may contact is your answer, not the file's: somebody else's backup could name any site.
      // The answer is one row of the settings table. Yours is read before the tables are replaced, and put back after.
      const sites = db.prepare("SELECT value FROM settings WHERE key = 'linkHosts'").get();
      for (const table of tablesOf(db)) {
        const columns = columnsOf(db, table).map((c) => `"${c.name}"`).join(', ');
        db.exec(`DELETE FROM main."${table}"; INSERT INTO main."${table}"(${columns}) SELECT ${columns} FROM upload."${table}"`);
      }
      db.exec("DELETE FROM settings WHERE key = 'linkHosts'");
      if (sites) db.prepare("INSERT INTO settings(key, value) VALUES('linkHosts', ?)").run(sites.value);
      if (db.prepare('PRAGMA main.foreign_key_check').get()) throw new Error('a row points at one that is not there');
      // A backup made by an older version holds the pinyin that version gave its word lists (便宜 as "biàn yí").
      // The backup says by itself whether it has been put right, so this does nothing to one that has.
      const repaired = repairReadings(Date.now(), db);
      if (repaired) console.log(`Word lists: the pinyin of ${repaired} word${repaired === 1 ? '' : 's'} in the backup was corrected (see each list’s record of changes).`);
      // The rows are in, but nothing is final yet. So the pages are tried on them: what the app cannot work
      // with is found now, while it can still be taken back, and not when you open Review tomorrow.
      nextCard(); counts(); stats(); listLists(); listNotes(); listTexts(); toneState();
    });
    // What the app remembered, only while it runs, about the deck there was: why a list's source failed, answers the AI rewrote.
    forgetProblems();
    forgetRewrites();
  } catch (e) {
    console.error('The backup could not be put in place, so nothing was changed:', e);
    throw httpError(400, DAMAGED);
  } finally {
    db.exec('PRAGMA foreign_keys = ON'); // first, and whatever went wrong: without it, deleting a card would leave its reviews behind
    if (attached) db.exec('DETACH DATABASE upload');
  }
}

/** Replaces your deck by this backup, after keeping a copy of it. Returns what the deck holds now, and whether a copy was kept. */
export function uploadBackup(bytes, db = openDb()) {
  return checkedCopy(bytes, (copy, file) => {
    copy.close(); // everything is in the file now, and the file is read through the deck's own connection
    const kept = keepDeck(db);
    try { replaceDeck(file, db); } catch (e) {
      if (kept) rmSync(kept, { force: true }); // nothing was replaced, so there is nothing to go back to
      throw e;
    }
    for (const { at } of earlierFiles().slice(KEEP)) rmSync(fileOf(at), { force: true });
    return { now: summaryOf(db), kept: Boolean(kept) };
  });
}

// ---------- the decks that were replaced ----------
const fileOf = (at) => path.join(EARLIER, `deck-${at}.db`);
/** The kept decks, newest first: [{ at }], where `at` is when it was replaced. */
const earlierFiles = () => (existsSync(EARLIER) ? readdirSync(EARLIER) : [])
  .map((name) => /^deck-(\d{1,15})\.db$/.exec(name)).filter(Boolean).map((m) => ({ at: Number(m[1]) })).sort((a, b) => b.at - a.at);

/** The same with what each holds, for the page. One that cannot be read is left out. */
export function earlierDecks() {
  return earlierFiles().flatMap(({ at }) => {
    let deck;
    try {
      deck = new DatabaseSync(fileOf(at), { readOnly: true });
      return [{ at, ...summaryOf(deck) }];
    } catch (e) { console.error(`The earlier deck ${fileOf(at)} cannot be read:`, e.message); return []; } finally { deck?.close(); }
  });
}

/** Brings a replaced deck back. It is an upload like any other, so the deck it replaces is kept in its turn. */
export function bringBack(at, db = openDb()) {
  if (!earlierFiles().some((e) => e.at === at)) throw httpError(404, gone('deck'));
  return uploadBackup(readFileSync(fileOf(at)), db);
}
