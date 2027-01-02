// First-visit hints: one short strip per page, shown above the page until "Got it" is clicked.
// Dismissals are remembered in the browser, so a hint appears once per browser and address.
import { $, h, fill } from './dom.js';
import { kbd, recall, remember } from './common.js';

// Each entry is a function so the elements are built fresh every time the hint is shown.
const HINTS = {
  review: () => [
    'Try to remember the answer, press ', kbd('space'), ' to check, then grade yourself from ', kbd('1'), ' to ', kbd('4'),
    '. Press ', kbd('b'), ' to see how the characters are built, or ', kbd('t'), ' to type your answers.',
  ],
  cards: () => [
    'Click a card to edit, tag or break it down. Click a tag to see only its cards.',
  ],
  add: () => [
    'Pinyin and translations are filled in as you type. Check them before saving.',
  ],
  tones: () => [
    'Listen to a word, then press two numbers for the tones you heard. Pairs you mishear come back sooner, each time with a different word.',
  ],
  discover: () => [
    'Add a word list from HSK 1 to 9, or your own from a link, or pick from the suggestions below. An AI can also suggest words based on your cards and interests.',
  ],
};

export const hasHint = (name) => name in HINTS;

/** Shows the hint for a page, or hides the strip if there is none or it was dismissed. */
export function showHint(name) {
  const box = $('#hint');
  if (!hasHint(name) || recall('hint:' + name) === '1') { box.hidden = true; return; }
  const dismiss = () => { remember('hint:' + name, '1'); box.hidden = true; };
  fill(box, h('div', {}, h('span', {}, HINTS[name]()), h('button', { onclick: dismiss }, 'Got it')));
  box.hidden = false;
}

/** Forgets every dismissal, so each hint shows again (the button on the Help page). */
export function resetHints() {
  for (const name of Object.keys(HINTS)) remember('hint:' + name, null);
}
