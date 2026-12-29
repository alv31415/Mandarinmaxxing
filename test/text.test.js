// Chinese text (lib/dictionary.js, lib/breakdown.js, public/shared/pinyin.js): pinyin, word splitting, breakdown, answer checking.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { numericToMarks, autoPinyin, segment } from '../lib/dictionary.js';
import { componentsOf, breakdown } from '../lib/breakdown.js';

test('tone numbers become tone marks', () => {
  assert.equal(numericToMarks('hao3'), 'hǎo');
  assert.equal(numericToMarks('lu:4'), 'lǜ');
  assert.equal(numericToMarks('xue2'), 'xué');
  assert.equal(numericToMarks('gui4'), 'guì');
  assert.equal(numericToMarks('liu2'), 'liú');
  assert.equal(numericToMarks('ma5'), 'ma');
});

test('phrases are split into dictionary words and given pinyin', () => {
  assert.deepEqual(segment('没关系').map((s) => s.text), ['没关系']);
  assert.deepEqual(segment('他会说中文').map((s) => s.text), ['他', '会', '说', '中文']);
  // two ways to cut with the same number of words: the more common words win (手机, not 把手)
  assert.deepEqual(segment('我把手机忘在出租车上了').map((s) => s.text), ['我', '把', '手机', '忘', '在', '出租车', '上', '了']);
  assert.deepEqual(segment('研究生命的起源').map((s) => s.text), ['研究', '生命', '的', '起源']);
  // known words stay whole even when their characters are very common alone
  assert.deepEqual(segment('我有点累').map((s) => s.text), ['我', '有点', '累']);
  // text that is not Chinese is kept as one piece
  assert.deepEqual(segment('我用iPhone，你呢？').map((s) => s.text), ['我', '用', 'iPhone，', '你', '呢', '？']);
  assert.equal(autoPinyin('他会说中文'), 'tā huì shuō zhōng wén');
  assert.equal(autoPinyin('好吧'), 'hǎo ba');
  assert.equal(autoPinyin('你为啥是gay').split(' ').length, 4, 'one syllable per Chinese character, Latin skipped');
});

test('characters break down into components with roles', () => {
  assert.deepEqual(componentsOf('好'), ['女', '子']);
  assert.deepEqual(componentsOf('得'), ['彳', '旦', '寸']);
  const tree = breakdown('好');
  assert.equal(tree.type, 'char');
  assert.deepEqual(tree.children.map((c) => c.text), ['女', '子']);
  assert.equal(tree.children[0].role, 'radical');
});

test('typed answers: spacing or numbering does not change the verdict', async () => {
  const shared = await import('../public/shared/pinyin.js');
  assert.deepEqual(['hǎo', 'ma', 'lǜ', 'Shéi'].map(shared.toneOf), [3, 5, 4, 2]);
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
  // ü can be typed as u: or v
  const green = { hanzi: '绿色', pinyin: 'lǜ sè' };
  for (const good of ['lu:4 se4', 'lv4se4', 'lǜ sè']) assert.equal(shared.checkTyped(good, green), 'ok', good);
  assert.equal(shared.checkTyped('lu4 se4', green), 'no');             // lu is a different sound from lü
  // the typed answer cut into pieces, each marked against the card
  const marks = (typed, c) => shared.compareTyped(typed, c).map((p) => `${p.text}:${p.mark}`).join(' ');
  assert.equal(marks('ni3 hao3', card), 'ni3:ok hao3:ok');
  assert.equal(marks('ni2hao', card), 'ni2:tone hao:tone');             // wrong tone, missing tone
  assert.equal(marks('Ni3 men', card), 'ni3:ok men:wrong');
  assert.equal(marks('你们', card), '你:ok 们:wrong');
  assert.equal(marks('lv4 se4', green), 'lü4:ok se4:ok');
  // not the same number of pieces, or syllables that cannot be told apart: shown whole, unmarked
  assert.deepEqual(shared.compareTyped(' ni3 ', card), [{ text: 'ni3', mark: null }]);
  assert.deepEqual(shared.compareTyped('nǐhǎo', card), [{ text: 'nǐhǎo', mark: null }]);
  assert.deepEqual(shared.compareTyped('你', card), [{ text: '你', mark: null }]);
});

test('a typed answer is marked without failing when the card\'s pinyin has no spaces', async () => {
  const { checkTyped, compareTyped } = await import('../public/shared/pinyin.js');
  const card = { hanzi: '你好', pinyin: 'nǐhǎo' }; // one run with two tone marks: its syllables cannot be told apart
  assert.equal(checkTyped('nihao', card), 'near');
  assert.deepEqual(compareTyped('nihao', card), [{ text: 'nihao', mark: null }], 'shown whole, not marked part by part');
  assert.deepEqual(compareTyped('nǐhǎo', card), [{ text: 'nǐhǎo', mark: null }]);
});

test('pinyin fits when it has one syllable per character, and empty pinyin never fits', async () => {
  const { pinyinFits } = await import('../lib/dictionary.js');
  assert.equal(pinyinFits('nǐ hǎo', '你好'), true);
  assert.equal(pinyinFits('  hóng ', '红'), true);
  assert.equal(pinyinFits('nǐ', '你好'), false);
  assert.equal(pinyinFits('nǐ hǎo', '你好！'), true, 'punctuation is not a character to pronounce');
  assert.equal(pinyinFits('', '红'), false, 'the old check counted an empty string as one syllable');
  assert.equal(pinyinFits('   ', '红'), false);
  assert.equal(pinyinFits('', ''), false);
});

test('a drafted card falls back to the dictionary when the AI gives no usable pinyin', async () => {
  const { draft, describe, why } = await import('../lib/lookup.js');
  const claude = (data) => async () => ({ ok: true, data: { english: 'red', literal: '', note: '', ...data } });

  const blank = await draft('红', { ask: claude({ pinyin: '' }) });
  assert.equal(blank.pinyin, 'hóng', 'a blank pinyin for a single character is replaced');
  assert.equal(blank.source, 'ai');
  assert.equal(blank.english, 'red');
  assert.equal((await draft('你好', { ask: claude({ pinyin: 'nǐ' }) })).pinyin, 'nǐ hǎo', 'wrong number of syllables');
  assert.equal((await draft('你好', { ask: claude({ pinyin: ' Ní Hǎo ' }) })).pinyin, 'ní hǎo', 'a fitting answer is kept');

  const refused = await draft('你好', { ask: async () => ({ ok: false, reason: 'no credits' }) });
  assert.equal(refused.source, 'dictionary');
  assert.equal(refused.aiError, 'no credits');
  const never = () => { throw new Error('the AI must not be asked'); };
  assert.equal((await draft('你好', { ai: false, ask: never })).source, 'dictionary');
  await assert.rejects(draft('hello', { ask: never }), (e) => e.status === 400);

  assert.equal(describe(' 你好 ').pinyin, 'nǐ hǎo');
  assert.throws(() => describe('hello'), (e) => e.status === 400);
  const offline = await why('好', { ask: async () => ({ ok: false, reason: 'offline' }) });
  assert.equal(offline.source, 'dictionary');
  assert.ok(offline.why.length > 0);
  assert.deepEqual(await why('好', { ask: async () => ({ ok: true, data: { why: ' Woman and child. ' } }) }), { why: 'Woman and child.', source: 'ai' });
});
