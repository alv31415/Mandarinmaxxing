// "How this sentence works": what each word is doing in a sentence, and the patterns it is built
// from. The breakdown tree answers "what is this piece?" from the dictionary, one word at a time.
// That cannot say why 会 stands before 说, or what 得 is for; this file is for those questions.
//
// Two sources, as everywhere else in the app:
//   Claude      reads the whole sentence: one line per word on its job here, and a few patterns.
//               The answer is kept in ai_cache, so each sentence is asked about once.
//   offline     a small table of the commonest function words (below). It cannot read context,
//               so it only says what such a word usually does.
import { openDb } from './db.js';
import { segment, cardKey, hanChars } from './dictionary.js';
import { explainSentence } from './claude.js';
import { httpError } from './errors.js';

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

/** The offline notes for a list of words: one per function word, in order of first appearance. */
function offlinePatterns(words) {
  const seen = new Set();
  const out = [];
  for (const w of words) {
    if (!FUNCTION_WORDS[w] || seen.has(w)) continue;
    seen.add(w);
    out.push({ pattern: FUNCTION_WORDS[w][0], note: FUNCTION_WORDS[w][1] });
  }
  return out;
}

/**
 * The notes for a piece of Chinese text:
 *   { words: [{ text, role }], patterns: [{ pattern, note }], source: 'claude' | 'dictionary' | 'none' }
 * `words` has one entry per word of the breakdown tree, in the same order, and is filled only by
 * Claude. A single word is not a sentence: it gets source 'none' and nothing else.
 * `ai` false skips Claude; the page asks that way first so it has something to show at once.
 */
export async function sentenceNotes(rawText, { ai = true, ask = explainSentence, db = openDb() } = {}) {
  const text = String(rawText ?? '').trim();
  if (!hanChars(text).length) throw httpError(400, 'Nothing to explain.');
  const words = segment(text).filter((s) => s.han).map((s) => s.text);
  if (words.length < 2) return { words: [], patterns: [], source: 'none' };
  const offline = { words: [], patterns: offlinePatterns(words), source: 'dictionary' };
  if (!ai) return offline;
  // If this is one of your cards, its pinyin and meaning tell Claude which reading you intend.
  const card = db.prepare('SELECT pinyin, english FROM notes WHERE card_key = ?').get(cardKey(text));
  const res = await ask({ sentence: text, pinyin: card?.pinyin || '', english: card?.english || '', words });
  if (!res.ok) return { ...offline, aiError: res.reason };
  // One role per word, in order; if Claude split the sentence differently, the roles cannot be
  // matched to the tree, so only its patterns are used.
  const roles = res.data.words;
  const aligned = roles.length === words.length && roles.every((r, i) => r.text === words[i]);
  return {
    words: aligned ? roles.map((r) => ({ text: r.text, role: r.role.trim() })) : [],
    patterns: res.data.patterns.map((p) => ({ pattern: p.pattern.trim(), note: p.note.trim() })).filter((p) => p.pattern && p.note),
    source: 'claude',
  };
}
