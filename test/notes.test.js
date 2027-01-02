// Cards (lib/notes.js): creating, editing, duplicates, and what the rest of the app treats as "already have".
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MIN, withNotes, quietDay } from './helpers.js'; // first: it points the app at a throwaway data folder
import { createNote, getNote, listNotes } from '../lib/notes.js';
import { getSettings, setSettings, LOOKALIKE_MARK } from '../lib/db.js';
import { checkTyped } from '../public/shared/pinyin.js';
import { counts, dayStart } from '../lib/scheduler.js';
import { offlineSuggestions } from '../lib/suggest.js';
import { stats } from '../lib/stats.js';

test('the example deck is added once, with hand-written pinyin', async () => {
  const { addStarterDeck, STARTER } = await import('../lib/starter.js');
  const { openDb } = await import('../lib/db.js');
  const before = openDb().prepare('SELECT COUNT(*) n FROM notes').get().n;
  const first = addStarterDeck();
  assert.ok(first.added > 0 && first.added <= STARTER.length);
  assert.equal(addStarterDeck().added, 0); // second call skips everything
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM notes').get().n, before + first.added);
  for (const [hanzi, pinyin] of STARTER) assert.equal(pinyin.split(' ').length, [...hanzi].length, hanzi);
});

test('editing a card into a duplicate is refused, and text is tidied as on create', async () => {
  const { updateNote } = await import('../lib/notes.js');
  await withNotes([['回归五', 'regression five'], ['回归六', 'regression six']], ({ ids }) => {
    assert.throws(() => updateNote(ids[1], { hanzi: '回归五' }), (e) => e.status === 409 && e.noteId === ids[0]);
    assert.equal(getNote(ids[1]).hanzi, '回归六');                     // unchanged
    assert.equal(updateNote(ids[1], { hanzi: '  回归   六 ' }).hanzi, '回归 六');
    assert.equal(updateNote(ids[1], { english: 'same card, new meaning' }).hanzi, '回归 六'); // saving itself is not a clash
    // tones typed as numbers are stored as marks, so the card gets its tone colours and can be asked on the Tones page
    assert.equal(updateNote(ids[1], { pinyin: 'hui2 gui1 liu4' }).pinyin, 'huí guī liù');
    const typed = createNote({ hanzi: '回归七', pinyin: 'hui2 gui1 qi1', english: 'regression seven' });
    assert.equal(getNote(typed).pinyin, 'huí guī qī');
  });
});

test('punctuation and spaces do not make a new card', async () => {
  const { updateNote } = await import('../lib/notes.js');
  await withNotes([['同一张', 'the same card'], ['另一张', 'another card']], ({ ids }) => {
    for (const twin of ['同一张！', '同 一 张', '“同一张”']) {
      assert.throws(() => createNote({ hanzi: twin }), (e) => e.status === 409 && e.noteId === ids[0], twin);
    }
    assert.throws(() => updateNote(ids[1], { hanzi: '同一张。' }), (e) => e.status === 409);
    assert.equal(updateNote(ids[0], { hanzi: '同一张！' }).hanzi, '同一张！'); // adding punctuation to itself is allowed
  });
});

test('letters and digits are part of a card; capitals, wide letters, punctuation and spaces are not', async () => {
  const { cardKey } = await import('../public/shared/pinyin.js');
  assert.deepEqual(['你好！', '3D打印', '打印', 'T恤', 't 恤', 'Ｔ恤', '我叫Tom。', '我叫Tim', '我有３个', 'hello', ''].map(cardKey),
    ['你好', '3D打印', '打印', 'T恤', 'T恤', 'T恤', '我叫TOM', '我叫TIM', '我有3个', '', '']);
  await withNotes([['3D打印', '3D printing'], ['我叫Tom', 'my name is Tom'], ['T恤', 'T-shirt']], ({ ids }) => {
    // before, each of these was refused as "You already have this card."
    const print = createNote({ hanzi: '打印', english: 'to print' }), tim = createNote({ hanzi: '我叫Tim', english: 'my name is Tim' });
    assert.ok(print && tim && new Set([...ids, print, tim]).size === 5);
    // the same card written another way is still the same card
    for (const twin of ['t恤', 'Ｔ 恤', 'T恤！', '我叫 tom']) assert.throws(() => createNote({ hanzi: twin }), (e) => e.status === 409, twin);
  });
});

test('look-alike cards kept from an older version can still be edited', async () => {
  const { updateNote, deleteNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const a = createNote({ hanzi: '双胞胎', english: 'twins' });
  // an older version allowed this second card; put it in the way it would have been stored
  const b = Number(db.prepare("INSERT INTO notes(hanzi, card_key, pinyin, english, created_at) VALUES('双胞胎！', ?, 'x', 'twins!', 0)").run('双胞胎' + LOOKALIKE_MARK + 'legacy').lastInsertRowid);
  try {
    assert.equal(updateNote(a, { english: 'a pair of twins' }).english, 'a pair of twins');
    assert.deepEqual(updateNote(b, { tags: ['legacy'] }).tags, ['legacy']);
    assert.equal(updateNote(b, { hanzi: '双胞胎？' }).hanzi, '双胞胎？');       // same characters as before: allowed
    // changing a different card's characters into theirs is still refused
    const c = createNote({ hanzi: '独生子', english: 'only child' });
    try { assert.throws(() => updateNote(c, { hanzi: '双胞胎。' }), (e) => e.status === 409); } finally { deleteNote(c); }
  } finally { deleteNote(a); deleteNote(b); }
});

test('wrong kinds of values are refused and nothing is stored', async () => {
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

test('suggestions, HSK counts and offline ideas ignore punctuation when asking "do I have this?"', async () => {
  const { openDb } = await import('../lib/db.js');
  const { storedSuggestions } = await import('../lib/suggest.js');
  const db = openDb();
  db.prepare("INSERT INTO suggestions(hanzi, source, created_at) VALUES('颜色', 'ai', 0)").run();
  const hskBefore = stats().hsk.reduce((n, r) => n + r.known, 0);
  await withNotes([['颜色！', 'colour!'], ['你们。', 'you (plural).']], () => {
    assert.equal(storedSuggestions().some((s) => s.hanzi === '颜色'), false);   // no longer offered as new
    assert.equal(db.prepare("SELECT status FROM suggestions WHERE hanzi = '颜色'").get().status, 'added');
    assert.equal(stats().hsk.reduce((n, r) => n + r.known, 0), hskBefore + 2);  // both are HSK words
    assert.equal(offlineSuggestions(200).some((s) => s.hanzi === '你们' || s.hanzi === '颜色'), false);
  });
  db.prepare("DELETE FROM suggestions WHERE hanzi = '颜色'").run();
});

test('search finds pinyin typed without tone marks, with tone numbers, or run together', async () => {
  const { listNotes, deleteNote } = await import('../lib/notes.js');
  const ids = [
    createNote({ hanzi: '黄毛', pinyin: 'huáng máo', english: 'yellow hair' }),
    createNote({ hanzi: '女儿', pinyin: 'nǚ ér', english: 'daughter' }),
  ];
  try {
    const found = (q) => listNotes(q).map((n) => n.hanzi);
    for (const q of ['huang mao', 'huangmao', 'Huang2 mao2', 'huáng máo', 'huang', 'mao', '黄', 'yellow']) {
      assert.ok(found(q).includes('黄毛'), q);
    }
    for (const q of ['nv er', 'nu er', 'nǚ']) assert.ok(found(q).includes('女儿'), q); // ü typed three ways
    assert.ok(!found('huang mei').includes('黄毛'));
    assert.ok(!found('毛毛').includes('黄毛')); // characters with no letters must not match everything
    assert.ok(!found('123').includes('黄毛'));
    assert.ok(found('').includes('黄毛'));      // an empty search still lists every card
  } finally { ids.forEach((id) => deleteNote(id)); }
});

test('where a card is in its life goes by the directions you study, and a review counts from 04:00 on its day', async () => {
  const before = getSettings();
  try {
    await withNotes([['小猫', 'kitten']], ({ ids, db, cardOf }) => {
      const HOUR = 60 * MIN, noon = quietDay(), four = dayStart(noon);
      // Chinese → English is in review, due at nine in the evening; the other cards were never studied
      db.prepare('UPDATE cards SET state = 2, due = ?, stability = 5, difficulty = 5, reps = 1 WHERE id = ?').run(noon + 9 * HOUR, cardOf(ids[0], 'zh2en').id);
      const life = () => { const [n] = listNotes('小猫'); return [n.min_state, n.max_state, n.next_due]; };
      setSettings({ directions: 'both', listening: false });
      assert.deepEqual(life(), [0, 2, four], 'one of the two studied: "started"');
      setSettings({ directions: 'zh2en' });
      assert.deepEqual(life(), [2, 2, four], 'the only card you study is in review: before, this said "started" for ever');
      setSettings({ listening: true });
      assert.deepEqual(life(), [0, 2, four], 'with listening cards on, its listening card is still to come');
      setSettings({ directions: 'en2zh', listening: false });
      assert.deepEqual(life(), [0, 0, null], 'the only card you study is new');
      // the card's own page says when each card opens
      const [read, say] = getNote(ids[0]).cards;
      assert.deepEqual([read.direction, read.due, read.opens], ['zh2en', noon + 9 * HOUR, four]);
      assert.equal(say.opens, say.due, 'a card that is not in review opens at the time saved with it');
      // a card you are still learning, or learning again, is there at the minute its step ends, not from four in the morning
      setSettings({ directions: 'both', listening: false });
      db.prepare('UPDATE cards SET due = ? WHERE id = ?').run(noon + 5 * 24 * HOUR, read.id); // the review: days away
      for (const state of [1, 3]) {
        db.prepare('UPDATE cards SET state = ?, due = ? WHERE id = ?').run(state, noon + 30 * MIN, say.id);
        assert.equal(life()[2], noon + 30 * MIN);
      }
    });
  } finally { setSettings({ directions: before.directions, listening: before.listening }); }
});

test('when one card of an old look-alike pair goes, the other gets the ordinary key, so a file or a list finds it', async () => {
  const { updateNote, deleteNote, freeKey } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const { previewFile, importFile } = await import('../lib/cardfile.js');
  const { createText, deleteText } = await import('../lib/texts.js');
  const db = openDb();
  const keyOf = (id) => db.prepare('SELECT card_key FROM notes WHERE id = ?').get(id).card_key;
  // as an older version stored a pair: 你好！ first, under the key 你好, and then 你好 under a key of its own
  const pair = () => {
    const first = createNote({ hanzi: '你好！', english: 'hello!' });
    const second = Number(db.prepare("INSERT INTO notes(hanzi, card_key, pinyin, english, created_at) VALUES('你好', '', 'nǐ hǎo', 'hello', 0)").run().lastInsertRowid);
    db.prepare('UPDATE notes SET card_key = ? WHERE id = ?').run('你好' + LOOKALIKE_MARK + second, second);
    return [first, second];
  };
  const file = 'Word,Meaning\n你好,hi\n';
  let [first, second] = pair();
  try {
    // deleted: before, the file then said "1 new card", and adding it failed with the database's own error
    deleteNote(first);
    assert.equal(keyOf(second), '你好');
    assert.deepEqual([previewFile(file, db).counts.new, previewFile(file, db).counts.have], [0, 1]);
    assert.throws(() => importFile(file, {}, db), { status: 409 });
    assert.throws(() => createNote({ hanzi: '你好。', english: 'again' }), { status: 409 });
    deleteNote(second);
    // its characters changed: the key is free as well
    [first, second] = pair();
    updateNote(first, { hanzi: '您好！' });
    assert.deepEqual([keyOf(first), keyOf(second)], ['您好', '你好']);
    // while both are there, each keeps its key
    deleteNote(first); deleteNote(second);
    [first, second] = pair();
    updateNote(first, { english: 'hello there' });
    assert.deepEqual([keyOf(first), keyOf(second)], ['你好', '你好' + LOOKALIKE_MARK + second]);
    freeKey('你好', db); // asked although the key is in use: nothing happens (handing it over now would give two cards one key)
    assert.deepEqual([keyOf(first), keyOf(second)], ['你好', '你好' + LOOKALIKE_MARK + second]);
    // the other card was made by a text, and goes with the text
    deleteNote(first); deleteNote(second);
    const text = createText({ title: '问候', lines: [{ hanzi: '你好！', english: 'hello!' }] });
    first = db.prepare("SELECT id FROM notes WHERE card_key = '你好'").get().id;
    second = Number(db.prepare("INSERT INTO notes(hanzi, card_key, pinyin, english, created_at) VALUES('「你好」', '', 'nǐ hǎo', 'hello', 0)").run().lastInsertRowid);
    db.prepare('UPDATE notes SET card_key = ? WHERE id = ?').run('你好' + LOOKALIKE_MARK + second, second);
    deleteText(text.id, { cards: true });
    assert.deepEqual([db.prepare('SELECT 1 FROM notes WHERE id = ?').get(first), keyOf(second)], [undefined, '你好']);
  } finally { for (const id of [first, second]) deleteNote(id); }
});

test('a plus or a hash straight after a letter or a digit is part of a card; anywhere else it is punctuation', async () => {
  const { cardKey } = await import('../public/shared/pinyin.js');
  assert.deepEqual(['学C', '学C++', '学C#', '学 c＋＋', 'A+级', '3+个', '你好#12', '你好+', '#你好', '学C ++', '卡拉OK#12', 'C++'].map(cardKey),
    ['学C', '学C++', '学C#', '学C++', 'A+级', '3+个', '你好12', '你好', '你好', '学C', '卡拉OK#12', '']);
  await withNotes([['学C', 'to learn C']], ({ ids }) => {
    // before, each of these was refused as "You already have this card."
    const more = [createNote({ hanzi: '学C++', english: 'to learn C++' }), createNote({ hanzi: '学C#', english: 'to learn C#' })];
    assert.equal(new Set([...ids, ...more]).size, 3);
    for (const twin of ['学c++。', '学 C++', '学Ｃ＃', '学c']) assert.throws(() => createNote({ hanzi: twin }), (e) => e.status === 409, twin);
    // and a typed answer: the plus signs are part of it
    const card = { hanzi: '学C++', pinyin: 'xué C++' };
    assert.deepEqual(['学C++', '学 c++。', '学C', '学C#'].map((typed) => checkTyped(typed, card)), ['ok', 'ok', 'no', 'no']);
  });
});
