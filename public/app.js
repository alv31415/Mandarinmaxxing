// Where the page starts. This file is the "router": it reads the address (#/review, #/cards,
// #/note/12, …), picks the matching view from public/views/, and shows what that view draws.
//
// How the pieces fit:
//   views/*.js   one file per page; each exports a function that draws that page
//   ui/*.js      building blocks the views share (h() to make elements, api() to call the server, …)
//   shared/*.js  logic with no page in it, also imported by the server and the tests
import { $, h, fill } from './ui/dom.js';
import { api, whenTheAppAnswers } from './ui/api.js';
import { session, toast, problem, unsay, installTooltips } from './ui/common.js';
import { hasHint, showHint } from './ui/hints.js';
import { closePanel } from './ui/panel.js';
import { hush } from './ui/speak.js';
import { latestOnly } from './shared/latest-only.js';
import { composing } from './shared/keys.js';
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
import { tonesView } from './views/tones.js';
import { SOMETHING_WRONG, APP_STOPPED } from './shared/messages.js';

// address -> view. '#/note/12' uses the 'note' view with 12 as its argument.
const VIEWS = {
  review: reviewView, cards: cardsView, note: noteView, add: addView,
  discover: discoverView, stats: statsView, settings: settingsView, help: helpView,
  texts: textsView, text: textView, check: checkView, tones: tonesView,
};

// The keyboard shortcuts of the page on screen (only Review has any). A view sets it with ctx.onKey().
let keyHandler = null;
// Did you last move around with the Tab key (true) or the mouse (false)? A button you tabbed to is
// one you mean to press with Enter or space, so those two keys are then left to the button. A button
// you clicked with the mouse keeps the focus too, but there space still means "flip the card".
let tabbed = false;
// The `true` at the end: told on the way down to the element, before the element itself. A text box keeps its
// key presses to itself (stopPropagation), so afterwards would be too late to see you leave it with Tab.
document.addEventListener('mousedown', () => { tabbed = false; }, true);
document.addEventListener('keydown', (e) => { if (e.key === 'Tab') tabbed = true; }, true);
document.addEventListener('keydown', (e) => {
  if (composing(e)) return; // a key that belongs to the Chinese keyboard: Escape there cancels the candidates, not the panel
  if (e.key === 'Escape') closePanel();
  if (e.target.closest?.('#panel')) return; // keys pressed inside the side panel are not for the page behind it
  if (!keyHandler || e.metaKey || e.ctrlKey || e.altKey) return; // leave browser shortcuts such as Cmd+R alone
  if (tabbed && (e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, [role="button"], a[href], summary')) return;
  keyHandler(e);
});

// What the page on screen does when a card is added, edited or deleted in the side panel.
// A view sets it with ctx.onDeckChanged().
let deckChangedHandler = null;
document.addEventListener('deckchanged', () => deckChangedHandler?.());

// What the page on screen does when its own link in the top bar is clicked. The address does not change then,
// so by itself nothing would happen. A page that can be out of date says what to do with ctx.onSamePage():
// Review looks whether a card has come due. (Not every page is drawn again: what you had typed on Add would be lost.)
let samePageHandler = null;
$('header').addEventListener('click', (e) => {
  const link = e.target.closest('a[href]');
  if (link && link.getAttribute('href') === (location.hash || '#/review')) samePageHandler?.();
});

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
let shown = null;                // the page being shown: { step, page, keep, onScreen }

/** Notes the scroll position and the kept state of the page that is about to be replaced. */
function noteLeaving() {
  // onScreen is false while a page is still loading. Clicking a second link during that time leaves
  // a page that never appeared: the scroll position on screen belongs to the page before it.
  if (!shown?.onScreen) return;
  scrollOfStep.set(shown.step, scrollY);
  if (shown.keep) keptOfPage.set(shown.page, { state: shown.keep(), scroll: scrollY });
}

// Safety net: if any click or key handler fails (network down, server refusal) and nothing caught
// it, say so on screen instead of failing silently. Views still catch the errors they can explain better.
// "… isn't running" is true only until the app is opened again: the first answer from it takes the message away.
whenTheAppAnswers(() => unsay(APP_STOPPED));

addEventListener('unhandledrejection', (e) => {
  console.error(e.reason);
  problem(e.reason?.message || SOMETHING_WRONG);
});

installTooltips();

// A file dropped anywhere else than on a place made for it: a browser would open it in place of the app. A place
// that takes files calls preventDefault() itself (ui/card-file.js), and is asked first, being further in.
document.addEventListener('dragover', (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return; // dragging text into a box is left alone
  e.preventDefault();
  e.dataTransfer.dropEffect = 'none'; // the cursor says it cannot go here, and letting go does nothing
});
document.addEventListener('drop', (e) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault(); });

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
/** A dot on "Discover" while the source of one of your word lists has a change waiting to be looked at. */
let askedListNews = false;
function listNews(count) {
  const discover = document.querySelector('#nav a[href="#/discover"]');
  discover.classList.toggle('news', count > 0);
  discover.title = count > 0 ? 'A word list has an update' : '';
}
// The Discover page has just drawn your lists, so it knows how many have a change waiting (ui/wordlists.js).
document.addEventListener('listnews', (e) => listNews(e.detail));

async function route(redraw = false) {
  // `redraw`: the same page is drawn again because its data changed (a card edited in the side
  // panel). You have not gone anywhere, so the panel stays open and the page stays where you scrolled.
  const isCurrent = beginNavigation();
  const [pathPart, query = ''] = location.hash.replace(/^#\/?/, '').split('?');
  const [name = '', arg] = pathPart.split('/');
  const viewName = Object.hasOwn(VIEWS, name) ? name : 'review'; // hasOwn: `in` would also accept #/constructor, which every object has

  noteLeaving();
  // Which step of the history is this? One with our number on it has been shown before: you came
  // back to it. Otherwise it is a new step, and gets the next number.
  const numbered = history.state?.load === thisLoad;
  const step = redraw ? shown.step : numbered ? history.state.step : ++steps;
  if (!redraw && !numbered) history.replaceState({ load: thisLoad, step }, '');
  const cameBack = !redraw && numbered;
  const saved = keptOfPage.get(pathPart); // what this page kept last time, if it keeps anything
  // A redraw is the same page, still on screen: until its new drawing is ready, what it keeps is the old drawing's.
  shown = redraw ? { ...shown } : { step, page: pathPart, keep: null, onScreen: false };
  keyHandler = null;
  deckChangedHandler = null;
  samePageHandler = null;
  if (!redraw) {
    closePanel();
    hush(); // stop a sentence still being read out on the page being left (a redraw leaves nothing: "Play it all" goes on)
  }
  // a card's page belongs to the Cards tab, one text's page to the Texts tab, a list's check to Discover
  const navName = { note: 'cards', text: 'texts', check: 'discover' }[viewName] || viewName;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.getAttribute('href') === '#/' + navName));

  const page = h('main', { id: 'app' });
  let hint = hasHint(viewName) ? viewName : null;
  let title = null; // what a page without a heading asks its tab to be called (ctx.title)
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
    onSamePage: (handler) => { if (isCurrent()) samePageHandler = handler; },
    kept: saved?.state ?? null,             // what this page asked to keep when it was last left (see ctx.keep), or null
    keep: (getState) => { if (isCurrent()) shown.keep = getState; }, // getState() is called when the page is left
    title: (text) => { title = text; },
    hint: (hintName) => { hint = hintName; if (onScreen && isCurrent()) showHint(hint); },
    // Draws the page again. Often asked for after waiting for the server, and you may have gone to another page
    // meanwhile: that one must not be drawn again, because what you had typed in it would be lost. (The step is
    // compared, and not isCurrent(): while a page is being redrawn, a second change still has to redraw it.)
    reload: () => (shown.step === step ? route(true) : undefined),
  };

  try {
    const state = await api('GET', '/state');
    if (!isCurrent()) return;
    Object.assign(session, {
      settings: state.settings, ai: state.ai, aiOff: state.aiOff, aiName: state.aiName, providers: state.providers, sandbox: state.sandbox, about: state.about,
      deckSize: state.notes, starterCount: state.starterCount,
    });
    listNews(state.listUpdates);
    // Asking for the state has just started a check of the word lists' sources (server.js, checkListsQuietly),
    // and its answer came back before the check did. So once, when the app is opened, ask again and wait for it.
    if (!askedListNews) {
      askedListNews = true;
      api('GET', '/lists/waiting').then((r) => listNews(r.listUpdates), () => {}); // not waited for; no answer, no dot
    }
    if (state.sandbox) showSandboxBadge();
    await VIEWS[viewName](ctx);
  } catch (e) {
    console.error(e);
    fill(page, h('p', {}, e.status || e.stopped ? e.message : SOMETHING_WRONG)); // the server's explanation, or that the app is not running
  }
  if (!isCurrent()) return;

  const scrolled = scrollY;
  $('#app').replaceWith(page);
  onScreen = true;
  shown.onScreen = true;
  showHint(hint);
  // The browser tab is named after the page, so that several tabs, the history and a screen reader can tell
  // pages apart: by what the page asked for (a card's page: its word), by its heading, or by its tab in the top bar
  // when it has neither (Review).
  const heading = title || page.querySelector('h1')?.textContent || $(`#nav a[href="#/${navName}"]`).textContent;
  document.title = `${heading} · Mandarinmaxxing`;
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
// The deck was replaced by a backup in another tab (ui/backup.js): what this one shows is about cards that are gone.
addEventListener('storage', (e) => { if (e.key === 'deckReplaced') location.reload(); });
route();
try { // a message left by the page before it reloaded itself
  const message = sessionStorage.getItem('message');
  sessionStorage.removeItem('message');
  if (message) toast(message);
} catch { /* storage unavailable: nothing was left */ }
