// Chinese text (lib/hanzi.js, public/shared/pinyin.js): pinyin, word splitting, breakdown, answer checking.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { numericToMarks, autoPinyin, segment, componentsOf, breakdown } from '../lib/hanzi.js';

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
});
