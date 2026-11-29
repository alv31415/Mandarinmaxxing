// Run with: npm test      (uses a throwaway copy of the user database; reference data must exist)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Point the app at a temp folder so tests never touch real cards. reference.db is copied in.
const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-test-'));
copyFileSync(new URL('../data/reference.db', import.meta.url), path.join(dir, 'reference.db'));
process.env.MANDARIN_DATA_DIR = dir;

const { schedule, State, intervalFor, retrievability } = await import('../lib/fsrs.js');
const { numericToMarks, normalizePinyin, toneOf, autoPinyin, segment, componentsOf, breakdown } = await import('../lib/hanzi.js');
const { createNote, getNote } = await import('../lib/notes.js');
const { nextCard, answer, undo, counts } = await import('../lib/scheduler.js');
const { offlineSuggestions } = await import('../lib/suggest.js');
const { stats } = await import('../lib/stats.js');

const DAY = 86400000, MIN = 60000;
const fresh = { state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last_review: null };

test('fsrs: new card steps and graduation', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(schedule(fresh, 1, t0).due - t0, 1 * MIN);
  const good = schedule(fresh, 3, t0);
  assert.equal(good.state, State.Learning);
  assert.equal(good.due - t0, 10 * MIN);
  const grad = schedule(good, 3, t0 + 10 * MIN);
  assert.equal(grad.state, State.Review);
  assert.ok(grad.due - (t0 + 10 * MIN) >= DAY);
  const easy = schedule(fresh, 4, t0);
  assert.equal(easy.state, State.Review);
  assert.ok(easy.due - t0 > 5 * DAY);
});

test('fsrs: reviews grow intervals, lapses shrink them, buttons are ordered', () => {
  let c = schedule(fresh, 4, 0), now = c.due;
  const first = c.due;
  const [h, g, e] = [2, 3, 4].map((r) => schedule(c, r, now).due - now);
  assert.ok(h < g && g < e, `hard ${h} < good ${g} < easy ${e}`);
  const c2 = schedule(c, 3, now);
  assert.ok(c2.due - now > first, 'interval grows after a successful review');
  assert.ok(c2.stability > c.stability);
  const lapse = schedule(c2, 1, c2.due);
  assert.equal(lapse.state, State.Relearning);
  assert.equal(lapse.lapses, 1);
  assert.ok(lapse.stability < c2.stability);
  assert.ok(lapse.difficulty > c2.difficulty);
});

test('fsrs: interval is the time at which recall drops to the target', () => {
  assert.equal(intervalFor(10, 0.9), 10);
  assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
  assert.ok(intervalFor(10, 0.95) < 10 && intervalFor(10, 0.85) > 10);
});

test('pinyin helpers', () => {
  assert.equal(numericToMarks('hao3'), 'hǎo');
  assert.equal(numericToMarks('lu:4'), 'lǜ');
  assert.equal(numericToMarks('xue2'), 'xué');
  assert.equal(numericToMarks('gui4'), 'guì');
  assert.equal(numericToMarks('liu2'), 'liú');
  assert.equal(numericToMarks('ma5'), 'ma');
  assert.equal(toneOf('hǎo'), 3);
  assert.equal(toneOf('ma'), 5);
  assert.equal(normalizePinyin('Nǐ hǎo'), normalizePinyin('ni3hao3'));
  assert.equal(normalizePinyin('nǐ hǎo', { tones: false }), 'nihao');
  assert.notEqual(normalizePinyin('ni2 hao3'), normalizePinyin('nǐ hǎo'));
});

test('segmentation and automatic pinyin', () => {
  assert.deepEqual(segment('没关系').map((s) => s.text), ['没关系']);
  assert.deepEqual(segment('他会说中文').map((s) => s.text), ['他', '会', '说', '中文']);
  assert.equal(autoPinyin('他会说中文'), 'tā huì shuō zhōng wén');
  assert.equal(autoPinyin('好吧'), 'hǎo ba');
  assert.equal(autoPinyin('你为啥是gay').split(' ').length, 4, 'one syllable per Chinese character, Latin skipped');
});

test('decomposition', () => {
  assert.deepEqual(componentsOf('好'), ['女', '子']);
  assert.deepEqual(componentsOf('得'), ['彳', '旦', '寸']);
  const tree = breakdown('好');
  assert.equal(tree.type, 'char');
  assert.deepEqual(tree.children.map((c) => c.text), ['女', '子']);
  assert.equal(tree.children[0].role, 'radical');
});

test('notes, queue, answering and undo', () => {
  const id = createNote({ hanzi: '小学', english: 'primary school' });
  const note = getNote(id);
  assert.equal(note.pinyin, 'xiǎo xué');
  assert.equal(note.cards.length, 2);
  assert.throws(() => createNote({ hanzi: '小学', english: 'x' }), /already exists/);
  assert.throws(() => createNote({ hanzi: 'hello', english: 'x' }), /Chinese character/);

  const card = nextCard();
  assert.equal(card.hanzi, '小学');
  assert.deepEqual(Object.keys(card.intervals), ['1', '2', '3', '4']);
  answer(card.id, 3);
  assert.equal(counts().doneToday, 1);
  // the other direction of the same note is held back for the rest of the day
  const after = nextCard();
  assert.equal(after.id, card.id, 'only the learning card is offered, not its sibling');
  assert.equal(undo(), card.id);
  assert.equal(counts().doneToday, 0);
  assert.equal(getNote(id).cards.find((c) => c.id === card.id).state, 0);
});

test('seen/unseen marking, suggestions and stats follow the deck', () => {
  const tree = breakdown('大学');
  const [da, xue] = tree.children;
  assert.equal(da.seen, 0, '大 is new');
  assert.equal(xue.seen, 1, '学 is in 小学');
  const sugg = offlineSuggestions(30);
  assert.ok(sugg.length > 0);
  for (const s of sugg) {
    assert.ok(s.newChars.length <= 1, `${s.hanzi} has at most one new character`);
    assert.ok([...s.hanzi].some((c) => '小学'.includes(c)), `${s.hanzi} shares a character with the deck`);
  }
  const st = stats();
  assert.equal(st.totals.notes, 1);
  assert.equal(st.totals.characters, 2);
  assert.ok(st.radicals.some((r) => r.ch === '子' && r.chars.includes('学')));
});

test('starter deck: adds example cards once, with hand-written pinyin', async () => {
  const { addStarterDeck, STARTER } = await import('../lib/starter.js');
  const { openDb } = await import('../lib/db.js');
  const before = openDb().prepare('SELECT COUNT(*) n FROM notes').get().n;
  const first = addStarterDeck();
  assert.ok(first.added > 0 && first.added <= STARTER.length);
  assert.equal(addStarterDeck().added, 0); // second call skips everything
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM notes').get().n, before + first.added);
  for (const [hanzi, pinyin] of STARTER) assert.equal(pinyin.split(' ').length, [...hanzi].length, hanzi);
});

test('tags: many per card, case-insensitive, review can be narrowed to one tag', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { updateNote, listNotes, deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const red = createNote({ hanzi: '红色', english: 'red', tags: ['Colours', 'top 100', 'colours '] });
  const blue = createNote({ hanzi: '蓝色', english: 'blue', tags: ['colours'] });
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']); // duplicate differing only in case was merged
  const tag = (name) => listTags().find((t) => t.name.toLowerCase() === name);
  assert.equal(tag('colours').count, 2);
  assert.deepEqual(listNotes('', tag('colours').id).map((n) => n.hanzi).sort(), ['红色', '蓝色'].sort());
  assert.deepEqual(listNotes('', tag('top 100').id).map((n) => n.hanzi), ['红色']);

  // scoped review only offers cards with the tag, and totals are per scope
  const far = Date.now() + 400 * DAY; // a new study day, so today's new-card limit is untouched
  const t100 = tag('top 100').id;
  assert.equal(counts(far, db, t100).newTotal, 2); // 红色 in both directions
  assert.equal(nextCard(far, db, t100).hanzi, '红色');
  assert.ok(counts(far, db).newTotal > 2);

  updateNote(red, { english: 'red (colour)' });           // no tags in the request: tags untouched
  assert.deepEqual(getNote(red).tags, ['Colours', 'top 100']);
  updateNote(red, { tags: ['colours'] });                 // "top 100" loses its last card and disappears
  assert.equal(tag('top 100'), undefined);
  assert.throws(() => renameTag(tag('colours').id, ''), /needs a name/);
  renameTag(tag('colours').id, 'colors');
  assert.deepEqual(getNote(blue).tags, ['colors']);
  deleteTag(tag('colors').id);
  assert.deepEqual(getNote(blue).tags, []);               // the card survives, the label is gone
  deleteNote(red); deleteNote(blue);
});

test('tags: stats per tag, and a waiting suggestion follows a tag rename', async () => {
  const { openDb } = await import('../lib/db.js');
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  const { deleteNote } = await import('../lib/notes.js');
  const db = openDb();
  const a = createNote({ hanzi: '黄色', english: 'yellow', tags: ['hues'] });
  const b = createNote({ hanzi: '绿色', english: 'green', tags: ['hues'] });
  const card = db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'zh2en'").get(a).id;
  const t0 = Date.now();
  answer(card, 3, { now: t0 }); answer(card, 1, { now: t0 + 20 * MIN });
  const row = stats(t0 + 21 * MIN).tags.find((t) => t.name === 'hues');
  assert.deepEqual([row.notes, row.new, row.learning, row.attempts, row.recall], [2, 3, 1, 2, 0.5]);

  const id = listTags().find((t) => t.name === 'hues').id;
  db.prepare("INSERT INTO suggestions(hanzi, source, tag, created_at) VALUES('紫色', 'claude', 'hues', 0)").run();
  renameTag(id, 'colour words');
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE hanzi = '紫色'").get().tag, 'colour words');
  deleteTag(id);
  assert.equal(db.prepare("SELECT tag FROM suggestions WHERE hanzi = '紫色'").get().tag, '');
  db.prepare("DELETE FROM suggestions WHERE hanzi = '紫色'").run(); deleteNote(a); deleteNote(b);
});

// ---------------------------------------------------------------------------------------------
// Regression tests: each of these reproduces a bug that was found and fixed. If one fails, that
// bug is back. They share a helper that gives each test its own notes and cleans up afterwards.
async function withNotes(list, fn) {
  const { deleteNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const ids = list.map(([hanzi, english]) => createNote({ hanzi, english }));
  const cardOf = (noteId, direction) => db.prepare('SELECT * FROM cards WHERE note_id = ? AND direction = ?').get(noteId, direction);
  try { await fn({ ids, db, cardOf }); } finally { ids.forEach((i) => deleteNote(i)); }
}
// Every regression test works in its own far-future week so that "today" holds no earlier reviews.
let week = 0;
const quietDay = () => { const d = new Date(Date.now() + (1000 + 30 * week++) * DAY); d.setHours(12, 0, 0, 0); return d.getTime(); };

test('regression: a held key never acts, so holding space cannot grade an unseen card', async () => {
  const { reviewKeyAction } = await import('../public/shared/review-logic.js');
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: false }), { do: 'flip' });
  assert.equal(reviewKeyAction({ key: ' ', repeat: true }, { flipped: true }), null);      // auto-repeat after the flip
  assert.equal(reviewKeyAction({ key: '3', repeat: true }, { flipped: true }), null);
  assert.equal(reviewKeyAction({ key: 'Enter', repeat: true }, { flipped: true, suggested: 3 }), null);
  assert.equal(reviewKeyAction({ key: '3', typing: true }, { flipped: true }), null);      // typing in a text box
  assert.equal(reviewKeyAction({ key: '3' }, { flipped: false }), null);                   // cannot grade before flipping
  assert.deepEqual(reviewKeyAction({ key: '3' }, { flipped: true }), { do: 'grade', rating: 3 });
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: true, suggested: 1 }), { do: 'grade', rating: 1 });
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: true }), { do: 'grade', rating: 3 });
});

test('regression: the same card cannot be answered twice from one showing', async () => {
  await withNotes([['回归一', 'regression one']], ({ ids, db, cardOf }) => {
    const now = quietDay(), card = cardOf(ids[0], 'zh2en');
    answer(card.id, 3, { now, expectReps: card.reps });
    assert.throws(() => answer(card.id, 3, { now: now + 50, expectReps: card.reps }), (e) => e.status === 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM reviews WHERE card_id = ?').get(card.id).n, 1);
    answer(card.id, 3, { now: now + 11 * MIN, expectReps: cardOf(ids[0], 'zh2en').reps }); // the next showing is fine
  });
});

test('regression: the new-card count never promises a card that nextCard will not give', async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings().newPerDay;
  setSettings({ newPerDay: 500 });
  try {
    await withNotes([['回归二', 'regression two'], ['回归三', 'regression three']], ({ ids, db, cardOf }) => {
      const tag = Number(db.prepare("INSERT INTO tags(name) VALUES('reg-scope')").run().lastInsertRowid);
      ids.forEach((i) => db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(i, tag));
      const now = quietDay();
      assert.equal(counts(now, db, tag).new, 4);
      ids.forEach((i) => answer(cardOf(i, 'zh2en').id, 4, { now })); // "easy": both leave the learning queue
      const c = counts(now + 1000, db, tag);
      assert.equal(nextCard(now + 1000, db, tag), null);
      assert.deepEqual([c.new, c.newTotal, c.newHeld, c.limitReached], [0, 2, 2, false]); // held, not "limit reached"
      const tomorrow = counts(now + DAY, db, tag);
      assert.equal(tomorrow.new, 2);
      assert.equal(nextCard(now + DAY, db, tag).direction, 'en2zh');
      // studying one direction only: the other direction's cards are neither counted nor offered
      setSettings({ directions: 'zh2en' });
      const oneWay = counts(now + DAY, db, tag);
      assert.deepEqual([oneWay.new, oneWay.newTotal, nextCard(now + DAY, db, tag)], [0, 0, null]);
      setSettings({ directions: 'both' });
      db.prepare('DELETE FROM tags WHERE id = ?').run(tag);
    });
  } finally { setSettings({ newPerDay: before }); }
});

test('regression: the streak is not capped at 30 days', async () => {
  await withNotes([['回归四', 'regression four']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'zh2en').id, now = quietDay();
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    for (let d = 1; d <= 45; d++) log.run(card, now - d * DAY);       // 45 days in a row, none yet today
    assert.equal(stats(now).totals.streak, 45);
    log.run(card, now);
    assert.equal(stats(now).totals.streak, 46);
    assert.equal(stats(now + 2 * DAY).totals.streak, 0);              // a missed day ends it
  });
});

test('regression: editing a card into a duplicate is refused politely, and text is tidied like on create', async () => {
  const { updateNote } = await import('../lib/notes.js');
  await withNotes([['回归五', 'regression five'], ['回归六', 'regression six']], ({ ids }) => {
    assert.throws(() => updateNote(ids[1], { hanzi: '回归五' }), (e) => e.status === 409 && e.noteId === ids[0]);
    assert.equal(getNote(ids[1]).hanzi, '回归六');                     // unchanged
    assert.equal(updateNote(ids[1], { hanzi: '  回归   六 ' }).hanzi, '回归 六');
    assert.equal(updateNote(ids[1], { english: 'same card, new meaning' }).hanzi, '回归 六'); // saving itself is not a clash
  });
});

test('regression: settings reject values that would break scheduling', async () => {
  const { setSettings, getSettings, openDb } = await import('../lib/db.js');
  const before = getSettings();
  for (const bad of [{ retention: 0 }, { retention: 1 }, { newPerDay: -5 }, { newPerDay: 2.5 }, { directions: 'banana' }, { toneColors: 'yes' }, { model: '' }]) {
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

// ---------------------------------------------------------------------------------------------
// Cleanup-stage tests: behaviours that were made consistent and should stay that way.

test('typed answers: one pinyin module, and spacing or numbering does not change the verdict', async () => {
  const shared = await import('../public/shared/pinyin.js');
  const server = await import('../lib/hanzi.js');
  assert.equal(server.normalizePinyin, shared.normalizePinyin);        // lib/hanzi.js re-exports the page's functions,
  assert.equal(server.toneOf, shared.toneOf);                          // so there is no second copy to drift
  const card = { hanzi: '你好！', pinyin: 'nǐ hǎo' };
  assert.equal(shared.checkTyped('ni3 hao3', card), 'ok');
  assert.equal(shared.checkTyped('Nǐ Hǎo', card), 'ok');
  assert.equal(shared.checkTyped('ni3hao3', card), 'ok');              // numbers need no spaces
  assert.equal(shared.checkTyped('你好', card), 'ok');                  // punctuation on the card is ignored
  assert.equal(shared.checkTyped('ni hao', card), 'near');             // right syllables, tones missing
  assert.equal(shared.checkTyped('ni2 hao3', card), 'near');
  assert.equal(shared.checkTyped('你们', card), 'no');
  assert.equal(shared.checkTyped('ni men', card), 'no');
  assert.equal(shared.checkTyped('   ', card), null);
  // tone marks typed without spaces: the syllables cannot be counted, the written tones still can
  assert.equal(shared.checkTyped('nǐhǎo', card), 'ok');
  assert.equal(shared.checkTyped('níhǎo', card), 'near');
  assert.equal(shared.checkTyped('ni2hao3', card), 'near');            // numbered, unspaced, one wrong tone
  assert.equal(shared.checkTyped('nihao', card), 'near');
  // neutral-tone syllables
  const thanks = { hanzi: '谢谢', pinyin: 'xiè xie' };
  for (const good of ['xiè xie', 'xie4 xie5', 'xie4xie', 'xie4 xie', 'xièxie']) assert.equal(shared.checkTyped(good, thanks), 'ok', good);
  for (const off of ['xie xie4', 'xie4 xie4', 'xie xie']) assert.equal(shared.checkTyped(off, thanks), 'near', off);
  assert.equal(shared.normalizePinyin('Ni3hao3', { tones: false }), 'nihao');
  assert.equal(shared.normalizePinyin('lu:4 se4'), shared.normalizePinyin('lǜ sè'));
});

test('one rule for "the same card": punctuation and spaces do not make a new card', async () => {
  const { updateNote } = await import('../lib/notes.js');
  await withNotes([['同一张', 'the same card'], ['另一张', 'another card']], ({ ids }) => {
    for (const twin of ['同一张！', '同 一 张', '“同一张”']) {
      assert.throws(() => createNote({ hanzi: twin }), (e) => e.status === 409 && e.noteId === ids[0], twin);
    }
    assert.throws(() => updateNote(ids[1], { hanzi: '同一张。' }), (e) => e.status === 409);
    assert.equal(updateNote(ids[0], { hanzi: '同一张！' }).hanzi, '同一张！'); // adding punctuation to itself is allowed
  });
});

test('migrations: an old database is upgraded once, and its version is remembered', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { migrate, MIGRATIONS } = await import('../lib/db.js');
  const old = new DatabaseSync(':memory:');
  old.exec("CREATE TABLE suggestions (id INTEGER PRIMARY KEY, hanzi TEXT NOT NULL UNIQUE, source TEXT NOT NULL, created_at INTEGER NOT NULL)");
  old.exec("INSERT INTO suggestions(hanzi, source, created_at) VALUES('旧', 'claude', 0)");
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 0);
  assert.equal(migrate(old), MIGRATIONS.length);
  assert.equal(old.prepare('SELECT tag FROM suggestions').get().tag, '');   // new column, old row kept
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  assert.equal(migrate(old), MIGRATIONS.length);                            // running again changes nothing
});

test('server: malformed requests are answered as client errors, not crashes', async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = { 'content-type': 'application/json' };
  const errors = [], realError = console.error;
  console.error = (...a) => errors.push(a);                                // a 500 would be logged here
  try {
    const status = async (path, init) => (await fetch(base + path, init)).status;
    assert.equal(await status('/api/state'), 200);
    assert.equal(await status('/api/char/%'), 400);                        // stray % in the URL
    assert.equal(await status('/%E0%A4%A'), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: 'null' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '[1]' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{oops' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{"retention":0}' }), 400);
    assert.equal(await status('/api/state', { headers: { origin: 'null' } }), 403);
    assert.equal(await status('/api/state', { headers: { origin: 'https://evil.example' } }), 403);
    assert.equal(await status('/api/notes/abc'), 400);
    assert.equal(await status('/api/nope'), 404);
    assert.equal(await status('/no-such-file.js'), 404);
    assert.equal(await status('/..%2f..%2fpackage.json'), 403);            // cannot escape public/
    assert.equal(await status('/shared/pinyin.js'), 200);
    assert.deepEqual(errors, []);
  } finally { console.error = realError; server.close(); }
});

// ---------------------------------------------------------------------------------------------
// Found by the re-audit of the fixes above.

test('re-audit: look-alike cards from an older version can still be edited', async () => {
  const { updateNote, deleteNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const a = createNote({ hanzi: '双胞胎', english: 'twins' });
  // an older version allowed this second card; put it in the way it would have been stored
  const b = Number(db.prepare("INSERT INTO notes(hanzi, pinyin, english, created_at) VALUES('双胞胎！', 'x', 'twins!', 0)").run().lastInsertRowid);
  try {
    assert.equal(updateNote(a, { english: 'a pair of twins' }).english, 'a pair of twins');
    assert.deepEqual(updateNote(b, { tags: ['legacy'] }).tags, ['legacy']);
    assert.equal(updateNote(b, { hanzi: '双胞胎？' }).hanzi, '双胞胎？');       // same characters as before: allowed
    // changing a different card's characters into theirs is still refused
    const c = createNote({ hanzi: '独生子', english: 'only child' });
    try { assert.throws(() => updateNote(c, { hanzi: '双胞胎。' }), (e) => e.status === 409); } finally { deleteNote(c); }
  } finally { deleteNote(a); deleteNote(b); }
});

test('re-audit: wrong kinds of values are refused as bad requests and nothing is stored', async () => {
  const { updateNote } = await import('../lib/notes.js');
  const { dismissSuggestion } = await import('../lib/suggest.js');
  const { setSettings, getSettings, openDb } = await import('../lib/db.js');
  const db = openDb();
  const bad = (fn, label) => assert.throws(fn, (e) => e.status === 400, label);
  const before = db.prepare('SELECT COUNT(*) n FROM notes').get().n;
  for (const body of [{ hanzi: '类型', english: 5 }, { hanzi: '类型', pinyin: ['a'] }, { hanzi: '类型', notes: {} }, { hanzi: 5 }, null, 'x']) {
    bad(() => createNote(body), JSON.stringify(body));
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM notes').get().n, before);
  await withNotes([['类型', 'type']], ({ ids }) => {
    for (const patch of [{ pinyin: 5 }, { english: {} }, { notes: [] }, null]) bad(() => updateNote(ids[0], patch), JSON.stringify(patch));
    // emptied fields are filled in again, never stored blank
    const emptied = updateNote(ids[0], { english: '', pinyin: ' ' });
    assert.ok(emptied.english && emptied.pinyin);
    assert.equal(emptied.needs_check, 1);
  });
  for (const junk of [undefined, null, 5, '', 'abc']) bad(() => dismissSuggestion(junk), String(junk));
  // names every object inherits are not settings
  const settings = getSettings();
  assert.deepEqual(setSettings({ toString: 1, constructor: 2, valueOf: 3, __proto__: 4 }), settings);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM settings WHERE key IN ('toString', 'constructor', 'valueOf', '__proto__')").get().n, 0);
});

test('re-audit: "do I already have this?" ignores punctuation everywhere', async () => {
  const { openDb } = await import('../lib/db.js');
  const { storedSuggestions } = await import('../lib/suggest.js');
  const db = openDb();
  db.prepare("INSERT INTO suggestions(hanzi, source, created_at) VALUES('颜色', 'claude', 0)").run();
  const hskBefore = stats().hsk.reduce((n, r) => n + r.known, 0);
  await withNotes([['颜色！', 'colour!'], ['你们。', 'you (plural).']], () => {
    assert.equal(storedSuggestions().some((s) => s.hanzi === '颜色'), false);   // no longer offered as new
    assert.equal(db.prepare("SELECT status FROM suggestions WHERE hanzi = '颜色'").get().status, 'added');
    assert.equal(stats().hsk.reduce((n, r) => n + r.known, 0), hskBefore + 2);  // both are HSK words
    assert.equal(offlineSuggestions(200).some((s) => s.hanzi === '你们' || s.hanzi === '颜色'), false);
  });
  db.prepare("DELETE FROM suggestions WHERE hanzi = '颜色'").run();
});

test('re-audit: study days follow the calendar and the 04:00 rollover', async () => {
  const { dayStart, shiftDay } = await import('../lib/scheduler.js');
  const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(dayStart(at(2026, 3, 10, 3, 59)), at(2026, 3, 9, 4));    // before 04:00 still belongs to yesterday
  assert.equal(dayStart(at(2026, 3, 10, 4, 0)), at(2026, 3, 10, 4));
  // a whole year of consecutive study days, crossing any clock changes in this time zone
  let day = dayStart(at(2026, 1, 1, 12));
  for (let i = 0; i < 365; i++) {
    const next = shiftDay(day, 1);
    assert.equal(new Date(next).getHours(), 4);
    assert.equal(shiftDay(next, -1), day);
    assert.equal(dayStart(next + 12 * 3600000), next);
    day = next;
  }
  // reviews at 03:30 and 04:30 on the same morning fall on two different study days
  await withNotes([['凌晨', 'small hours']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'zh2en').id, base = quietDay();
    const morning = new Date(base); morning.setHours(3, 30, 0, 0);
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    log.run(card, morning.getTime());
    log.run(card, morning.getTime() + 3600000);
    const s = stats(morning.getTime() + 2 * 3600000);
    assert.equal(s.totals.streak, 2);
    assert.deepEqual(s.activity.slice(-2).map((d) => d.reviews), [1, 1]);
    assert.equal(s.activity.length, 30);
    assert.equal(s.forecast.length, 14);
  });
});

test('re-audit: the API only answers this computer\'s own pages, and ids must be whole numbers', async () => {
  const http = await import('node:http');
  const { start } = await import('../server.js');
  const server = await start(0);
  const port = server.address().port;
  // fetch() will not let a program choose the Host header, so these requests are made by hand
  const get = (path, headers = {}, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
  const json = { 'content-type': 'application/json' };
  try {
    assert.equal(await get('/api/state'), 200);
    assert.equal(await get('/api/state', { host: `localhost:${port}` }), 200);
    assert.equal(await get('/api/state', { host: 'evil.example' }), 403);                       // DNS rebinding
    assert.equal(await get('/api/state', { host: 'evil.example', origin: 'http://evil.example' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);             // another website
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-site' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-origin' }), 200);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'none' }), 200);                   // typed into the address bar
    assert.equal(await get('/', { host: 'evil.example' }), 200);                                // the page itself holds no data
    for (const id of ['true', '0x1', '%201', '1.5', '-1']) assert.equal(await get(`/api/notes/${id}`), 400, id);
    for (const cardId of [true, [2], '0x1', null, 1.5]) {
      assert.equal(await get('/api/review/answer', json, 'POST', JSON.stringify({ cardId, rating: 3 })), 400, JSON.stringify(cardId));
    }
    assert.equal(await get('/api/suggestions/dismiss', json, 'POST', '{}'), 400);
    assert.equal(await get('/api/notes', json, 'POST', '{"hanzi":"类型二","english":5}'), 400);
    assert.equal(await get('/api/settings', json, 'PUT', '{"__proto__":1,"toString":2}'), 200); // ignored, not stored
  } finally { server.close(); }
});

// ---------------------------------------------------------------------------------------------
// Page logic that needs no browser (public/shared/review-logic.js).

test('page logic: suggested grade, the done-screen note, and "latest wins"', async () => {
  const { suggestedGrade, waitingNote, latestOnly } = await import('../public/shared/review-logic.js');
  assert.deepEqual(['ok', 'near', 'no', null].map(suggestedGrade), [3, 2, 1, 0]);

  assert.equal(waitingNote({ newTotal: 0, newHeld: 0, limitReached: true }), '');
  assert.match(waitingNote({ newTotal: 5, newHeld: 0, limitReached: true }), /^5 new cards waiting; today's limit/);
  assert.match(waitingNote({ newTotal: 2, newHeld: 1, limitReached: false }), /^1 new card held until tomorrow/);
  assert.equal(waitingNote({ newTotal: 2, newHeld: 0, limitReached: false }), ''); // they are simply next in line

  const begin = latestOnly();
  const first = begin();
  assert.equal(first(), true);
  const second = begin();                       // a newer job starts before the first has finished
  assert.deepEqual([first(), second()], [false, true]);
});

test('page files: every import points at a file and a name that exists', async () => {
  // The browser only reports a broken import when the page is opened. This catches it in `npm test`
  // by reading each page file and checking its import lines against what the target file exports.
  const { readFileSync, readdirSync, existsSync } = await import('node:fs');
  const root = new URL('../public/', import.meta.url);
  const files = ['app.js', ...['ui', 'views', 'shared'].flatMap((dir) => readdirSync(new URL(dir + '/', root)).map((f) => `${dir}/${f}`))];
  assert.ok(files.length >= 16);
  for (const file of files) {
    const source = readFileSync(new URL(file, root), 'utf8');
    for (const [, names, target] of source.matchAll(/^import \{([^}]+)\} from '([^']+)';$/gm)) {
      const url = new URL(target, new URL(file, root));
      assert.ok(existsSync(url), `${file} imports a missing file: ${target}`);
      const exported = readFileSync(url, 'utf8');
      for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
        const escaped = name.replace(/[$]/g, '\\$&'); // $ is a legal name in JavaScript but special in a pattern
        assert.match(exported, new RegExp(`export (async )?(function|const|let) ${escaped}(?![\\w$])`), `${file}: ${target} does not export ${name}`);
      }
    }
  }
});
