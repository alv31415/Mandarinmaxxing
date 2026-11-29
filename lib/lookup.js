// What the page asks about a piece of Chinese text before it is a card: its breakdown, a drafted
// card, and "why is it built like this?". Each combines the dictionary with Claude's answer when
// there is one. These are the functions behind /api/breakdown, /api/draft and /api/why; they live
// here, not in server.js, so that the route table stays a plain list and the tests can call them
// without starting a server.
//
// `ask` in draft() and why() is the function that calls Claude. The tests pass a stand-in, so they
// can check what happens with any answer (a refusal, an empty pinyin) without spending credits.
import { autoPinyin, autoEnglish, hanChars, pinyinFits } from './dictionary.js';
import { breakdown, deckIndex, whyFacts, offlineWhy } from './breakdown.js';
import { draftCard, explainWhy } from './claude.js';
import { httpError } from './errors.js';

/** Everything the Add page shows while you type: the tree, automatic pinyin and English, and whether it is already a card. */
export function describe(rawText) {
  const text = String(rawText ?? '').trim();
  const han = hanChars(text).join('');
  if (!han) throw httpError(400, 'Type some Chinese characters.');
  const idx = deckIndex(); // reads the whole deck, so build it once and share it (this runs as you type)
  return {
    text,
    tree: breakdown(text, idx),
    pinyin: autoPinyin(text),
    ...autoEnglish(text),
    noteId: idx.exact.get(han) ?? null, // set when this is already one of your cards
  };
}

/** A drafted card: Claude's when available (`ai` true and it answers), otherwise the dictionary's. */
export async function draft(rawHanzi, { ai = true, ask = draftCard } = {}) {
  const hanzi = String(rawHanzi ?? '').trim();
  if (!hanChars(hanzi).length) throw httpError(400, 'Type some Chinese characters.');
  const offline = { pinyin: autoPinyin(hanzi), ...autoEnglish(hanzi), literal: '', note: '', source: 'dictionary' };
  if (!ai) return offline;
  const res = await ask(hanzi);
  if (!res.ok) return { ...offline, aiError: res.reason };
  // Keep Claude's pinyin only if it has one syllable per character; otherwise the dictionary's.
  const pinyin = res.data.pinyin.trim().toLowerCase();
  return { ...res.data, pinyin: pinyinFits(pinyin, hanzi) ? pinyin : offline.pinyin, source: 'claude' };
}

/** "Why is it built like this?" — Claude's sentence when available, otherwise the dictionary's. */
export async function why(rawText, { ask = explainWhy } = {}) {
  const text = hanChars(String(rawText ?? '')).join('');
  if (!text) throw httpError(400, 'Nothing to explain.');
  const res = await ask(whyFacts(text));
  const fromClaude = res.ok ? res.data.why.trim() : '';
  if (fromClaude) return { why: fromClaude, source: 'claude' };
  return { why: offlineWhy(text), source: 'dictionary', aiError: res.reason };
}
