// Settings and database upgrades (lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key), ['3D打印', 'T恤', '你好', '你好#4', '我叫TOM', '苹果']);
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
    ['你好', '谢谢', '你好#3']);                                                       // step 2: the look-alike is kept under its own key
  assert.throws(() => old.exec("INSERT INTO notes(hanzi, card_key, created_at) VALUES('谢谢！', '谢谢', 0)"), /UNIQUE/);
  // step 3: each note gets a listening card, as a new card; the cards it had are untouched
  assert.deepEqual(old.prepare("SELECT note_id, state FROM cards WHERE direction = 'listen' ORDER BY note_id").all().map((c) => [c.note_id, c.state]),
    [[1, 0], [2, 0], [3, 0]]);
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
  const listening = () => old.prepare("SELECT COUNT(*) n FROM cards WHERE direction = 'listen'").get().n;
  const source = () => old.prepare('SELECT source FROM suggestions').get().source;

  assert.throws(() => migrate(old), /no such table: settings/);
  assert.equal(version(), 3, 'the three steps that worked are recorded as done');
  assert.equal(listening(), 1, 'and what they did is kept (step 3: a listening card)');
  assert.equal(source(), 'claude', 'the first half of the failed step was taken back with it');
  assert.equal(old.isTransaction, false, 'nothing is left open');

  assert.throws(() => migrate(old), /no such table: settings/, 'trying again fails the same way, without redoing steps 1 to 3');
  assert.equal(listening(), 1);

  old.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)'); // the cause is fixed
  assert.equal(migrate(old), MIGRATIONS.length);
  assert.equal(version(), MIGRATIONS.length);
  assert.equal(source(), 'ai', 'step 4 ran in full this time');
  assert.equal(listening(), 1, 'step 3 did not run a second time');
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
