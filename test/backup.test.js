// Uploading a backup (lib/backup.js): the deck is replaced whole, or not at all, and can be brought back.
// Run all tests with: npm test
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { openDb, backupFile, setSettings, getSettings, MIGRATIONS } from '../lib/db.js';
import { createNote, deleteNote, getNote, listNotes, updateNote } from '../lib/notes.js';
import { createText, listTexts } from '../lib/texts.js';
import { answer } from '../lib/scheduler.js';
import { deckIndex } from '../lib/breakdown.js';
import { answerTone, nextTone, toneState } from '../lib/tones.js';
import { fetchList, addLink, listLists } from '../lib/wordlists.js';
import { checkLists, listChanges, repairReadings } from '../lib/list-updates.js';
import { allowSite } from '../lib/list-sources.js';
import { previewBackup, uploadBackup, earlierDecks, bringBack } from '../lib/backup.js';

const db = openDb(), earlier = path.join(process.env.MANDARIN_DATA_DIR, 'earlier');
// An upload is unpacked in the computer's temporary folder. Here that is this file's own throwaway folder: in the shared
// one, the test that nothing is left behind would also see the uploads of test files running at the same time.
process.env.TMPDIR = process.env.MANDARIN_DATA_DIR;
afterEach(() => rmSync(earlier, { recursive: true, force: true }));

/** Every row of every table, to compare whole decks. (The settings by name: the row with the sites you allowed is put back last, and order means nothing there.) */
const everything = () => Object.fromEntries(db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all()
  .map(({ name }) => [name, db.prepare(`SELECT * FROM main."${name}"${name === 'settings' ? ' ORDER BY key' : ''}`).all().map((r) => ({ ...r }))]));
/** A backup changed by `work`, as bytes. */
function altered(bytes, work) {
  const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-altered-')), file = path.join(dir, 'x.db');
  try {
    writeFileSync(file, bytes);
    const copy = new DatabaseSync(file, { enableForeignKeyConstraints: false });
    work(copy); copy.close();
    return readFileSync(file);
  } finally { rmSync(dir, { recursive: true }); }
}
const HSK_FILE = 'No.,Word,Pinyin,Meaning\n1,便宜,piányi,cheap\n2,苹果,píngguǒ,apple\n';
const LINK = 'https://lists.example/words.csv';
const linked = async () => ({ text: '中文,English\n葡萄,grape\n草莓,strawberry\n', etag: '"v1"', modified: '' });
/**
 * A backup in which an index no longer agrees with its table. An index is a sorted copy of one column with a
 * pointer to each row, here the time of every answer. Its entries sit at the end of its page, so changing the last
 * byte of the page changes one entry, and the index then says something else than the table does.
 * Every row can still be read, so only SQLite's own check of the whole file (integrity_check) notices.
 */
function withIndexDamaged(bytes) {
  let at;
  altered(bytes, (copy) => {
    const size = copy.prepare('PRAGMA page_size').get().page_size;
    at = copy.prepare("SELECT rootpage FROM sqlite_master WHERE name = 'reviews_ts'").get().rootpage * size - 1;
  });
  const damaged = Buffer.from(bytes);
  damaged[at] ^= 0x06;
  return damaged;
}
/** A deck with something in every table the app writes without an AI: cards, a review, a tag, a text, a tone pair, a mix-up, a split, both kinds of word list, settings. */
async function fill() {
  const id = createNote({ hanzi: '桌子', english: 'table', tags: ['家'] });
  createText({ title: '静夜思', lines: [{ hanzi: '床前明月光', english: 'Before my bed, the bright moonlight' }] });
  answer(getNote(id).cards[0].id, 3, { now: Date.now() - DAY });
  const asked = nextTone({ now: Date.now() - DAY });
  answerTone({ pair: asked.question.pair, heard: asked.question.pair, word: asked.question.word.hanzi, reps: 0 }, { now: Date.now() - DAY });
  db.prepare("INSERT INTO mixups(note_id, word, count, last_at) VALUES(?, '椅子', 2, 5)").run(id);
  db.prepare("INSERT INTO splits(text, words) VALUES('把手洗干净', '[\"把\",\"手\",\"洗\",\"干净\"]')").run();
  await fetchList('hsk-1', { download: async () => HSK_FILE }, db);
  setSettings({ newPerDay: 33, listening: true, linkHosts: ['lists.example'] });
  await addLink(LINK, { name: 'Fruit', download: linked }, db);
  repairReadings(Date.now(), db); // a deck this version has opened carries the mark that its lists' pinyin is right
  return id;
}

test('a backup brings back everything: cards, schedule, history, texts, tones, lists and settings; and going back undoes it', async () => {
  const id = await fill(), then = everything(), backup = backupFile();
  for (const table of ['notes', 'cards', 'reviews', 'tags', 'note_tags', 'texts', 'text_lines', 'settings', 'word_lists', 'list_words', 'splits', 'mixups', 'tone_pairs', 'tone_answers']) {
    assert.ok(then[table].length, `the test deck has something in ${table}`);
  }
  updateNote(id, { hanzi: '椅子', english: 'chair' });
  createNote({ hanzi: '面包', english: 'bread' });
  setSettings({ newPerDay: 5 });
  db.exec('DELETE FROM tone_pairs; DELETE FROM splits');
  assert.equal(deckIndex().exact.has('桌子'), false); // asked now, so that the app remembers this deck's words (lib/breakdown.js)
  assert.equal(toneState().pairs.filter((p) => p.met).length, 0);
  const now = everything();
  const seen = previewBackup(backup);
  assert.deepEqual([seen.backup.cards, seen.backup.reviews, seen.now.cards], [2, 1, 3]);
  assert.deepEqual(everything(), now, 'looking changes nothing');
  assert.equal(existsSync(earlier), false);

  const done = uploadBackup(backup);
  assert.deepEqual([done.now.cards, done.kept], [2, true]);
  assert.deepEqual(everything(), then);
  assert.deepEqual([getSettings().newPerDay, listTexts().length, toneState().pairs.filter((p) => p.met).length], [33, 1, 1]);
  assert.equal(deckIndex().exact.get('桌子'), id, 'what was remembered about the deck before is forgotten');
  assert.equal(deckIndex().exact.has('面包'), false);
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  deleteNote(id);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM reviews').get().n, 0, 'deleting still takes the reviews along');

  const [kept] = earlierDecks();
  assert.equal(kept.cards, 3);
  bringBack(kept.at);
  assert.deepEqual(everything(), now);
  assert.equal(earlierDecks().length, 2, 'and the deck left behind is kept too');
  assert.throws(() => bringBack(12345), { status: 404 });
});

test('a file that is not a sound backup of this app is refused, and the deck stays as it was', async () => {
  await fill();
  const good = backupFile(), before = everything();
  const cases = [
    ['not a database', Buffer.from('Chinese,English\n你好,hello'), /isn’t a Mandarinmaxxing backup/], ['empty', Buffer.alloc(0), /isn’t a Mandarinmaxxing backup/],
    ['another app', altered(good, (d) => d.exec('ALTER TABLE notes RENAME COLUMN hanzi TO spanish')), /isn’t a Mandarinmaxxing backup/],
    ['cut short', good.subarray(0, good.length >> 1), /damaged/],
    ['a newer version', altered(good, (d) => d.exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}`)), /newer version/],
    ['a trigger', altered(good, (d) => d.exec('CREATE TRIGGER t AFTER INSERT ON notes BEGIN DELETE FROM cards; END')), /isn’t a Mandarinmaxxing backup/],
    ['a table run by a module', altered(good, (d) => d.exec('CREATE VIRTUAL TABLE extra USING fts5(x)')), /isn’t a Mandarinmaxxing backup/],
    ['bytes instead of text', altered(good, (d) => d.exec("UPDATE notes SET english = x'00ff' WHERE id = 1")), /damaged/],
    ['a review of a card that is not there', altered(good, (d) => d.exec('UPDATE reviews SET card_id = 9999')), /damaged/],
    ['a state there is not', altered(good, (d) => d.exec('UPDATE cards SET state = 7')), /damaged/],
    ['a stability below zero', altered(good, (d) => d.exec('UPDATE cards SET stability = -5')), /damaged/],
    ['a date no calendar has', altered(good, (d) => d.exec('UPDATE cards SET due = 9e15')), /damaged/],
    ['a kind of card there is not', altered(good, (d) => d.exec("UPDATE cards SET direction = 'up' WHERE id = 1")), /damaged/],
    ['a grade there is not', altered(good, (d) => d.exec('UPDATE reviews SET rating = 9')), /damaged/],
    ['a history with such a state', altered(good, (d) => d.exec("UPDATE reviews SET prev = json_set(prev, '$.state', 7)")), /damaged/],
    ['a tone pair with such a state', altered(good, (d) => d.exec('UPDATE tone_pairs SET state = 7')), /damaged/],
    ['a tone answer that is neither right nor wrong', altered(good, (d) => d.exec('UPDATE tone_answers SET right = 5')), /damaged/],
    ['a history the app cannot read', altered(good, (d) => d.exec("UPDATE reviews SET prev = '{'")), /damaged/],
    ['an index that disagrees with its table', withIndexDamaged(good), /damaged/],
    ['a table without one of its columns', altered(good, (d) => d.exec('ALTER TABLE cards DROP COLUMN lapses')), /damaged/],
    // a deck can name websites, so the lists are looked at: only lists the app itself could have written
    ['a list that is neither ready-made nor from a link', altered(good, (d) => d.exec("UPDATE word_lists SET id = 'mine' WHERE id = 'hsk-1'")), /damaged/],
    ['a ready-made list with an address of its own', altered(good, (d) => d.exec("UPDATE word_lists SET url = 'https://elsewhere.example/x.csv' WHERE id = 'hsk-1'")), /damaged/],
    ['a linked list without https', altered(good, (d) => d.exec("UPDATE word_lists SET url = 'http://lists.example/words.csv' WHERE id LIKE 'link-%'")), /damaged/],
    ['a linked list inside your own network', altered(good, (d) => d.exec("UPDATE word_lists SET url = 'https://192.168.1.1/words.csv' WHERE id LIKE 'link-%'")), /damaged/],
    ['a change waiting that cannot be read', altered(good, (d) => d.exec("UPDATE word_lists SET pending = '{' WHERE id = 'hsk-1'")), /damaged/],
  ];
  const quiet = console.error;
  console.error = () => {};
  try {
    for (const [why, bytes, reason] of cases) {
      assert.throws(() => uploadBackup(bytes), (e) => e.status === 400 && reason.test(e.message), why);
      assert.deepEqual(everything(), before, why);
      assert.deepEqual(earlierDecks(), [], why);
      assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1, why);
    }
  } finally { console.error = quiet; }
  assert.deepEqual(readdirSync(tmpdir()).filter((f) => f.startsWith('mandarin-upload-')), []);
  assert.equal(uploadBackup(good).now.cards, 2, 'and the app can still take a good one');
});

test('when the file cannot even be attached, the links between the tables are checked again afterwards', async () => {
  await fill();
  const good = backupFile(), before = everything(), quiet = console.error;
  db.exec("ATTACH DATABASE ':memory:' AS upload"); // the name is taken, so attaching the file under it fails
  console.error = () => {};
  try { assert.throws(() => uploadBackup(good), { status: 400 }); } finally { console.error = quiet; db.exec('DETACH DATABASE upload'); }
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  assert.deepEqual([everything(), earlierDecks()], [before, []]);
  assert.equal(uploadBackup(good).now.cards, 2);
});

test('a backup from before word lists, tones and other later additions is brought up to date', async () => {
  createNote({ hanzi: '桌子', english: 'table' });
  createText({ title: '静夜思', lines: [{ hanzi: '床前明月光', english: 'Before my bed, the bright moonlight' }] });
  const old = altered(backupFile(), (d) => d.exec(`DROP TABLE list_words; DROP TABLE word_lists; DROP TABLE list_changes; DROP TABLE tone_pairs; DROP TABLE tone_answers;
    DROP TABLE splits; DROP TABLE mixups; ALTER TABLE ai_cache DROP COLUMN model; ALTER TABLE texts DROP COLUMN tag;
    INSERT INTO suggestions(hanzi, source, created_at) VALUES('太阳', 'claude', 0); PRAGMA user_version = 3`));
  createNote({ hanzi: '面包', english: 'bread' });
  uploadBackup(old);
  assert.equal(db.prepare('SELECT source FROM suggestions').get().source, 'ai');
  assert.equal(listTexts()[0].title, '静夜思');
  assert.equal(db.prepare('SELECT tag FROM texts').get().tag, '静夜思');
  assert.equal(listNotes().length, 2);
  assert.equal(listLists().lists.filter((l) => l.fetched).length, 0);
});

test('an old backup does not add listening cards while listening is off, and does when the backup has it on', async () => {
  const id = createNote({ hanzi: '桌子', english: 'table' });
  const listen = () => db.prepare("SELECT COUNT(*) n FROM cards WHERE direction = 'listen'").get().n;
  // a backup from before listening cards (version 2 of the deck): two cards per note
  const old = (settings) => altered(backupFile(), (d) => d.exec(`DELETE FROM cards WHERE direction = 'listen'; DELETE FROM settings WHERE key = 'listening'; ${settings} PRAGMA user_version = 2`));
  uploadBackup(old(''));
  assert.deepEqual([getSettings().listening, listen(), getNote(id).cards.length], [false, 0, 2], 'before, every note came back with a listening card nobody asked for');
  uploadBackup(old("INSERT INTO settings VALUES('listening', 'true');"));
  assert.deepEqual([getSettings().listening, listen()], [true, 1]);
  setSettings({ listening: false });
});

test('a backup made before 便宜 was read correctly gets the pinyin corrections, and the record says so', async () => {
  await fill();
  const old = altered(backupFile(), (d) => d.exec("UPDATE list_words SET pinyin = 'biàn yí' WHERE hanzi = '便宜'; DELETE FROM settings WHERE key LIKE 'repaired:%'"));
  const quiet = console.log;
  console.log = () => {};
  try { uploadBackup(old); } finally { console.log = quiet; }
  assert.equal(db.prepare("SELECT pinyin FROM list_words WHERE hanzi = '便宜'").get().pinyin, 'pián yi');
  assert.deepEqual(listChanges('hsk-1', db).map((c) => c.hanzi), ['便宜']);
});

test('the sites you allowed are yours: a backup brings its lists, but not anybody’s yes', async () => {
  await fill();
  // somebody else's backup: a list from their site, and their yes to it and to another
  const theirs = altered(backupFile(), (d) => d.exec(`UPDATE settings SET value = '["lists.example","tracker.example"]' WHERE key = 'linkHosts'`));
  db.exec('DELETE FROM word_lists');
  setSettings({ linkHosts: ['mine.example'] });
  // something the app remembers, only while it runs, about a list of the deck there is now
  await fetchList('hsk-1', { download: async () => HSK_FILE }, db);
  const quiet = console.error;
  console.error = () => {};
  try { await checkLists({ download: async () => { throw Object.assign(new Error('There is no file at that address.'), { status: 502, answered: true }); }, force: true }, db); } finally { console.error = quiet; }
  const list = (id) => listLists(Date.now(), db).lists.find((l) => l.id === id || (id === 'link' && l.link));
  assert.match(list('hsk-1').fetched.checkProblem, /no file/);

  uploadBackup(theirs);
  assert.deepEqual(getSettings().linkHosts, ['mine.example'], 'your sites stay; theirs are not taken');
  assert.equal(list('hsk-1').fetched.checkProblem, null, 'what was wrong with the other deck’s list is forgotten');
  assert.deepEqual([list('link').source, list('link').siteAgreed], ['lists.example', false]);
  let asked = [];
  const source = async (entry) => { asked.push(entry.id ?? entry); return { unchanged: true }; };
  await checkLists({ download: source, force: true }, db);
  assert.deepEqual(asked, ['hsk-1'], 'the linked list’s site is not contacted');
  allowSite('lists.example', db);
  asked = [];
  await checkLists({ download: source, force: true }, db);
  assert.equal(asked.length, 2, 'until you allow it');

  // with no site allowed at all, none appears either
  db.exec("DELETE FROM settings WHERE key = 'linkHosts'");
  uploadBackup(theirs);
  assert.deepEqual(getSettings().linkHosts, []);
});

test('a view in a backup is thrown away, so nothing a view makes up reaches the deck', async () => {
  const id = await fill(), good = backupFile();
  // the table of mix-ups is gone, and a view of the same name pretends to be it
  const bytes = altered(good, (d) => d.exec(`DROP TABLE mixups; CREATE VIEW mixups AS SELECT ${id} AS note_id, '假的' AS word, 5 AS count, 1 AS last_at`));
  const before = db.prepare('SELECT COUNT(*) AS n FROM notes').get().n;
  assert.equal(uploadBackup(bytes).now.cards, before);
  assert.deepEqual(db.prepare('SELECT * FROM mixups').all(), []);
});

test('the last five replaced decks are kept, and an empty one is not', async () => {
  const id = await fill(), backup = backupFile();
  for (let i = 0; i < 7; i++) { updateNote(id, { english: `table ${i}` }); uploadBackup(backup); await new Promise((r) => setTimeout(r, 2)); }
  assert.equal(earlierDecks().length, 5);
  db.exec('DELETE FROM notes; DELETE FROM reviews');
  assert.equal(uploadBackup(backup).kept, false);
});

test('copies dated in the future, from a day the clock was wrong, do not push out the deck just replaced', async () => {
  const id = await fill(), backup = backupFile(), future = Date.now() + 400 * DAY;
  mkdirSync(earlier, { recursive: true });
  for (let i = 0; i < 6; i++) writeFileSync(path.join(earlier, `deck-${future + i}.db`), backup);
  for (let i = 0; i < 7; i++) { updateNote(id, { english: `table ${i}` }); uploadBackup(backup); await new Promise((r) => setTimeout(r, 2)); }
  const kept = earlierDecks().map((d) => d.at);
  assert.equal(kept.filter((at) => at > Date.now()).length, 6, 'they stay, and are listed');
  const real = kept.filter((at) => at <= Date.now());
  assert.equal(real.length, 5);
  bringBack(real[0]);
  assert.equal(getNote(id).english, 'table 6', 'the newest is the deck that was replaced last');
});

test('an old copy that cannot be deleted does not turn a replaced deck into an error', async () => {
  const id = await fill(), backup = backupFile();
  mkdirSync(path.join(earlier, 'deck-1.db', 'x'), { recursive: true }); // the oldest "copy": a folder with something in it
  const quiet = console.error, said = [];
  console.error = (...words) => said.push(words.join(' '));
  try {
    for (let i = 0; i < 6; i++) { updateNote(id, { english: `table ${i}` }); assert.equal(uploadBackup(backup).kept, true); await new Promise((r) => setTimeout(r, 2)); }
  } finally { console.error = quiet; }
  assert.ok(said.some((line) => /older copy in data\/earlier could not be deleted/.test(line)));
});

test('over HTTP: download, look, upload and go back; another website cannot', () => withServer(async ({ base }) => {
  await fill();
  const file = Buffer.from(await (await fetch(`${base}/api/backup`)).arrayBuffer());
  const post = (where, body, headers = {}) => fetch(`${base}/api/backup${where}`, { method: 'POST', body, headers });
  createNote({ hanzi: '面包', english: 'bread' });
  assert.equal((await post('', file, { 'sec-fetch-site': 'cross-site' })).status, 403);
  assert.equal((await post('/preview', Buffer.from('x'))).status, 400);
  assert.deepEqual(Object.values(await (await post('/preview', file)).json()).map((d) => d.cards), [2, 3]);
  assert.equal((await (await post('', file)).json()).now.cards, 2);
  const { decks } = await (await fetch(`${base}/api/backup/earlier`)).json();
  assert.equal((await post(`/earlier/${decks[0].at}`)).status, 200);
  assert.equal(listNotes().length, 3);
  assert.equal((await post('/earlier/..%2f..%2fuser')).status, 404);
  // "Allow" over HTTP: only the site of a linked list you have
  const allow = (site) => fetch(`${base}/api/lists/sites/allow`, { method: 'POST', body: JSON.stringify({ site }), headers: { 'content-type': 'application/json' } });
  assert.equal((await allow('elsewhere.example')).status, 404);
  assert.equal((await allow('lists.example')).status, 200);
}));
