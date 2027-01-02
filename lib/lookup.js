// What the page asks about a piece of Chinese text before it is a card: its breakdown, a drafted
// card, and "why is it built like this?". Each combines the dictionary with the AI's answer when
// there is one. These are the functions behind /api/breakdown, /api/draft and /api/why; they live
// here, not in server.js, so that the route table stays a plain list and the tests can call them
// without starting a server.
//
// `ask` in draft() and why() is the function that calls the AI. The tests pass a stand-in, so they
// can check what happens with any answer (a refusal, an empty pinyin) without spending credits.
import { autoPinyin, autoEnglish, hanChars, checkedPinyin } from './dictionary.js';
import { breakdown, deckIndex, whyFacts, offlineWhy } from './breakdown.js';
import { draftCard, explainWhy } from './prompts.js';
import { freshFor, undoOf } from './ai.js';
import { httpError } from './errors.js';
import { ENTER_CHINESE } from '../public/shared/messages.js';
import { opinionsFor } from './opinions.js';
import { lookalikes } from './similar.js';

/**
 * Everything the Add page shows while you type: the tree, automatic pinyin and English, and whether it is already a card.
 * `pinyin`: what you typed in the pinyin box, if you did. The English then goes with that reading: 便宜 read "piányi" is "cheap".
 */
export function describe(rawText, pinyin = '') {
  const text = String(rawText ?? '').trim();
  const han = hanChars(text).join('');
  if (!han) throw httpError(400, ENTER_CHINESE);
  const idx = deckIndex(); // reads the whole deck, so build it once and share it (this runs as you type)
  return {
    text,
    tree: breakdown(text, idx),
    pinyin: autoPinyin(text),
    ...autoEnglish(text, String(pinyin ?? '').slice(0, 2000)),
    noteId: idx.exact.get(han) ?? null, // set when this is already one of your cards
    lookalikes: lookalikes(text, { noteId: idx.exact.get(han) ?? null }), // cards you have that it is easy to take this for
  };
}

/** A drafted card: the AI's when available (`ai` true and it answers), otherwise the dictionary's. */
export async function draft(rawHanzi, { ai = true, ask = draftCard } = {}) {
  const hanzi = String(rawHanzi ?? '').trim();
  if (!hanChars(hanzi).length) throw httpError(400, ENTER_CHINESE);
  const offline = { pinyin: autoPinyin(hanzi), ...autoEnglish(hanzi), literal: '', note: '', source: 'dictionary' };
  if (!ai) return offline;
  const res = await ask(hanzi);
  if (!res.ok) return { ...offline, aiError: res.reason };
  return { ...res.data, pinyin: checkedPinyin(res.data.pinyin, hanzi, () => offline.pinyin), source: 'ai' };
}

/**
 * "Why is it built like this?" — the AI's sentence when available, otherwise the dictionary's.
 * `rewrite`: the sentence you have now, when you asked for another one. The AI is then asked again,
 * told what you have and what you said of it, and its new answer replaces the saved one. The answer
 * then carries `undo`, which puts the replaced one back (undoRewrite in lib/ai.js); `again` says
 * this is another try at a rewrite not kept yet, so that `undo` still leads to the first one.
 */
export async function why(rawText, { ask = explainWhy, rewrite = '', again = false, saved = false } = {}) {
  const text = hanChars(String(rawText ?? '')).join('');
  if (!text) throw httpError(400, 'Nothing to explain.');
  // `saved`: the AI's sentence only if there is a saved one; never a request. What the side panel asks
  // first, and all it asks unless you press its button or chose "ask at once" in Settings (autoWhy).
  const res = await ask(whyFacts(text), { subject: text, savedOnly: saved, extra: opinionsFor('why', { rewrite }), fresh: freshFor(rewrite, again) });
  const fromAi = res.ok ? res.data.why.trim() : '';
  if (fromAi) return { why: fromAi, source: 'ai', ...undoOf(res) };
  if (res.unasked) return { why: offlineWhy(text), source: 'dictionary', unasked: true }; // nothing went wrong: the AI was simply not asked
  return { why: offlineWhy(text), source: 'dictionary', aiError: res.reason };
}
