// First-visit hints: one short strip per page, shown above the page until "Got it" is clicked.
// Dismissals are remembered in the browser, so a hint appears once per browser and address.
import { $, h, fill } from './dom.js';
import { kbd, recall, remember } from './common.js';

// Each entry is a function so the elements are built fresh every time the hint is shown.
const HINTS = {
  review: () => [
    'Recall the answer, press ', kbd('space'), ' to flip, then grade yourself ', kbd('1'), '–', kbd('4'),
    '. Honest grades decide when the card comes back. ', kbd('b'), ' shows how the characters are built, ',
    kbd('t'), ' switches to typing your answer.',
  ],
  cards: () => [
    'Everything in your deck. Click a card to edit it, see its breakdown and give it tags. '
    + 'Tags group cards any way you like (a card can have several); click one below to filter, '
    + 'or pick it on the Review page to study just that group.',
  ],
  add: () => [
    'Pinyin and a translation are filled in for you as you type. Check them, add tags if you like, then save.',
  ],
  discover: () => [
    'Word lists such as HSK 1 can be fetched here: their words become cards a few each day. Below them are ideas '
    + 'for what to learn next, chosen to reuse characters you already have. Add one with a click, or dismiss it. '
    + 'An AI can also suggest words connected to your deck, to one tag, or to your interests.',
  ],
  texts: () => [
    'Paste a passage, put each line on its own row, and save. Every line becomes a card; extra “what comes next” '
    + 'cards show you the lines before and ask for the following one, which is what lets you recite the whole text.',
  ],
  tones: () => [
    'Ear training. You hear a word and say which tone each syllable has: press two numbers. What comes back is the '
    + 'pair of tones, each time with a different word, and sooner the more often you mishear it. Nothing is shown until you have answered.',
  ],
  stats: () => [
    'How much you review, which radicals and components keep turning up across your cards, and how far along each tag is.',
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
