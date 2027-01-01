// The "Easy to mix up" box: a word next to the ones it is confused with, with the characters that
// tell them apart underlined. Shown with the answer in Review, on a card's page, and on the Add form.
// Which words belong in it is decided by lib/similar.js; this file only draws them.
import { h } from './dom.js';
import { zh } from './common.js';
import { speakButton } from './speak.js';
import { hanChars } from '../shared/pinyin.js';

/**
 * `word` with its pinyin above, drawn by zh() in common.js like everywhere else, and the characters
 * that `other` does not have in the same place underlined. A single character, words of different
 * lengths, or the same characters in another order have nothing to point at, so nothing is underlined.
 * Only Chinese characters are compared; a letter in the word (T恤) is shown but not counted.
 */
function marked(word, pinyin, other) {
  const chars = hanChars(word), theirs = hanChars(other);
  const comparable = chars.length > 1 && chars.length === theirs.length && [...chars].sort().join('') !== [...theirs].sort().join('');
  const underline = new Set(comparable ? chars.flatMap((c, i) => (c === theirs[i] ? [] : [i])) : []);
  // pinyin that does not give one syllable per character is left out here: the row has no room for a line underneath
  const fits = pinyin.trim().split(/\s+/).filter(Boolean).length === chars.length;
  return zh(word, fits ? pinyin : '', { underline });
}

/**
 *   word    { hanzi, pinyin, english }: the word in question. With `english` it gets a line of
 *           its own above the others (Review, where the two are compared side by side).
 *   others  rows from lookalikes() in lib/similar.js: { word, pinyin, english, why, times }
 */
export function compareBox(word, others, { title = 'Easy to mix up' } = {}) {
  const row = (text, pinyin, against, meaning, note) => h('div', { class: 'cmp' },
    marked(text, pinyin, against), h('span', {}, meaning), h('span', { class: 'muted small' }, note), speakButton(text));
  return h('div', { class: 'compare' },
    h('div', { class: 'why-label' }, title),
    word.english ? row(word.hanzi, word.pinyin || '', others[0].word, word.english, '') : null,
    others.map((o) => row(o.word, o.pinyin, word.hanzi, o.english, o.times > 1 ? `${o.why} · mixed up ${o.times} times` : o.why)));
}
