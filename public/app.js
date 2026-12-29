// Where the page starts. This file is the "router": it reads the address (#/review, #/cards,
// #/note/12, …), picks the matching view from public/views/, and shows what that view draws.
//
// How the pieces fit:
//   views/*.js   one file per page; each exports a function that draws that page
//   ui/*.js      building blocks the views share (h() to make elements, api() to call the server, …)
//   shared/*.js  logic with no page in it, also imported by the server and the tests
import { $, h, fill } from './ui/dom.js';
import { api } from './ui/api.js';
import { session, toast, installTooltips } from './ui/common.js';
import { hasHint, showHint } from './ui/hints.js';
import { closePanel } from './ui/panel.js';
import { hush } from './ui/speak.js';
import { latestOnly } from './shared/latest-only.js';
import { reviewView } from './views/review.js';
import { cardsView } from './views/cards.js';
import { noteView } from './views/note.js';
import { addView } from './views/add.js';
import { discoverView } from './views/discover.js';
import { textsView } from './views/texts.js';
import { textView } from './views/text.js';
import { statsView } from './views/stats.js';
import { settingsView } from './views/settings.js';
import { helpView } from './views/help.js';
import { checkView } from './views/check.js';

// address -> view. '#/note/12' uses the 'note' view with 12 as its argument.
const VIEWS = {
  review: reviewView, cards: cardsView, note: noteView, add: addView,
  discover: discoverView, stats: statsView, settings: settingsView, help: helpView,
  texts: textsView, text: textView, check: checkView,
};

// The keyboard shortcuts of the page on screen (only Review has any). A view sets it with ctx.onKey().
let keyHandler = null;
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePanel();
  if (e.target.closest?.('#panel')) return; // keys pressed inside the side panel are not for the page behind it
  if (!keyHandler || e.metaKey || e.ctrlKey || e.altKey) return; // leave browser shortcuts such as Cmd+R alone
  keyHandler(e);
});

// What the page on screen does when a card is added, edited or deleted in the side panel.
// A view sets it with ctx.onDeckChanged().
let deckChangedHandler = null;
document.addEventListener('deckchanged', () => deckChangedHandler?.());

// ---------- coming back to a page as you left it ----------
// Two things are remembered, both only while the app is open in this browser tab:
//
// 1. How far down you had scrolled, for every step of the browser's history. Going Back or Forward
//    reopens the page at that place, as on an ordinary website. Pages need no code for this.
//    Each step of the history is given a number (kept in history.state, a small note the browser
//    stores with each step), which is how a step is recognised when you return to it.
//
// 2. What a page asks to keep (its search text, its chosen tag …), by page. A view hands over a
//    function, ctx.keep(() => ({ query, tag })), and finds the result in ctx.kept the next time it
//    is opened. Such a page also reopens at its scroll position however you get back to it, also
//    through the top bar: it is "the page where you left it".
//
// Without this the browser would try to restore the scroll position by itself, too early: when
// you go Back, the page's content has not been loaded yet. So that is switched off.
history.scrollRestoration = 'manual';
const thisLoad = Date.now();     // tells this run's history steps from those of before a reload
let steps = 0;                   // how many history steps have been numbered
const scrollOfStep = new Map();  // step number -> how far down it was when left
const keptOfPage = new Map();    // 'cards', 'text/3' -> { state, scroll }
let shown = null;                // the page on screen: { step, page, keep }

/** Notes the scroll position and the kept state of the page that is about to be replaced. */
function noteLeaving() {
  if (!shown) return;
  scrollOfStep.set(shown.step, scrollY);
  if (shown.keep) keptOfPage.set(shown.page, { state: shown.keep(), scroll: scrollY });
}

// Safety net: if any click or key handler fails (network down, server refusal) and nothing caught
// it, say so on screen instead of failing silently. Views still catch the errors they can explain better.
addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  toast(e.reason?.message || 'Something went wrong.');
});

installTooltips();

const beginNavigation = latestOnly();

/**
 * Shows the page for the current address. Runs at start-up and whenever the part after # changes.
 *
 * A view draws into a fresh <main> element that is not on screen yet; when the view has finished
 * loading its data, that element replaces the old page. Two things follow from this:
 *   - the old page stays visible until the new one is ready, so there is no blank flash;
 *   - if you navigate again before a slow page is ready, the slow one is simply never shown and
 *     cannot draw over the newer page or take over its keyboard shortcuts ("latest wins").
 */
async function route(redraw = false) {
  // `redraw`: the same page is drawn again because its data changed (a card edited in the side
  // panel). You have not gone anywhere, so the panel stays open and the page stays where you scrolled.
  const isCurrent = beginNavigation();
  const [pathPart, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name = '', arg] = pathPart.split('/');
  const viewName = name in VIEWS ? name : 'review';

  noteLeaving();
  // Which step of the history is this? One with our number on it has been shown before: you came
  // back to it. Otherwise it is a new step, and gets the next number.
  const numbered = history.state?.load === thisLoad;
  const step = redraw ? shown.step : numbered ? history.state.step : ++steps;
  if (!redraw && !numbered) history.replaceState({ load: thisLoad, step }, '');
  const cameBack = !redraw && numbered;
  const saved = keptOfPage.get(pathPart); // what this page kept last time, if it keeps anything
  shown = { step, page: pathPart, keep: null };
  keyHandler = null;
  deckChangedHandler = null;
  if (!redraw) closePanel();
  hush(); // stop a sentence still being read out on the page being left
  // a card's page belongs to the Cards tab, one text's page to the Texts tab, a list's check to Discover
  const navName = { note: 'cards', text: 'texts', check: 'discover' }[viewName] || viewName;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + navName));

  const page = h('main', { id: 'app' });
  let hint = hasHint(viewName) ? viewName : null;
  let onScreen = false;

  // What a view receives. Everything a view does to the app outside its own page goes through here,
  // so that a view which is no longer current cannot affect the page that replaced it.
  const ctx = {
    page,                                   // draw here
    arg,                                    // '12' for #/note/12
    params: new URLSearchParams(query),     // ?text=… or ?tag=…
    isCurrent,
    onKey: (handler) => { if (isCurrent()) keyHandler = handler; },
    onDeckChanged: (handler) => { if (isCurrent()) deckChangedHandler = handler; },
    kept: saved?.state ?? null,             // what this page asked to keep when it was last left (see ctx.keep), or null
    keep: (getState) => { if (isCurrent()) shown.keep = getState; }, // getState() is called when the page is left
    hint: (hintName) => { hint = hintName; if (onScreen && isCurrent()) showHint(hint); },
    reload: () => route(true),
  };

  try {
    const state = await api('GET', '/state');
    if (!isCurrent()) return;
    Object.assign(session, {
      settings: state.settings, ai: state.ai, aiOff: state.aiOff, aiName: state.aiName, providers: state.providers, sandbox: state.sandbox, about: state.about,
      deckSize: state.notes, starterCount: state.starterCount,
    });
    if (state.sandbox) showSandboxBadge();
    await VIEWS[viewName](ctx);
  } catch (e) {
    console.error(e);
    fill(page, h('p', {}, 'Something went wrong: ' + e.message));
  }
  if (!isCurrent()) return;

  const scrolled = scrollY;
  $('#app').replaceWith(page);
  onScreen = true;
  showHint(hint);
  if (redraw) { scrollTo(0, scrolled); return; }
  page.querySelector('[autofocus]')?.focus(); // a view marks the box to type in; it can only take focus once on screen
  // Back or Forward: where this step was left. A page that keeps its state: where the page was left. Otherwise the top.
  scrollTo(0, cameBack ? scrollOfStep.get(step) ?? 0 : shown.keep && saved ? saved.scroll : 0);
}

function showSandboxBadge() {
  if ($('#sandbox')) return;
  $('.brand').after(h('span', {
    id: 'sandbox', class: 'chip flag', title: 'A test copy: nothing here affects your real deck',
  }, 'sandbox'));
}

addEventListener('hashchange', () => route());
route();
