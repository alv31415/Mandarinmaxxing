// "How this sentence works": per-word roles and patterns, and the card's own pinyin in the tree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { sentenceNotes } from '../lib/grammar.js';
import { breakdown } from '../lib/breakdown.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { applyRoles } from '../public/shared/tree-roles.js';

const SENTENCE = '他会说中文，说得还挺好';

test('offline: general notes on the function words of a sentence, nothing for a single word', async () => {
  const notes = await sentenceNotes(SENTENCE, { ai: false });
  assert.equal(notes.source, 'dictionary');
  assert.deepEqual(notes.words, []);
  assert.deepEqual(notes.patterns.map((p) => p.pattern), ['会 + verb', 'verb + 得 + description', '还 + verb or adjective']);
  assert.deepEqual(await sentenceNotes('中文', { ai: false }), { words: [], patterns: [], source: 'none' });
  await assert.rejects(sentenceNotes('hello'), /Nothing to explain/);
});

test('with Claude: roles are matched to the words of the tree, and a failure falls back to the offline notes', async () => {
  const id = createNote({ hanzi: SENTENCE, pinyin: 'tā huì shuō zhōng wén shuō de hái tǐng hǎo', english: 'He can speak Chinese, and quite well.' });
  try {
    const tree = breakdown(SENTENCE);
    const words = tree.children.map((n) => n.text);
    let asked;
    const reply = (w) => ({ ok: true, data: { words: w.map((text) => ({ text, role: `job of ${text}` })), patterns: [{ pattern: '会 + verb', note: 'A learned skill.' }, { pattern: '', note: 'dropped' }] } });
    const notes = await sentenceNotes(SENTENCE, { ask: async (q) => { asked = q; return reply(q.words); } });
    assert.deepEqual([asked.words, asked.pinyin, asked.english], [words, 'tā huì shuō zhōng wén shuō de hái tǐng hǎo', 'He can speak Chinese, and quite well.']);
    assert.deepEqual([notes.source, notes.words.length, notes.patterns.length], ['claude', words.length, 1]);

    // the roles replace the dictionary meanings in the tree, only when they match it word for word
    assert.equal(applyRoles(tree, notes.words), true);
    assert.equal(tree.children.find((n) => n.text === '得').gloss, 'job of 得');
    assert.equal(applyRoles(breakdown(SENTENCE), notes.words.slice(1)), false);
    assert.equal(applyRoles(breakdown('中文'), notes.words), false);

    // Claude cut the sentence differently: its patterns are kept, its roles are not
    const other = await sentenceNotes(SENTENCE, { ask: async () => reply(['他会', '说中文']) });
    assert.deepEqual([other.source, other.words, other.patterns.length], ['claude', [], 1]);

    const failed = await sentenceNotes(SENTENCE, { ask: async () => ({ ok: false, reason: 'No API credits left this month.' }) });
    assert.deepEqual([failed.source, failed.aiError, failed.patterns.length], ['dictionary', 'No API credits left this month.', 3]);
  } finally { deleteNote(id); }
});

test('the tree takes its readings from the card when the card has one syllable per character', () => {
  const de = (tree) => tree.children.find((n) => n.text === '得').pinyin;
  assert.equal(de(breakdown(SENTENCE)), 'dé'); // the dictionary's commonest reading
  const tree = breakdown(SENTENCE, undefined, 'tā huì shuō zhōng wén shuō de hái tǐng hǎo');
  assert.equal(de(tree), 'de');
  const zhongwen = tree.children.find((n) => n.text === '中文');
  assert.deepEqual([zhongwen.pinyin, zhongwen.children.map((c) => c.pinyin)], ['zhōng wén', ['zhōng', 'wén']]);
  assert.equal(de(breakdown(SENTENCE, undefined, 'tā huì shuō')), 'dé'); // pinyin that does not fit is ignored
});
