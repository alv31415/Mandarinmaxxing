// "Backup", on the Settings page: download a copy of the deck, upload one, and go back to a deck that was replaced.
// The server does the work (lib/backup.js). This file shows what would happen and asks before it does.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { plural, problem, withBusy } from './common.js';
import { MAX_BACKUP } from '../shared/limits.js';
import { latestOnly } from '../shared/latest-only.js';

const dateOf = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const timeOf = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
/** "240 cards, 1032 reviews, the last on 28 December 2026" */
const describe = (d) => `${plural(d.cards, 'card')}, ${plural(d.reviews, 'review')}`
  + (d.lastReview ? `, the last on ${dateOf(d.lastReview)}` : d.lastAdded ? `, last card added on ${dateOf(d.lastAdded)}` : '');

/** The deck is another one now, so everything on the page is about cards that are gone: start afresh, here and in other tabs (app.js). */
function startAfresh(message) {
  try {
    sessionStorage.setItem('message', message); // shown once the page is back
    localStorage.setItem('deckReplaced', String(Date.now()));
  } catch { /* storage unavailable: no message, but the page still starts afresh */ }
  location.hash = '#/cards';
  location.reload();
}

export function backupBox() {
  const result = h('div', { 'aria-live': 'polite' }), earlier = h('div');
  const problem = (message) => fill(result, h('p', { class: 'problem' }, message));
  const input = h('input', { type: 'file', accept: '.db', hidden: true, onchange: () => { take(input.files[0]); input.value = ''; } }); // emptied, so that the same file can be chosen again
  const choose = h('button', { class: 'btn', type: 'button', onclick: () => input.click() }, 'Upload a backup');
  const beginReading = latestOnly(); // when a second file is chosen while the first is still being read, the second wins

  async function take(file) {
    if (!file) return;
    const stillLatest = beginReading();
    if (file.size > MAX_BACKUP) { problem(`${file.name} is too large to be a backup.`); return; }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    try {
      const seen = await api('POST', '/backup/preview', file);
      if (stillLatest()) show(file, seen);
    } catch (e) { if (stillLatest()) problem(e.message); }
  }

  function show(file, { backup, now }) {
    const empty = !now.cards && !now.reviews;
    const cancel = h('button', { class: 'btn', type: 'button', onclick: () => fill(result) }, 'Cancel');
    const upload = async (button) => {
      // From here on the deck may already have been replaced, so there is nothing left to cancel, and no
      // moment to choose another file. (The deck you had can be brought back below.)
      cancel.remove();
      choose.disabled = true;
      try {
        const done = await withBusy(button, 'Uploading…', () => api('POST', '/backup', file));
        startAfresh(`Backup uploaded: ${plural(done.now.cards, 'card')}`);
      } catch (e) { choose.disabled = false; problem(e.message); }
    };
    fill(result, h('div', { class: 'merged' },
      h('table', {},
        h('tr', {}, h('td', { class: 'muted' }, 'The backup'), h('td', {}, describe(backup))),
        h('tr', {}, h('td', { class: 'muted' }, 'Your deck now'), h('td', {}, empty ? 'empty' : describe(now)))),
      empty ? null : h('p', { class: 'small mt12' }, h('b', {}, 'This will replace your current deck. '),
        'Anything you’ve added or reviewed since the backup won’t be in it. A copy of your current deck will be kept here in case you want it back.'),
      h('div', { class: 'row mt12' },
        h('button', { class: 'btn primary', type: 'button', onclick: (e) => upload(e.target) }, empty ? 'Use this backup' : 'Replace my deck with this backup'),
        cancel)));
  }

  async function drawEarlier() {
    const { decks } = await api('GET', '/backup/earlier');
    if (!decks.length) return;
    const goBack = async (deck, button) => {
      if (!confirm(`Go back to the deck with ${describe(deck)}? Your current deck will be saved here too, so you can switch back.`)) return;
      try {
        await withBusy(button, 'Going back…', () => api('POST', `/backup/earlier/${deck.at}`));
        startAfresh(`Your earlier deck is back: ${plural(deck.cards, 'card')}`);
      } catch (e) { problem(e.message); }
    };
    fill(earlier,
      h('label', {}, 'Previous decks (last five)'),
      h('table', {}, decks.map((deck) => h('tr', {},
        h('td', { class: 'small' }, `Replaced ${timeOf(deck.at)}: ${describe(deck)}`),
        h('td', {}, h('button', { class: 'btn small', type: 'button', onclick: (e) => goBack(deck, e.target) }, 'Go back to it'))))));
  }
  drawEarlier().catch(console.error); // the rest of the page does not wait for it

  return h('div', {},
    h('p', { class: 'muted small' }, 'A backup is a single file with your cards, progress, texts, word lists and settings. It doesn’t include your AI keys or colours. Keep a copy somewhere other than this computer.'),
    h('div', { class: 'row' },
      // an ordinary link: the browser saves what the server sends instead of showing it
      h('a', { class: 'btn', href: '/api/backup', download: '' }, 'Download a backup'),
      choose, input),
    result, earlier);
}
