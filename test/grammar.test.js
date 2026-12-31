// "How this sentence works": the walk through a sentence, per-word roles, and the card's own pinyin in the tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { sentenceNotes } from '../lib/grammar.js';
import { breakdown } from '../lib/breakdown.js';
import { segment, saveSplit } from '../lib/dictionary.js';
import { openDb } from '../lib/db.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { applyRoles } from '../public/shared/tree-roles.js';

const SENTENCE = '他会说中文，说得还挺好';

test('offline: general notes on the function words of a sentence, nothing for a single word', async () => {
  const notes = await sentenceNotes(SENTENCE, { ai: false });
  assert.equal(notes.source, 'dictionary');
  assert.deepEqual(notes.words, []);
  assert.deepEqual(notes.patterns.map((p) => p.pattern), ['会 + verb', 'verb + 得 + description', '还 + verb or adjective']);
  assert.deepEqual(await sentenceNotes('中文', { ai: false }), { overview: '', steps: [], reuse: [], words: [], patterns: [], source: 'none' });
  await assert.rejects(sentenceNotes('hello'), /Nothing to explain/);
});

test('with an AI: roles are matched to the words of the tree, and a failure falls back to the offline notes', async () => {
  const id = createNote({ hanzi: SENTENCE, pinyin: 'tā huì shuō zhōng wén shuō de hái tǐng hǎo', english: 'He can speak Chinese, and quite well.' });
  try {
    const tree = breakdown(SENTENCE);
    const words = tree.children.map((n) => n.text);
    let asked;
    const reply = (w, steps = [
      { chunk: ' 他会说中文 ', pinyin: 'Tā huì shuō zhōng wén', text: ' He can speak Chinese. ', without: '' },
      { chunk: '得', pinyin: 'dé dé', text: 'The glue.', without: 'Without 得 it breaks.' },   // pinyin with the wrong number of syllables
      { chunk: 'no Chinese', pinyin: '', text: 'dropped', without: '' }, { chunk: '还', pinyin: 'hái', text: '', without: '' },
    ]) => ({ ok: true, data: {
      overview: ' Two halves. ', steps,
      reuse: [{ hanzi: '她会做饭', pinyin: 'tā huì zuò fàn', english: 'She can cook' }, { hanzi: '我会', pinyin: 'x', english: 'I can' }, { hanzi: '好', pinyin: 'hǎo', english: '' }],
      words: w.map((text) => ({ text, role: `job of ${text}` })),
    } });
    const notes = await sentenceNotes(SENTENCE, { ask: async (q) => { asked = q; return reply(words); } });
    // the AI is not given the program's cut: it makes its own, and the request stays the same whatever cut is saved
    assert.deepEqual(asked, { sentence: SENTENCE, pinyin: 'tā huì shuō zhōng wén shuō de hái tǐng hǎo', english: 'He can speak Chinese, and quite well.' });
    assert.deepEqual([notes.source, notes.words.length, notes.patterns.length, notes.overview], ['ai', words.length, 0, 'Two halves.']);
    // chunks without Chinese or without an explanation are dropped; pinyin that does not fit comes from the dictionary
    assert.deepEqual(notes.steps, [
      { chunk: '他会说中文', pinyin: 'tā huì shuō zhōng wén', text: 'He can speak Chinese.', without: '' },
      { chunk: '得', pinyin: 'de', text: 'The glue.', without: 'Without 得 it breaks.' },
    ]);
    assert.deepEqual(notes.reuse.map(({ hanzi, pinyin, english }) => ({ hanzi, pinyin, english })),
      [{ hanzi: '她会做饭', pinyin: 'tā huì zuò fàn', english: 'She can cook' }, { hanzi: '我会', pinyin: 'wǒ huì', english: 'I can' }]);
    // each sentence to try comes with its words (for adding one as a card) and whether it is a card already
    assert.deepEqual(notes.reuse[0].parts.map((p) => [p.text, p.pinyin, p.type]), [['她', 'tā', 'char'], ['会', 'huì', 'char'], ['做饭', 'zuò fàn', 'word']]);
    assert.ok(notes.reuse[0].parts[2].gloss.length > 0);
    assert.equal(notes.reuse[0].noteId, null);
    const made = createNote({ hanzi: '她会做饭。', pinyin: 'tā huì zuò fàn', english: 'She can cook' });
    try {
      const later = await sentenceNotes(SENTENCE, { ask: async () => reply(words) });
      assert.equal(later.reuse[0].noteId, made); // found by its characters, whatever the punctuation
    } finally { deleteNote(made); }

    // the roles replace the dictionary meanings in the tree, only when they match it word for word
    assert.equal(applyRoles(tree, notes.words), true);
    assert.equal(tree.children.find((n) => n.text === '得').gloss, 'job of 得');
    assert.equal(applyRoles(breakdown(SENTENCE), notes.words.slice(1)), false);
    assert.equal(applyRoles(breakdown('中文'), notes.words), false);

    // the AI's words do not add up to the sentence: its explanation is kept, its roles are not
    const other = await sentenceNotes(SENTENCE, { ask: async () => reply(['他会', '说中文']) });
    assert.deepEqual([other.source, other.words, other.steps.length], ['ai', [], 2]);
    assert.deepEqual(breakdown(SENTENCE).children.map((n) => n.text), words); // and the tree is as it was
    // no usable chunk at all: the offline notes, and the reason
    const useless = await sentenceNotes(SENTENCE, { ask: async () => reply(words, []) });
    assert.deepEqual([useless.source, useless.patterns.length, useless.aiError], ['dictionary', 3, 'Claude couldn’t answer. Please try again.']);

    const failed = await sentenceNotes(SENTENCE, { ask: async () => ({ ok: false, reason: 'No API credits left this month.' }) });
    assert.deepEqual([failed.source, failed.aiError, failed.patterns.length], ['dictionary', 'No API credits left this month.', 3]);
  } finally { deleteNote(id); }
});

test('the tree takes its readings from the card when the card has one syllable per character', () => {
  const de = (tree) => tree.children.find((n) => n.text === '得').pinyin;
  assert.equal(de(breakdown(SENTENCE)), 'de'); // no card: the reading it usually has as a word of its own, as autoPinyin() gives it
  assert.equal(de(breakdown(SENTENCE, undefined, 'tā huì shuō zhōng wén shuō dé hái tǐng hǎo')), 'dé'); // the card says otherwise: the card wins
  const tree = breakdown(SENTENCE, undefined, 'tā huì shuō zhōng wén shuō de hái tǐng hǎo');
  assert.equal(de(tree), 'de');
  const zhongwen = tree.children.find((n) => n.text === '中文');
  assert.deepEqual([zhongwen.pinyin, zhongwen.children.map((c) => c.pinyin)], ['zhōng wén', ['zhōng', 'wén']]);
  assert.equal(de(breakdown(SENTENCE, undefined, 'tā huì shuō dé')), 'de'); // pinyin that does not fit is ignored
});

test("the AI's cut of a sentence is saved and becomes the cut of the tree", async () => {
  const text = '把手洗干净，好吗';
  const cut = (t) => segment(t).filter((s) => s.han).map((s) => s.text);
  const saved = () => openDb().prepare('SELECT text, words FROM splits ORDER BY text').all().map((r) => [r.text, r.words]);
  const reply = (w) => ({ ok: true, data: {
    overview: 'x', steps: [{ chunk: '把手洗干净', pinyin: '', text: 'Wash your hands.', without: '' }], reuse: [],
    words: w.map((t) => ({ text: t, role: `job of ${t}` })),
  } });
  try {
    assert.deepEqual(cut(text), ['把', '手洗', '干净', '好', '吗']); // the dictionary rules get this one wrong
    const notes = await sentenceNotes(text, { ask: async () => reply(['把', '手', '洗', '干净', '好', '吗']) });
    assert.deepEqual(notes.words.map((w) => w.text), ['把', '手', '洗', '干净', '好', '吗']);
    assert.deepEqual(cut(text), ['把', '手', '洗', '干净', '好', '吗']);
    // only the stretch that differs from the dictionary rules is stored; 好吗 was already cut that way
    assert.deepEqual(saved(), [['把手洗干净', '["把","手","洗","干净"]']]);
    // the same stretch inside another text is cut the same way
    assert.deepEqual(cut('请把手洗干净！'), ['请', '把', '手洗', '干净']); // a different stretch: still the dictionary rules
    assert.deepEqual(cut('好。把手洗干净。'), ['好', '把', '手', '洗', '干净']);
    assert.equal(applyRoles(breakdown(text), notes.words), true);

    // a word the dictionary does not have is cut by the dictionary rules; its pieces share its role
    const lumped = await sentenceNotes(text, { ask: async () => reply(['把', '手', '洗干净', '好吗']) });
    assert.deepEqual(lumped.words.map((w) => [w.text, w.role]), [['把', 'job of 把'], ['手', 'job of 手'], ['洗', 'job of 洗干净'], ['干净', 'job of 洗干净'], ['好', 'job of 好吗'], ['吗', 'job of 好吗']]);

    // refused: characters missing or changed, or a word that reaches across the comma
    assert.equal(saveSplit(text, ['把', '手', '洗', '干净']), null);
    assert.equal(saveSplit(text, ['把', '手', '洗', '干净好', '吗']), null);
    assert.equal(saveSplit(text, ['把', '手', '', '洗', '干净', '好', '吗']), null);
    assert.equal(saved().length, 1);
    // the AI agreeing with the dictionary rules again removes the correction
    saveSplit(text, ['把', '手洗', '干净', '好', '吗']);
    assert.deepEqual(saved(), []);
  } finally { openDb().exec('DELETE FROM splits'); }
});

test('offline: a verb whose halves were pulled apart is pointed out', async () => {
  const patterns = async (t) => (await sentenceNotes(t, { ai: false })).patterns.map((p) => p.pattern);
  const notes = await sentenceNotes('他今天又放我鸽子了', { ai: false });
  assert.equal(notes.patterns[0].pattern, '放 … 鸽子');
  assert.match(notes.patterns[0].note, /放鸽子 \(fàng gē zi\), "to stand sb up/);
  assert.ok((await patterns('你帮我个忙吧')).includes('帮 … 忙'));
  assert.ok((await patterns('我睡了一下觉')).includes('睡 … 觉'));
  // not everything that could be joined is a pulled-apart verb
  for (const t of ['这是我的', '他的人很好', '我在他家', '大的人', '我有一个朋友']) assert.ok(!(await patterns(t)).some((p) => p.includes('…')), t);
});
