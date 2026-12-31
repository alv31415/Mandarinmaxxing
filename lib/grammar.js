// "How this sentence works": a walk through a sentence in the order it is read, and what each word
// is doing in it. The breakdown tree answers "what is this piece?" from the dictionary, one word at a time.
// That cannot say why 会 stands before 说, or what 得 is for; this file is for those questions.
//
// Two sources, as everywhere else in the app:
//   the AI      reads the whole sentence: the chunks it falls into and why each is there, what is
//               lost without the words that look unnecessary, two sentences to try, and the
//               sentence cut into words with one line per word on its job here.
//               The answer is kept in ai_cache, so each sentence is asked about once. Its cut is
//               also kept (saveSplit), and from then on the breakdown tree uses it.
//   offline     a small table of the commonest function words (below). It cannot read context,
//               so it only says what such a word usually does. It also spots a verb whose two
//               halves were pulled apart (放我鸽子 is 放鸽子 with 我 in the middle).
import { openDb } from './db.js';
import { segment, saveSplit, lookupWord, cardKey, hanChars, autoPinyin, checkedPinyin } from './dictionary.js';
import { explainSentence } from './prompts.js';
import { aiState, freshFor, undoOf } from './ai.js';
import { breakdown, deckIndex } from './breakdown.js';
import { httpError } from './errors.js';
import { aiFailed } from '../public/shared/messages.js';
import { opinionsFor } from './opinions.js';

// word -> [the pattern it usually appears in, what that pattern does]
const FUNCTION_WORDS = {
  的: ['description + 的 + noun', 'Links a description or an owner to the noun after it: 我的书 "my book", 红色的车 "a red car".'],
  得: ['verb + 得 + description', 'After a verb, introduces a comment on how the action is done: 说得好 "speaks well".'],
  地: ['description + 地 + verb', 'Turns a description into "-ly" before a verb: 慢慢地走 "walk slowly".'],
  了: ['verb + 了, or sentence + 了', 'After a verb: the action is completed. At the end of a sentence: the situation has changed.'],
  过: ['verb + 过', 'Has happened at some point before (experience): 去过 "have been there".'],
  着: ['verb + 着', 'A state that is continuing: 开着 "is (left) open".'],
  会: ['会 + verb', '"Can" for a learned skill (会说中文), or "will, is likely to" for the future.'],
  能: ['能 + verb', '"Can" because ability or circumstances allow it.'],
  可以: ['可以 + verb', '"May, can": permission or possibility.'],
  要: ['要 + verb', '"Want to", "going to" or "need to", depending on context.'],
  想: ['想 + verb', '"Would like to"; softer than 要.'],
  把: ['把 + object + verb', 'Moves the object in front of the verb, to say what is done to it.'],
  被: ['被 (+ doer) + verb', 'The passive: the subject is on the receiving end of the action.'],
  还: ['还 + verb or adjective', '"Still" or "also"; before an adjective it softens it to "fairly, actually quite".'],
  就: ['就 + verb', '"Then, right away, just": stresses that something is early, easy or exactly so.'],
  才: ['才 + verb', '"Only then, not until": later or harder than expected. The opposite of 就.'],
  也: ['也 + verb', '"Also, too". It goes before the verb, never at the end of the sentence.'],
  都: ['都 + verb', '"All, both": sums up what was mentioned before it.'],
  很: ['很 + adjective', 'Links a subject to an adjective (她很高). Often it is just the link and does not really mean "very".'],
  挺: ['挺 + adjective (+ 的)', '"Quite, pretty": casual and a little weaker than 很.'],
  太: ['太 + adjective + 了', '"Too" or "so": 太贵了 "too expensive".'],
  不: ['不 + verb or adjective', '"Not", for the present, the future and habits.'],
  没: ['没(有) + verb', '"Did not, have not" for the past; with a noun, "do not have".'],
  没有: ['没有 + verb or noun', '"Did not, have not" for the past; with a noun, "do not have".'],
  吗: ['sentence + 吗', 'Turns a statement into a yes/no question.'],
  呢: ['… + 呢', '"And what about …?", or a softer tone for a question.'],
  吧: ['sentence + 吧', 'Makes a suggestion ("let\'s …") or an assumption ("…, right?").'],
  在: ['在 + place, or 在 + verb', '"At, in" a place; before a verb, "in the middle of doing".'],
  给: ['给 + person + verb', 'Does the action for, or to, that person.'],
  跟: ['跟 + person + verb', '"With" someone; also "and" between two nouns.'],
  比: ['A 比 B + adjective', 'Comparison: "A is more … than B".'],
};

// What may stand between the two halves of a pulled-apart verb: who it is done to, 了 / 过 / 着,
// and how much or how often. Kept short on purpose: anything else in between and we say nothing.
const BETWEEN = new Set(['我', '你', '您', '他', '她', '它', '我们', '你们', '他们', '她们', '咱们',
  '了', '过', '着', '个', '的', '一', '一个', '两', '几', '点', '一点', '次', '一次', '一下', '什么']);

/**
 * Verbs whose two halves were pulled apart, as notes for the offline list.
 * Many Chinese verbs are a short action plus a thing (放鸽子 "release pigeon" = to stand someone
 * up; 帮忙 "help busy" = to help), and other words can go between the halves: 放我鸽子, 帮我个忙.
 * Cut into words, the halves look unrelated. Here they are joined again: a one-character word,
 * then one to three words from BETWEEN, then a word that together with the first is a verb in the
 * dictionary (one of its meanings starts with "to ").
 */
function pulledApart(words) {
  const defs = openDb().prepare('SELECT defs FROM ref.dict WHERE simp = ?');
  const isVerb = (word) => defs.all(word).some((row) => row.defs.split('/').some((d) => d.startsWith('to ')));
  const out = [];
  words.forEach((first, i) => {
    if ([...first].length !== 1 || BETWEEN.has(first) || FUNCTION_WORDS[first]) return;
    for (let j = i + 2; j <= i + 4 && j < words.length; j++) {
      if (!BETWEEN.has(words[j - 1])) return;      // something else stands in between
      const whole = first + words[j];
      if (BETWEEN.has(words[j]) || !isVerb(whole)) continue;
      out.push({
        pattern: `${first} … ${words[j]}`,
        note: `These two belong together: ${whole} (${autoPinyin(whole)}), "${lookupWord(whole)?.gloss || ''}". Some verbs can be pulled apart like this, with other words placed between their two halves.`,
      });
      return;
    }
  });
  return out;
}

/** The offline notes for a list of words: pulled-apart verbs, then one per function word, in order of first appearance. */
function offlinePatterns(words) {
  const seen = new Set();
  const out = pulledApart(words);
  for (const w of words) {
    if (!FUNCTION_WORDS[w] || seen.has(w)) continue;
    seen.add(w);
    out.push({ pattern: FUNCTION_WORDS[w][0], note: FUNCTION_WORDS[w][1] });
  }
  return out;
}

/**
 * The notes for a piece of Chinese text:
 *   { overview, steps: [{ chunk, pinyin, text, without }], reuse: [{ hanzi, pinyin, english, noteId, parts }],
 *     words: [{ text, role }], patterns: [{ pattern, note }], source: 'ai' | 'dictionary' | 'none' }
 * The AI fills overview, steps (the sentence in chunks, in reading order), reuse (new sentences built
 * the same way) and words (one entry per word of the breakdown tree, in the same order). The AI cuts
 * the sentence into words itself; that cut is saved, so the tree shows the same words from then on. Offline
 * there are only `patterns`: general notes from the table above. A single word is not a sentence:
 * it gets source 'none' and nothing else.
 * `ai`: true asks the AI (the page does this when you press the button for a fuller explanation);
 * 'saved' gives the AI's answer only if this sentence was explained before, without sending
 * anything (what the page asks first: `asked` in the answer says whether there was one); false
 * skips the AI altogether.
 * `rewrite`: the explanation you have now, as text, when you asked for another one. The AI is asked
 * again, told what you have and what you said of it, and its new answer replaces the saved one. The
 * answer then carries `undo`, which puts the replaced one back (undoRewrite in lib/ai.js); `again`
 * says this is another try at a rewrite not kept yet, so that `undo` still leads to the first one.
 */
const EMPTY = { overview: '', steps: [], reuse: [], words: [], patterns: [] };
export async function sentenceNotes(rawText, { ai = true, ask = explainSentence, db = openDb(), rewrite = '', again = false } = {}) {
  const text = String(rawText ?? '').trim();
  if (!hanChars(text).length) throw httpError(400, 'Nothing to explain.');
  const words = segment(text).filter((s) => s.han).map((s) => s.text);
  if (words.length < 2) return { ...EMPTY, source: 'none' };
  const offline = { ...EMPTY, patterns: offlinePatterns(words), source: 'dictionary' };
  if (!ai) return offline;
  // If this is one of your cards, its pinyin and meaning tell the AI which reading you intend.
  const card = db.prepare('SELECT pinyin, english FROM notes WHERE card_key = ?').get(cardKey(text));
  const res = await ask({ sentence: text, pinyin: card?.pinyin || '', english: card?.english || '' },
    { extra: opinionsFor('sentence', { rewrite }, db), fresh: freshFor(rewrite, again), savedOnly: ai === 'saved' });
  if (res.unasked) return offline; // never explained by the AI, and not asked to now
  if (!res.ok) return { ...offline, aiError: res.reason };
  const d = res.data, clean = (v) => String(v ?? '').trim();
  // Pinyin is shown in brackets beside the Chinese. If the AI's has the wrong number of syllables,
  // the dictionary's is used instead, as for everything else the AI writes.
  const steps = d.steps.map((s) => ({ chunk: clean(s.chunk), pinyin: checkedPinyin(s.pinyin, clean(s.chunk)), text: clean(s.text), without: clean(s.without) }))
    .filter((s) => hanChars(s.chunk).length && s.text);
  const reuse = d.reuse.map((e) => ({ hanzi: clean(e.hanzi), pinyin: checkedPinyin(e.pinyin, clean(e.hanzi)), english: clean(e.english) }))
    .filter((e) => hanChars(e.hanzi).length && e.english).slice(0, 3);
  // Each sentence to try can become a card, whole or word by word. For that the page needs to know
  // whether it is a card already (noteId) and its words, each as the panel wants a word: what a
  // click on a word of a breakdown tree gives it.
  const idx = deckIndex();
  for (const e of reuse) {
    const tree = breakdown(e.hanzi, idx, e.pinyin);
    e.noteId = idx.exact.get(cardKey(e.hanzi)) ?? null;
    e.parts = (tree.type === 'phrase' ? tree.children : [tree]).map(({ type, text: word, pinyin, gloss, noteId }) => ({ type, text: word, pinyin, gloss, noteId }));
  }
  if (!steps.length) { console.error('The AI returned no usable explanation of the sentence.'); return { ...offline, aiError: aiFailed(aiState().aiName) }; }
  // The AI's cut of the sentence becomes the app's cut, as far as the dictionary agrees with it
  // (see saveSplit). `pieces` says what each of the AI's words became: itself, or, for a word the
  // dictionary does not have, the smaller words it was cut into; those share its role.
  // null: the AI's words do not add up to the sentence, so its roles cannot be matched to anything.
  const pieces = saveSplit(text, d.words.map((w) => w.text));
  return {
    ...EMPTY, overview: clean(d.overview), steps, reuse,
    words: pieces ? pieces.flatMap((list, i) => list.map((word) => ({ text: word, role: clean(d.words[i].role) }))) : [],
    source: 'ai', ...undoOf(res),
  };
}
