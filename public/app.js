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
  scrollTo(0, 0);
}

function showSandboxBadge() {
  if ($('#sandbox')) return;
  $('.brand').after(h('span', {
    id: 'sandbox', class: 'chip flag', title: 'A test copy: nothing here affects your real deck',
  }, 'sandbox'));
}

addEventListener('hashchange', () => route());
route();
