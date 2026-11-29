// Settings and database upgrades (lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('settings reject values that would break scheduling', async () => {
  const { setSettings, getSettings, openDb } = await import('../lib/db.js');
  const before = getSettings();
  for (const bad of [{ retention: 0 }, { retention: 1 }, { newPerDay: -5 }, { newPerDay: 2.5 }, { directions: 'banana' }, { toneColors: 'yes' }, { model: '' }, { breakdownDepth: 'deep' }]) {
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

test('an old database is upgraded step by step, once, and a new one needs no steps', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS, openDb } = await import('../lib/db.js');
  // a database as the first version of the app made it: no suggestions.tag, no notes.card_key
  const old = new DatabaseSync(':memory:');
  old.exec(`
    CREATE TABLE notes (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, pinyin TEXT NOT NULL DEFAULT '',
                        english TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL);
    CREATE TABLE suggestions (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, source TEXT NOT NULL, created_at INTEGER NOT NULL);
    INSERT INTO notes(hanzi, created_at) VALUES('你好', 0), ('谢谢。', 0), ('你好！', 0);
    INSERT INTO suggestions(hanzi, source, created_at) VALUES('旧', 'claude', 0);`);
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 0);

  assert.equal(migrate(old), MIGRATIONS.length);
  assert.equal(old.prepare('SELECT tag FROM suggestions').get().tag, '');             // step 1: new column, old row kept
  assert.deepEqual(old.prepare('SELECT card_key FROM notes ORDER BY id').all().map((r) => r.card_key),
    ['你好', '谢谢', '你好#3']);                                                       // step 2: the look-alike is kept under its own key
  assert.throws(() => old.exec("INSERT INTO notes(hanzi, card_key, created_at) VALUES('谢谢！', '谢谢', 0)"), /UNIQUE/);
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
