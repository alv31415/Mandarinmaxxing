// The small words of grammar (lib/small-words.js): the hand-written meanings, and every place they must win.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { SMALL_WORDS, smallWord, smallWordReadings } from '../lib/small-words.js';
import { lookupWord, autoEnglish, autoPinyin, charTable, numericToMarks, firstSense } from '../lib/dictionary.js';
import { breakdown, charDetail, whyFacts } from '../lib/breakdown.js';
import { openDb } from '../lib/db.js';

const entries = Object.entries(SMALL_WORDS);
/** Every reading the reference data knows for one character, with tone marks, plus each without its tone (a neutral tone). */
function knownReadings(ch) {
  const marked = new Set((charTable().get(ch)?.pinyin || '').split(',').filter(Boolean));
  for (const row of openDb().prepare('SELECT pinyin FROM ref.dict WHERE simp = ?').all(ch)) marked.add(numericToMarks(row.pinyin).toLowerCase());
  const plain = [...marked].map((p) => p.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC'));
  return new Set([...marked, ...plain]);
}

test('the table keeps its own rules: real words, real readings, short meanings', () => {
  assert.ok(entries.length >= 100, 'the table is there');
  for (const [word, entry] of entries) {
    const chars = [...word];
    const meanings = typeof entry === 'string' ? [entry] : Object.values(entry);
    for (const meaning of meanings) {
      assert.ok(meaning.length > 0 && meaning.length <= 60, `${word}: "${meaning}" is ${meaning.length} characters; the tree and the panel are made for 60`);
      assert.equal(meaning, meaning.trim(), `${word}: no space at either end`);
      assert.ok(firstSense(meaning).length <= 36, `${word}: the part before the first ";" or "," stands for the word in a word-by-word draft, so it is short`);
    }
    if (chars.length === 1) {
      // one character: a meaning per reading, each a reading the reference data knows, and the usual reading among them
      assert.equal(typeof entry, 'object', `${word}: a single character says which reading each meaning is for`);
      const known = knownReadings(word);
      for (const reading of Object.keys(entry)) assert.ok(known.has(reading), `${word}: "${reading}" is not a reading the dictionary has (${[...known].join(', ')})`);
      const usual = lookupWord(word).pinyin[0];
      assert.ok(entry[usual], `${word}: the reading it is given when it stands alone (${usual}) has no meaning in the table`);
    } else {
      // several characters: one meaning, and the dictionary must know the word, or the app would never cut it out of a sentence
      assert.equal(typeof entry, 'string', `${word}: a longer word has one meaning`);
      assert.ok(openDb().prepare('SELECT 1 FROM ref.dict WHERE simp = ?').get(word), `${word} is not in the dictionary`);
    }
  }
});

test('a small word standing by itself gets the hand-written meaning, by its reading', () => {
  assert.equal(lookupWord('的').gloss, "'s; links a description to the noun after it");
  assert.equal(lookupWord('和').gloss, 'and; with');            // the character table says "harmony, peace"
  assert.equal(lookupWord('离').gloss, 'away from; from; to leave'); // ... "rare beast"
  assert.equal(lookupWord('一直').gloss, 'all along; always; straight on'); // the dictionary's first sense is "straight"
  // by reading
  assert.equal(smallWord('得', 'de'), '(how well); links a verb to how it is done (说得好)');
  assert.equal(smallWord('得', 'Děi '), 'must; have to', 'capitals and spaces around it do not matter');
  assert.equal(smallWord('得', 'dǎi'), undefined, 'a reading the table does not list is left to the reference data');
  // the ways a syllable is written in a sentence's pinyin: a tone number, punctuation stuck to it, the accent as a separate character
  assert.equal(smallWord('把', 'ba3'), smallWord('把', 'bǎ'));
  assert.equal(smallWord('吗', 'ma?'), smallWord('吗', 'ma'));
  assert.equal(smallWord('得', 'de\u030ci'), 'must; have to');
  // and without its tone, as these words are often said and written: the one listed reading with those letters
  for (const [word, bare, full] of [['个', 'ge', 'gè'], ['去', 'qu', 'qù'], ['来', 'lai', 'lái'], ['里', 'li', 'lǐ']]) {
    assert.ok(smallWord(word, full), `${word} ${full}`);
    assert.equal(smallWord(word, bare), smallWord(word, full), `${word} ${bare}`);
  }
  assert.equal(smallWord('过', 'guo'), '(before); after a verb: have done at some time', 'a reading listed without a tone is itself');
  assert.equal(smallWord('把', 'bà'), undefined, 'another tone than the listed one is not guessed at');
  assert.equal(smallWord('了', ''), undefined);
  assert.equal(smallWord('一下', 'whatever'), 'a bit; briefly (after a verb: 看一下)', 'a longer word has one meaning');
  assert.equal(smallWord('猫'), undefined);
  assert.deepEqual(smallWordReadings('还').map((r) => r.pinyin), ['hái', 'huán']);
  assert.deepEqual(smallWordReadings('猫'), []);
  // a word not in the table is as before
  assert.equal(lookupWord('猫').gloss, 'cat');
  assert.equal(lookupWord('你好').gloss, 'hello; hi');
});

test('a meaning drafted without AI reads the small words as a learner would', () => {
  assert.equal(autoEnglish('的').english, "'s; links a description to the noun after it"); // a card of the word itself
  assert.equal(autoEnglish('我的书').english, "I · 's · book");                              // was "I · aim · book"
  assert.equal(autoEnglish('你去过中国吗').english.split(' · ').at(-1), '?');
  assert.equal(autoEnglish('他把书放在桌子上').english.split(' · ')[0], 'he');                  // was "other"
  assert.equal(autoPinyin('我的书'), 'wǒ de shū', 'readings are untouched');
});

test('the tree: a small word of a sentence shows its job; the same character inside a word keeps its own meaning', () => {
  const node = (tree, text) => tree.children.find((n) => n.text === text);
  const sentence = breakdown('我的书');
  assert.deepEqual([node(sentence, '的').pinyin, node(sentence, '的').gloss], ['de', "'s; links a description to the noun after it"]);
  // 目的 is one word: its 的 is a character of that word, read dì, meaning "aim"
  const word = breakdown('目的');
  assert.equal(word.type, 'word');
  assert.ok(node(word, '的').gloss.startsWith('aim'), node(word, '的').gloss);
  // the meaning goes with the reading the card gives
  const must = breakdown('我得走', undefined, 'wǒ děi zǒu');
  assert.deepEqual([node(must, '得').pinyin, node(must, '得').gloss], ['děi', 'must; have to']);
  const how = breakdown('说得好');
  assert.deepEqual([node(how, '得').pinyin, node(how, '得').gloss], ['de', '(how well); links a verb to how it is done (说得好)']);
  // a reading the table does not know: the character's own meaning, as before
  const odd = breakdown('我得走', undefined, 'wǒ dǎi zǒu');
  assert.ok(node(odd, '得').gloss.startsWith('to obtain'), node(odd, '得').gloss);
  // pinyin as sentences often bring it: the question mark on the syllable, a neutral tone written bare
  const ask = breakdown('你好吗？', undefined, 'nǐ hǎo ma?');
  assert.equal(node(ask, '吗').gloss, '?; turns a statement into a yes/no question');
  const take = breakdown('拿去', undefined, 'ná qu');
  if (take.type === 'phrase') assert.equal(node(take, '去').gloss, smallWord('去', 'qù'));
  // a card that is the small word itself
  const alone = breakdown('了', undefined, 'le');
  assert.deepEqual([alone.type, alone.gloss], ['char', '(done); marks a finished action or a new situation']);
  assert.ok(alone.children.length > 0, 'and it still opens into its components');
});

test('the side panel of a character: its own meaning stays, and what it does by itself is added', () => {
  const de = charDetail('的');
  assert.ok(de.definition.startsWith('aim'), 'the character table is not overwritten');
  assert.deepEqual(de.asWord, [{ pinyin: 'de', meaning: "'s; links a description to the noun after it" }]);
  assert.deepEqual(charDetail('猫').asWord, []);
  // "why is it built like this" explains the character, so it keeps the character's meaning
  assert.ok(whyFacts('的').meaning.startsWith('aim'));
});
