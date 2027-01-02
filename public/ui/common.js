// Small pieces used by several pages: what we know about the session, messages, Chinese text, labels.
import { $, h, fill } from './dom.js';
import { HAN, toneOf } from '../shared/pinyin.js';
import { isSubmitEnter, composing } from '../shared/keys.js';

/** Facts refreshed from GET /api/state on every navigation (see route() in app.js). */
export const session = {
  settings: { toneColors: true, breakdownDepth: 'parts', autoSpeak: true, listening: false },
  ai: false,          // can the AI be asked: is there a key for the chosen provider, and is it not switched off?
  aiOff: false,       // switched off for this run (MANDARIN_NO_AI=1), whatever keys there are
  aiName: 'AI',       // what to call it on buttons: 'Claude', 'OpenAI', 'Gemini'
  providers: [],      // the providers to choose from, each with the end of its key if there is one ("…aB3d"); never the key itself
  about: {},          // the versions running ({ version, node, platform }), put into bug reports
  sandbox: false,     // this is the test copy started with `npm run sandbox`
  deckSize: 0,        // number of notes; 0 means a first-time user
  starterCount: 0,    // how many example cards the welcome screen offers
};

// ---------- messages ----------
let toastTimer;
const hideMessage = () => { $('#toast').hidden = true; fill($('#said')); fill($('#alarm')); };
/** Puts a message at the bottom of the screen, in place of the one before. `stays`: until it is closed, and it gets a button for that. */
function say(message, stays) {
  const el = $('#toast');
  clearTimeout(toastTimer);
  fill(el, h('span', {}, message), stays ? h('button', { title: 'Close this message', 'aria-label': 'Close this message', onclick: hideMessage }, '×') : null);
  el.classList.toggle('stays', stays);
  el.hidden = false;
  // The same words for someone who cannot see them (the two parts are in index.html). A screen reader reads
  // out what is newly put into such a part, so each message goes in as a new piece, also when it repeats the last one.
  fill($('#said'), stays ? null : h('span', {}, message));
  fill($('#alarm'), stays ? h('span', {}, message) : null);
  if (!stays) toastTimer = setTimeout(hideMessage, 2600);
}
let boxes = 0;
/**
 * A label and the box it names, tied together:  labelled('English', fields.english)
 * Tied means that a screen reader says "English" when you reach the box, and that a click on the word puts you
 * in it. The tie is the box's id, repeated in the label's `for`. The id is a number counted up here, because a
 * card's form can be on screen twice (on the page and in the side panel) and an id must not be.
 */
export function labelled(text, box) {
  box.id ||= 'box' + ++boxes;
  return [h('label', { for: box.id }, text), box];
}

/** A short message that something was done ("Saved"). It goes away by itself after a moment. */
export const toast = (message) => say(message, false);
/**
 * A message that something went wrong. It stays until you close it, until the next message takes its
 * place, or until unsay() takes it back: an explanation ("This tag belongs to the word list …") takes longer to read than a moment.
 */
export const problem = (message) => say(message, true);
/** Takes `message` off the screen if it is the one showing: for a message that has stopped being true. */
export function unsay(message) {
  if ($('#toast span')?.textContent === message) hideMessage();
}

/** Hover tooltips: any element with a data-tip attribute shows that text next to the mouse. */
export function installTooltips() {
  const tip = $('#tip');
  document.addEventListener('mousemove', (e) => {
    const el = e.target.closest?.('[data-tip]');
    if (!el) { tip.hidden = true; return; }
    tip.textContent = el.dataset.tip;
    tip.hidden = false;
    tip.style.left = Math.min(e.clientX + 12, innerWidth - tip.offsetWidth - 8) + 'px';
    tip.style.top = e.clientY - 34 + 'px';
  });
}

// ---------- things the browser remembers between visits ----------
// localStorage is a small key/value store the browser keeps per site address. It can be switched
// off (private windows), so reads and writes must not be allowed to break the page.
export function recall(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
export function remember(key, value) {
  try {
    if (value == null) localStorage.removeItem(key); else localStorage.setItem(key, String(value));
  } catch { /* storage unavailable: the choice just will not be remembered */ }
}

/**
 * The tag the Review page is narrowed to (0: all cards). It is remembered between visits, and it is
 * how another page says "review this tag": reviewTag(id, name) notes the tag and opens Review.
 *
 * A tag is remembered by its number and its name together. The number alone is not enough: the
 * database gives the number of a deleted tag to the next tag you create, so a remembered "3" could
 * come to mean a tag you never chose. Review sends both, and the server takes the choice to be
 * gone unless tag 3 still has that name (reviewScope in server.js). This covers every way a tag
 * disappears: deleted on Cards, taken off its last card, or gone with its text or word list.
 */
export const reviewScope = {
  get: () => Number(recall('scope')) || 0,
  /** The name remembered with it, or '' if it was chosen without one. */
  name: () => recall('scopeName') || '',
  /** What to add to a request's address for this tag: '?tag=3&name=colours', or '' for all cards. */
  query: (id, name) => (!id ? '' : `?tag=${id}` + (name ? '&name=' + encodeURIComponent(name) : '')),
  /** `name` may be left out by a caller that does not know it; Review fills it in on its next answer from the server. */
  set(tagId, name = '') {
    remember('scope', tagId || null);
    remember('scopeName', tagId && name ? name : null);
  },
};
export function reviewTag(tagId, name = '') {
  reviewScope.set(tagId, name);
  location.hash = '#/review';
}

// ---------- Chinese text ----------
/**
 * Chinese text, with pinyin above each character and tone colours.
 *   showPinyin  false to hide the pinyin (lists, and the question side of a card)
 *   color       false to hide tone colours as well, so the question side does not give tones away
 *   underline   which Chinese characters to underline, as a Set of their places (0 is the first): "Easy to mix up" uses it
 * Anything that is not a Chinese character (the T of T恤, a digit, a comma) is shown as it is, with no pinyin above.
 * Pinyin is matched to characters one syllable each; if the counts differ it is shown underneath instead.
 */
export function zh(hanzi, pinyin = '', { cls = '', showPinyin = true, color = true, underline = null } = {}) {
  const syllables = pinyin.trim().split(/\s+/).filter(Boolean);
  const chars = [...hanzi];
  const aligned = syllables.length === chars.filter((c) => HAN.test(c)).length;
  const tones = session.settings.toneColors && color ? 'tones' : '';
  const out = h('span', { class: `zh ${tones} ${cls}`, lang: 'zh-Hans' });
  let i = 0; // counts the Chinese characters: letters, digits and punctuation have no syllable
  for (const c of chars) {
    if (!HAN.test(c)) { out.append(c); continue; }
    const nth = i++;
    const text = underline?.has(nth) ? h('u', {}, c) : c;
    if (!aligned) { out.append(text); continue; }
    const syllable = syllables[nth];
    const tone = 't' + toneOf(syllable);
    out.append(showPinyin ? h('ruby', { class: tone }, text, h('rt', { class: tone }, syllable)) : h('span', { class: tone }, text));
  }
  if (!aligned && showPinyin && pinyin) return h('span', {}, out, h('div', { class: 'py' }, pinyin));
  return out;
}

// ---------- labels ----------
const DIRECTION_LABELS = { zh2en: '中 → EN', en2zh: 'EN → 中', listen: '🔊 → 中', next: 'next line' };
export const directionLabel = (direction) => DIRECTION_LABELS[direction] || direction;

/** plural(1, 'card') -> "1 card";  plural(3, 'card') -> "3 cards" */
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** "in 5 min", "in 3 h", "in 12 d", or "due now" for a time in ms since 1970. */
export function fmtDue(ms) {
  const minutes = (ms - Date.now()) / 60000;
  if (minutes <= 0) return 'due now';
  if (minutes < 60) return `in ${Math.ceil(minutes)} min`;
  if (minutes < 60 * 24) return `in ${Math.round(minutes / 60)} h`;
  return `in ${Math.round(minutes / 1440)} d`;
}

export const dayLabel = (ms) => new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** A keyboard key drawn as a small box. */
export const kbd = (key) => h('kbd', {}, key);

// ---------- forms ----------
/** { hanzi: <input>, english: <input> }  ->  { hanzi: '你好', english: 'Hello' } */
export const formValues = (fields) => Object.fromEntries(Object.entries(fields).map(([name, el]) => [name, el.value]));

/** Enter in one of these single-line boxes runs `save` (see isSubmitEnter for which Enters count). */
export function saveOnEnter(inputs, save) {
  for (const input of inputs) {
    input.addEventListener('keydown', (e) => {
      if (!isSubmitEnter(e)) return;
      e.preventDefault();
      save();
    });
  }
}

/**
 * Copies text to the clipboard; resolves with whether the browser allowed it. `text` may be a promise:
 * Safari only allows copying at the moment of the click, so the copy must start before the text has arrived.
 */
export async function copyText(text) {
  try {
    if (typeof ClipboardItem === 'undefined') await navigator.clipboard.writeText(await text);
    else await navigator.clipboard.write([new ClipboardItem({ 'text/plain': Promise.resolve(text).then((t) => new Blob([t], { type: 'text/plain' })) })]);
    return true;
  } catch { return false; }
}

/**
 * Runs `work` (something that waits, such as a request to the AI) while `button` is switched off
 * and shows `label`, e.g. "Asking Claude…". The button is put back however `work` ends, also when
 * it fails, so it can never be left stuck. Resolves with whatever `work` returns.
 */
export async function withBusy(button, label, work) {
  const before = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try {
    return await work();
  } finally {
    button.disabled = false;
    button.textContent = before;
  }
}

/** withBusy for a request to the AI: the button says "Asking Claude…" (or whichever AI is set up) meanwhile. */
export const askAi = (button, work) => withBusy(button, `Asking ${session.aiName}…`, work);

// ---------- small pieces several pages draw the same way ----------
/** A tick box with its label after it. `label` is text or elements. */
export const checkBox = (checked, onchange, ...label) => h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange }), label);

/** A chip that is a button and can be on or off (a tag in a picker, a depth of the breakdown). */
export const pickChip = (on, label, attrs) => h('button', { ...attrs, class: 'chip pick' + (on ? ' on' : '') }, label);

/** A link that opens in a new tab, so the app stays where it is. `attrs`: anything more, such as a class. */
export const outsideLink = (href, label, attrs = {}) => h('a', { ...attrs, href, target: '_blank', rel: 'noopener' }, label);

/** HSK level as it is written: 1 to 6, and "7–9" for the advanced band, which the data keeps as level 7. */
export const hskLevel = (level) => (level === 7 ? '7–9' : level);

/**
 * The attributes that make a <div> work like a button: { ...pressable(open) } in the attributes of h().
 * A div with only a click listener can be used with a mouse and nothing else. These add the three things a real
 * button has: the Tab key stops on it (tabindex), a screen reader calls it a button (role), and Enter or space
 * press it. Used where a real <button> would not do: a bar of a chart on Stats is a row of a grid.
 */
export const pressable = (press) => ({
  role: 'button', tabindex: 0, onclick: press,
  onkeydown: (e) => {
    if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return; // not a key pressed on a button inside it
    e.preventDefault(); // space would scroll the page
    press(e);
  },
});

/** Escape pressed anywhere inside `el` runs `cancel`, and goes no further (it would otherwise close the whole side panel). */
export function escapeTo(el, cancel) {
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || composing(e)) return; // Escape on a Chinese keyboard's candidates cancels those, not the form
    e.stopPropagation();
    cancel();
  });
}

/**
 * Call after a card was added, edited or deleted from a shared form. The page on screen hears it
 * through ctx.onDeckChanged() and brings itself up to date (see route() in app.js).
 */
export const deckChanged = () => document.dispatchEvent(new Event('deckchanged'));

/** Opens the Add page with this text filled in. */
export function goAdd(hanzi) {
  location.hash = '#/add?text=' + encodeURIComponent(hanzi);
}
