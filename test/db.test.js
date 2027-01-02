// Settings and database upgrades (lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('settings reject values that would break scheduling', async () => {
  const { setSettings, getSettings, openDb } = await import('../lib/db.js');
  const before = getSettings();
  for (const bad of [{ retention: 0 }, { retention: 1 }, { newPerDay: -5 }, { newPerDay: 2.5 }, { directions: 'banana' }, { listening: 'yes' }, { toneColors: 'yes' }, { provider: 'x' }, { breakdownDepth: 'deep' }]) {
    assert.throws(() => setSettings(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => setSettings({ newPerDay: 20, retention: 0 }), (e) => e.status === 400);
  assert.deepEqual(getSettings(), before);                             // nothing from a rejected request is saved
  assert.equal(setSettings({ newPerDay: 20, unknownKey: 1 }).newPerDay, 20);
  // a bad value already sitting in the file is ignored when read
  openDb().prepare("INSERT INTO settings(key, value) VALUES('retention', '0') ON CONFLICT(key) DO UPDATE SET value = '0'").run();
  assert.equal(getSettings().retention, 0.9);
  setSettings({ newPerDay: before.newPerDay, retention: before.retention });
});

test('a deck from before letters and digits counted gets its keys worked out again, and nothing else changes', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  // as step 10 left it: every key is the Chinese characters only, and one look-alike from the first weeks has a key of its own
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL, card_key TEXT NOT NULL UNIQUE);
    INSERT INTO notes(hanzi, card_key) VALUES('3D打印', '打印'), ('T恤', '恤'), ('你好！', '你好'), ('你好', '你好#4'), ('我叫Tom。', '我叫'), ('苹果', '苹果');
    CREATE TABLE list_words (list_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, hanzi TEXT NOT NULL, PRIMARY KEY (list_id, key));
    INSERT INTO list_words VALUES('mine', 0, '恤', 'T恤'), ('mine', 1, '书', '书');
    CREATE TABLE mixups (note_id INTEGER NOT NULL, word TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL, PRIMARY KEY (note_id, word));
    INSERT INTO mixups(note_id, word, last_at) VALUES(6, '恤', 0), (6, '打印', 0), (6, '你好', 0), (6, '西瓜', 0);
    PRAGMA user_version = 10;`);
  assert.equal(migrate(old), MIGRATIONS.length);
  // (the look-alike's key has its mark changed by step 12, which the test below looks at)
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key), ['3D打印', 'T恤', '你好', '你好|4', '我叫TOM', '苹果']);
  assert.deepEqual(old.prepare('SELECT key FROM list_words ORDER BY position').all().map((r) => r.key), ['T恤', '书'], 'a list word still finds its card');
  // a recorded mix-up follows its card to the new key; one that was a card's whole key, or no card's, stays
  assert.deepEqual(old.prepare('SELECT word FROM mixups ORDER BY rowid').all().map((r) => r.word), ['T恤', '3D打印', '你好', '西瓜']);
  // what could not be added before now can be, and a real twin is still refused
  old.exec("INSERT INTO notes(hanzi, card_key) VALUES('打印', '打印'), ('我叫Tim', '我叫TIM')");
  assert.throws(() => old.exec("INSERT INTO notes(hanzi, card_key) VALUES('t 恤', 'T恤')"), /UNIQUE/);
  assert.equal(migrate(old), MIGRATIONS.length, 'running again changes nothing');
  assert.equal(old.prepare('SELECT COUNT(*) n FROM notes').get().n, 8);
  old.close();
});

test('a deck from before a plus or a hash counted gets its keys worked out again, and an old look-alike gets a mark no card can have', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS, LOOKALIKE_MARK } = await import('../lib/db.js');
  const { cardKey } = await import('../public/shared/pinyin.js');
  assert.equal(cardKey('你好' + LOOKALIKE_MARK + '12'), '你好12', 'the mark never counts, so no text gives a key with it');
  // as step 11 left it: every key is the characters, letters and digits, and two look-alikes have keys of their own
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL, card_key TEXT NOT NULL UNIQUE);
    INSERT INTO notes(hanzi, card_key) VALUES('学C++', '学C'), ('卡拉OK', '卡拉OK'), ('卡拉OK！', '卡拉OK#3'), ('你好', '你好'), ('你好。', '你好#5'), ('A#调', 'my own key'), ('苹果', '苹果'), ('调B#8', '调B#8');
    CREATE TABLE list_words (list_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, hanzi TEXT NOT NULL, PRIMARY KEY (list_id, key));
    INSERT INTO list_words VALUES('mine', 0, '学C', '学C++'), ('mine', 1, '书', '书');
    CREATE TABLE mixups (note_id INTEGER NOT NULL, word TEXT NOT NULL, count INTEGER NOT NULL DEFAULT 1, last_at INTEGER NOT NULL, PRIMARY KEY (note_id, word));
    INSERT INTO mixups(note_id, word, last_at) VALUES(7, '学C', 0), (7, '你好', 0), (7, '西瓜', 0);
    PRAGMA user_version = 11;`);
  assert.equal(migrate(old), MIGRATIONS.length);
  // a key that was not what the old rule gave is somebody's own, and is left alone
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key), ['学C++', '卡拉OK', '卡拉OK|3', '你好', '你好|5', 'my own key', '苹果', '调B#8']);
  // (the last one ends in "#" and its own number, 8, as a look-alike's key does. But it is the key its own text gives, so it is a real key and is left alone)
  assert.deepEqual(old.prepare('SELECT key FROM list_words ORDER BY position').all().map((r) => r.key), ['学C++', '书'], 'a list word still finds its card');
  // a recorded mix-up follows its card to the new key; one that is still a card's whole key, or no card's, stays
  assert.deepEqual(old.prepare('SELECT word FROM mixups ORDER BY rowid').all().map((r) => r.word), ['学C++', '你好', '西瓜']);
  // what could not be added before now can be: also a card whose own text ends in "#3", which would have had the look-alike's old key
  old.exec("INSERT INTO notes(hanzi, card_key) VALUES('学C', '学C'), ('学C#', '学C#'), ('卡拉OK#3', '卡拉OK#3')");
  assert.throws(() => old.exec("INSERT INTO notes(hanzi, card_key) VALUES('学 c++', '学C++')"), /UNIQUE/);
  assert.equal(migrate(old), MIGRATIONS.length, 'running again changes nothing');
  assert.equal(old.prepare('SELECT COUNT(*) n FROM notes').get().n, 11);
  old.close();
});

test('an old database is upgraded step by step, once, and a new one needs no steps', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS, openDb } = await import('../lib/db.js');
  // a database as the first version of the app made it: no suggestions.tag, no notes.card_key
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, pinyin TEXT NOT NULL DEFAULT '',
                        english TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE suggestions (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, source TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE cards (id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL, direction TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0,
                        due INTEGER NOT NULL DEFAULT 0, UNIQUE(note_id, direction));
    INSERT INTO cards(note_id, direction, state) VALUES(1, 'zh2en', 2), (1, 'en2zh', 2);
    INSERT INTO notes(hanzi, created_at) VALUES('你好', 0), ('谢谢。', 0), ('你好！', 0);
    CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    INSERT INTO settings VALUES('model', '"claude-sonnet-5-6"');
    INSERT INTO suggestions(hanzi, source, created_at) VALUES('旧', 'claude', 0);
    CREATE TABLE list_words (list_id TEXT NOT NULL, position INTEGER NOT NULL, key TEXT NOT NULL, hanzi TEXT NOT NULL);
    CREATE TABLE ai_cache (key TEXT PRIMARY KEY, response TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE texts (id INTEGER PRIMARY KEY, title TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO texts(title, created_at) VALUES('静夜思', 0);
    CREATE TABLE word_lists (id TEXT PRIMARY KEY, title TEXT NOT NULL, tag TEXT NOT NULL, added_at INTEGER NOT NULL);
    INSERT INTO word_lists VALUES('hsk-1', 'HSK 1', 'HSK 1', 5);`);
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 0);

  assert.equal(migrate(old), MIGRATIONS.length);
  assert.equal(old.prepare('SELECT tag FROM suggestions').get().tag, '');             // step 1: new column, old row kept
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key),
    ['你好', '谢谢', '你好|3']);                                                       // step 2: the look-alike is kept under its own key (its mark is step 12's)
  assert.throws(() => old.exec("INSERT INTO notes(hanzi, card_key, created_at) VALUES('谢谢！', '谢谢', 0)"), /UNIQUE/);
  // step 3: no listening cards, because this deck's settings do not ask for them (the test below); the cards it had are untouched
  assert.equal(old.prepare("SELECT COUNT(*) n FROM cards WHERE direction = 'listen'").get().n, 0);
  assert.equal(old.prepare('SELECT COUNT(*) n FROM cards WHERE state = 2').get().n, 2);
  // step 4: suggestions are marked 'ai', and the model chosen for Claude is kept as Claude's model
  assert.equal(old.prepare('SELECT source FROM suggestions').get().source, 'ai');
  assert.deepEqual(old.prepare('SELECT key FROM settings').all().map((r) => r.key), ['models']);
  assert.equal(JSON.parse(old.prepare("SELECT value FROM settings WHERE key = 'models'").get().value).anthropic, 'claude-sonnet-5-6');
  // steps 5 and 6: columns added to tables that came later; step 7: a text keeps its own tag, at first its title
  assert.ok(old.prepare('PRAGMA table_info(list_words)').all().some((c) => c.name === 'met'));
  assert.ok(old.prepare('PRAGMA table_info(ai_cache)').all().some((c) => c.name === 'model'));
  assert.equal(old.prepare('SELECT tag FROM texts').get().tag, '静夜思');
  // step 8: a list fetched before lists could be checked for changes has no fingerprint yet, and nothing waiting
  assert.deepEqual({ ...old.prepare('SELECT etag, checked_at, pending FROM word_lists').get() }, { etag: '', checked_at: 0, pending: '' });
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.equal(migrate(old), MIGRATIONS.length);                                      // running again changes nothing

  // a database created by this version is already in the newest shape and is marked up to date
  const fresh = openDb();
  assert.equal(fresh.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.throws(() => fresh.exec("INSERT INTO notes(hanzi, card_key, created_at) VALUES('甲', 'k', 0), ('乙', 'k', 0)"), /UNIQUE/);
});

test('a deck from before listening cards gets them only if its settings say listening is on', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  const upgraded = (settings) => {
    const old = new DatabaseSync(':memory:');
    old.exec(`
      CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, card_key TEXT NOT NULL UNIQUE, pinyin TEXT NOT NULL DEFAULT '', english TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
      CREATE TABLE suggestions (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, source TEXT NOT NULL, tag TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
      CREATE TABLE cards (id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL, direction TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, UNIQUE(note_id, direction));
      CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO notes(hanzi, card_key, created_at) VALUES('你好', '你好', 0), ('谢谢', '谢谢', 0);
      INSERT INTO cards(note_id, direction, state) VALUES(1, 'zh2en', 2), (1, 'en2zh', 2), (2, 'zh2en', 0), (2, 'en2zh', 0);
      ${settings}
      PRAGMA user_version = 2;`);
    assert.equal(migrate(old), MIGRATIONS.length);
    return old.prepare("SELECT note_id, direction, state FROM cards ORDER BY note_id, direction").all().map((c) => `${c.note_id} ${c.direction} ${c.state}`);
  };
  const had = ['1 en2zh 2', '1 zh2en 2', '2 en2zh 0', '2 zh2en 0'];
  // no such setting yet, or off: the deck keeps the cards it had, and no more. Before, every note got a listening card.
  assert.deepEqual(upgraded(''), had);
  assert.deepEqual(upgraded("INSERT INTO settings VALUES('listening', 'false');"), had);
  // on: every note gets one, as a new card
  assert.deepEqual(upgraded("INSERT INTO settings VALUES('listening', 'true');"), ['1 en2zh 2', '1 listen 0', '1 zh2en 2', '2 en2zh 0', '2 listen 0', '2 zh2en 0']);
});

test('an old look-alike whose other card is gone gets the ordinary key back', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS, USER_SCHEMA } = await import('../lib/db.js');
  const old = new DatabaseSync(':memory:');
  old.exec(USER_SCHEMA);
  old.exec(`INSERT INTO notes(id, hanzi, card_key, created_at) VALUES
      (3, '你好！', '你好', 0), (12, '你好', '你好|12', 0),     -- both of a pair are there: nothing changes
      (14, '谢谢', '谢谢|14', 0), (15, '谢谢。', '谢谢|15', 0), -- the first of three is gone: the older of the two left takes the key
      (20, '再见', '再见|21', 0),                               -- not the mark of this card: left alone
      (30, '学C|30', '学C', 0);                                 -- an ordinary card
    PRAGMA user_version = 12;`);
  assert.equal(migrate(old), MIGRATIONS.length);
  assert.deepEqual(old.prepare('SELECT id, card_key FROM notes ORDER BY id').all().map((n) => `${n.id} ${n.card_key}`),
    ['3 你好', '12 你好|12', '14 谢谢', '15 谢谢|15', '20 再见|21', '30 学C']);
});

test('the duplicate-card lookup uses the index, so it does not slow down as the deck grows', async () => {
  const { openDb } = await import('../lib/db.js');
  // EXPLAIN QUERY PLAN asks SQLite how it would run a query, without running it
  const plan = openDb().prepare('EXPLAIN QUERY PLAN SELECT id FROM notes WHERE card_key = ?').all('你好').map((r) => r.detail).join(' ');
  assert.match(plan, /USING (COVERING )?INDEX/);
  assert.doesNotMatch(plan, /SCAN/);
});

test('an upgrade step that fails leaves no half-done step behind, and the upgrade carries on from there next time', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  // An old database on which steps 1 to 3 can run and step 4 cannot: step 4 first changes the
  // suggestions and then reads the settings table, which this file does not have.
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, pinyin TEXT NOT NULL DEFAULT '',
                        english TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE suggestions (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, source TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE cards (id INTEGER PRIMARY KEY, note_id INTEGER NOT NULL, direction TEXT NOT NULL, state INTEGER NOT NULL DEFAULT 0,
                        due INTEGER NOT NULL DEFAULT 0, UNIQUE(note_id, direction));
    INSERT INTO notes(hanzi, created_at) VALUES('你好', 0);
    INSERT INTO cards(note_id, direction) VALUES(1, 'zh2en'), (1, 'en2zh');
    INSERT INTO suggestions(hanzi, source, created_at) VALUES('旧', 'claude', 0);`);
  const version = () => old.prepare('PRAGMA user_version').get().user_version;
  const keyed = () => old.prepare("SELECT COUNT(*) n FROM pragma_table_info('notes') WHERE name = 'card_key'").get().n;
  const source = () => old.prepare('SELECT source FROM suggestions').get().source;

  assert.throws(() => migrate(old), /no such table: settings/);
  assert.equal(version(), 3, 'the three steps that worked are recorded as done');
  assert.equal(keyed(), 1, 'and what they did is kept (step 2: the column for the key)');
  assert.equal(source(), 'claude', 'the first half of the failed step was taken back with it');
  assert.equal(old.isTransaction, false, 'nothing is left open');

  assert.throws(() => migrate(old), /no such table: settings/, 'trying again fails the same way, without redoing steps 1 to 3');
  assert.equal(keyed(), 1);

  old.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); // the cause is fixed
  assert.equal(migrate(old), MIGRATIONS.length);
  assert.equal(version(), MIGRATIONS.length);
  assert.equal(source(), 'ai', 'step 4 ran in full this time');
  assert.equal(keyed(), 1, 'steps 1 to 3 did not run a second time (step 2 would have failed: the column is there)');
});

test('a deck made before the review queue had its indexes gets them when the app next opens it', async () => {
  const { spawnSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const dir = mkdtempSync(path.join(tmpdir(), 'mm-old-deck-'));
  const NAMES = ['cards_new', 'cards_new_next', 'notes_source', 'note_tags_order'];
  // each run is a program of its own, as each start of the app is: the first leaves a deck without the indexes
  const run = (code) => {
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
      cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8',
      env: { ...process.env, MANDARIN_DATA_DIR: dir, MANDARIN_ENV_FILE: path.join(dir, '.env') },
    });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  try {
    run(`const { openDb } = await import('./lib/db.js'); const { createNote } = await import('./lib/notes.js');
         createNote({ hanzi: '旧卡', english: 'an old card', tags: ['old'] });
         for (const name of ${JSON.stringify(NAMES)}) openDb().exec('DROP INDEX ' + name);`);
    const out = JSON.parse(run(`const { openDb } = await import('./lib/db.js'); const { counts, nextCard } = await import('./lib/scheduler.js');
         const db = openDb(), tag = db.prepare('SELECT id FROM tags').get().id;
         console.log(JSON.stringify({ indexes: db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((r) => r.name),
           new: counts().new, card: nextCard()?.hanzi, tagged: nextCard(Date.now(), db, tag)?.hanzi }));`));
    for (const name of NAMES) assert.ok(out.indexes.includes(name), name);
    assert.deepEqual([out.new, out.card, out.tagged], [1, '旧卡', '旧卡'], 'and the queue, which reads through them, works');
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// How a deck is opened: each run is a program of its own, as each start of the app is, on a deck in a folder of its own.
/** Runs `code`, or a file of the app, with the deck in `dir`. */
function atStart(dir, code, file = '-e') {
  return spawnSync(process.execPath, file === '-e' ? ['--input-type=module', '-e', code] : [file], {
    cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', timeout: 20000,
    env: { ...process.env, MANDARIN_DATA_DIR: dir, MANDARIN_ENV_FILE: path.join(dir, '.env'), PORT: '0' },
  });
}
const deckFolder = () => mkdtempSync(path.join(process.env.MANDARIN_DATA_DIR, 'deck-'));
const copies = (dir) => (existsSync(path.join(dir, 'before-upgrade')) ? readdirSync(path.join(dir, 'before-upgrade')).sort() : []);
const look = (file, sql) => { const db = new DatabaseSync(file, { readOnly: true }); try { return Object.values(db.prepare(sql).get())[0]; } finally { db.close(); } };
const MAKE = "const { openDb, MIGRATIONS } = await import('./lib/db.js'); const { createNote } = await import('./lib/notes.js'); createNote({ hanzi: '桌子', pinyin: 'zhuōzi', english: 'table' });";

test('a deck from a newer version of the app is refused in a sentence, and not touched', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db');
  assert.equal(atStart(dir, MAKE + ' openDb().exec(`PRAGMA user_version = ${MIGRATIONS.length + 1}; DROP TABLE mixups`); openDb().close();').status, 0);
  const before = readFileSync(deck);
  const run = atStart(dir, '', 'server.js');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /newer version of the app.*Update the app/);
  assert.doesNotMatch(run.stderr, /^\s+at /m, 'without the page of error text');
  assert.deepEqual(readFileSync(deck), before);
  assert.deepEqual(copies(dir), []);
});

test('a deck that cannot be read is said to be so, and left as it is', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db');
  writeFileSync(deck, 'not a database at all '.repeat(50));
  const run = atStart(dir, '', 'server.js');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Your deck can’t be read\. What to do is in README\.md/);
  assert.match(readFileSync(deck, 'utf8'), /^not a database/);
});

test('a deck that another program is using is said to be in use, not unreadable, and a start then makes no copy', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db');
  assert.equal(atStart(dir, MAKE).status, 0);
  // in the middle of an upgrade: this program plays the other one, holding the deck while the app starts
  const other = new DatabaseSync(deck);
  other.exec(`PRAGMA user_version = ${look(deck, 'PRAGMA user_version') - 1}; BEGIN IMMEDIATE; UPDATE notes SET english = english`);
  let run = atStart(dir, '', 'server.js');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /being used by another program\. Close that program/);
  assert.doesNotMatch(run.stderr, /can’t be read|couldn’t be upgraded/);
  assert.deepEqual(copies(dir), []);
  // and while it is only being looked at: a file the app has not opened yet, such as a backup, locks readers out too
  other.exec('ROLLBACK; PRAGMA journal_mode = DELETE; BEGIN EXCLUSIVE');
  run = atStart(dir, '', 'server.js');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /being used by another program/);
  assert.doesNotMatch(run.stderr, /can’t be read/);
  // and while that other program only reads it: the check at the start gets through, the lines after it do not
  other.exec('ROLLBACK; BEGIN; SELECT * FROM notes');
  run = atStart(dir, '', 'server.js');
  other.exec('ROLLBACK'); other.close();
  assert.equal(run.status, 1);
  assert.match(run.stderr, /being used by another program\. Close that program and open the app again\.\n\n$/, 'the sentence comes last, after what SQLite said');
});

test('SQLite’s longer numbers for "busy" and "locked" count as in use too', async () => {
  const { inUse } = await import('../lib/db.js');
  assert.deepEqual([5, 6, 261, 517, 262].map((errcode) => inUse({ errcode })), [true, true, true, true, true]);
  assert.deepEqual([1, 11, 26, 266, undefined].map((errcode) => inUse({ errcode })), [false, false, false, false, false]);
  assert.equal(inUse(null), false);
});

test('a deck damaged beyond its first lines is said to be unreadable in a sentence', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db');
  assert.equal(atStart(dir, MAKE + ' openDb().exec("PRAGMA wal_checkpoint(TRUNCATE)"); openDb().close();').status, 0);
  // the first 100 bytes, which say "this is a database" and hold the version, stay; the list of tables after them is spoiled
  const bytes = readFileSync(deck);
  bytes.fill(0x5a, 100, 4096);
  writeFileSync(deck, bytes);
  const run = atStart(dir, '', 'server.js');
  assert.equal(run.status, 1);
  assert.match(run.stderr, /Your deck can’t be read\. What to do is in README\.md, under “If the app can’t open your deck”\.\n\n$/, 'the sentence comes last, after what SQLite said');
  assert.deepEqual(readFileSync(deck), bytes, 'and it is left as it is');
});

test('the deck is copied before an upgrade, the last five copies are kept, and a start without one makes none', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db'), folder = path.join(dir, 'before-upgrade');
  assert.equal(atStart(dir, MAKE).status, 0);
  assert.deepEqual(copies(dir), [], 'a new deck needs no upgrade');
  const upgrade = () => atStart(dir, "const { openDb, MIGRATIONS } = await import('./lib/db.js'); MIGRATIONS.push((db) => db.exec(\"UPDATE notes SET english = english || '+'\")); openDb();");
  assert.equal(upgrade().status, 0);
  const [copy] = copies(dir);
  assert.equal(look(path.join(folder, copy), 'SELECT english FROM notes'), 'table', 'the copy is from before');
  assert.equal(look(deck, 'SELECT english FROM notes'), 'table+');
  assert.equal(upgrade().status, 0);
  assert.deepEqual(copies(dir), [copy], 'it is up to date now: nothing to upgrade, nothing to copy');
  // older copies make way, but not one dated in the future
  const future = `deck-${Date.now() + 1e10}.db`;
  for (const name of ['deck-1.db', 'deck-2.db', 'deck-3.db', 'deck-4.db', 'deck-5.db', future]) writeFileSync(path.join(folder, name), '');
  const old = new DatabaseSync(deck); old.exec(`PRAGMA user_version = ${look(deck, 'PRAGMA user_version') - 1}`); old.close();
  assert.equal(upgrade().status, 0);
  const left = copies(dir);
  assert.equal(left.length, 6);
  assert.ok(left.includes(copy) && left.includes(future) && !left.includes('deck-1.db') && !left.includes('deck-2.db'), left.join(' '));
  // an old copy that cannot be deleted (here a folder with something in it) does not stop the app: the upgrade is done
  mkdirSync(path.join(folder, 'deck-0.db', 'x'), { recursive: true });
  const again = new DatabaseSync(deck); again.exec(`PRAGMA user_version = ${look(deck, 'PRAGMA user_version') - 1}`); again.close();
  const stuck = upgrade();
  assert.equal(stuck.status, 0, stuck.stderr);
  assert.match(stuck.stderr, /older copy in data\/before-upgrade could not be deleted/);
});

test('an upgrade that fails at start-up leaves the deck as it was before its first step', () => {
  const dir = deckFolder(), deck = path.join(dir, 'user.db');
  assert.equal(atStart(dir, MAKE).status, 0);
  const version = look(deck, 'PRAGMA user_version');
  const run = atStart(dir, `const { openDb, MIGRATIONS } = await import('./lib/db.js');
    MIGRATIONS.push((db) => db.exec("UPDATE notes SET english = 'changed'"), (db) => db.exec('INSERT INTO nowhere VALUES(1)'));
    try { openDb(); } catch (e) { console.log(JSON.stringify([e.forUser, e.message, e.cause.message])); }`);
  const [forUser, message, cause] = JSON.parse(run.stdout);
  assert.equal(forUser, true);
  assert.match(message, /couldn’t be upgraded.*left as it was/);
  assert.match(cause, /no such table: nowhere/);
  assert.deepEqual([look(deck, 'PRAGMA user_version'), look(deck, 'SELECT english FROM notes')], [version, 'table']);
  assert.deepEqual(copies(dir), [], 'a copy of a deck that did not change is not kept');
});

test('a program that a test starts reads the tests’ own copy of the dictionary, wherever its deck is', () => {
  assert.ok(process.env.MANDARIN_REF_DB.startsWith(process.env.MANDARIN_DATA_DIR + path.sep), process.env.MANDARIN_REF_DB);
  const dir = deckFolder();
  const run = atStart(dir, "const { openDb } = await import('./lib/db.js'); console.log(openDb().prepare('SELECT COUNT(*) AS n FROM ref.hsk').get().n);");
  assert.equal(run.status, 0, run.stderr);
  assert.ok(Number(run.stdout) > 1000, `the words of the dictionary: ${run.stdout}`);
  assert.equal(existsSync(path.join(dir, 'reference.db')), false, 'and no empty dictionary is left beside the deck');
});
