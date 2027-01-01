// Cards (lib/notes.js): creating, editing, duplicates, and what the rest of the app treats as "already have".
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withNotes } from './helpers.js'; // first: it points the app at a throwaway data folder
import { createNote, getNote } from '../lib/notes.js';
import { counts } from '../lib/scheduler.js';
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
  const b = Number(db.prepare("INSERT INTO notes(hanzi, card_key, pinyin, english, created_at) VALUES('双胞胎！', '双胞胎#legacy', 'x', 'twins!', 0)").run().lastInsertRowid);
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
