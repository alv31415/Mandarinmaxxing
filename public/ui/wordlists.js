// The "Word lists" part of the Discover page: ready-made lists (HSK 1, HSK 2, …) to fetch, and the
// progress of the ones you have. What happens behind each button is in lib/wordlists.js.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, problem, withBusy, reviewTag, plural, checkBox, outsideLink } from './common.js';
import { listLink } from './list-link.js';
import { notAllowed } from '../shared/messages.js';

/** What the check is, in the same words wherever the switch appears. */
export const CHECK_EXPLAINED = 'Go through the words you’ve probably met already, based on your cards, and say which ones you know. Those come back once in about three weeks, just to make sure. Everything else becomes new cards.';

// What happened to your card for a changed word, as the record and the preview say it (cardEffect in lib/wordlists.js).
// Each as [for a change that is waiting, for one in the record].
const CARD_EFFECT = {
  updated: ['your card would be updated', 'your card was updated'],
  // the card does not say what your lists give it: you reworded it, or it came from a list you have since removed
  edited: ['your card would be kept: it’s worded differently from the list', 'your card was kept: it was worded differently from the list'],
  own: ['your card would be kept: you made it yourself', 'your card was kept: you made it yourself'],
  kept: ['your card would be kept as it is', 'your card was kept as it was'],
  same: ['your card already says the same', 'your card already said the same'],
  none: ['not a card yet', 'not a card'],
};
const KIND = { added: 'added', removed: 'removed', changed: 'changed' };
const SHOWN_CHANGES = 60; // rows drawn at first; a button shows the rest

/**
 * The changed words of a list as a table: what the list said before and after, and what that does
 * (or did) to your card. Used for a change that is waiting and for the record of past ones.
 *   items   [{ kind, hanzi, before, after, card, cardBefore, cardAfter, noteId, ts?, applied? }]
 *   past    true for the record: adds the date, and says "was" where the preview says "will be"
 */
function changeTable(items, { past = false } = {}) {
  const box = h('div');
  const cardCell = (i) => {
    const link = i.noteId ? h('a', { href: '#/note/' + i.noteId }, 'card') : null;
    if (past && i.card === 'none' && i.cardSince) return h('td', {}, 'not a card then; ', h('a', { href: '#/note/' + i.cardSince }, 'a card now'));
    const effect = past && i.applied === false ? (i.card === 'none' ? 'not a card' : 'your card was left as it was') : CARD_EFFECT[i.card][past ? 1 : 0];
    return h('td', {}, link, link ? ': ' : '', effect,
      i.card === 'updated' ? h('div', { class: 'small' }, h('span', { class: 'muted' }, i.cardBefore), ' → ', i.cardAfter) : null,
      i.card === 'edited' || i.card === 'own' ? h('div', { class: 'muted small' }, past ? 'yours said: ' : 'yours says: ', i.cardBefore) : null);
  };
  const row = (i) => h('tr', { class: past && !i.applied ? 'set-aside' : '' },
    past ? h('td', { class: 'muted small' }, date(i.ts), i.applied ? '' : h('div', {}, 'set aside')) : null,
    h('td', { class: 'zh', lang: 'zh-Hans' }, i.hanzi),
    h('td', {}, KIND[i.kind]),
    h('td', { class: 'small' }, i.before ? h('div', { class: 'muted' }, i.before) : null, i.after ? h('div', {}, i.before ? '→ ' : '', i.after) : null),
    cardCell(i));
  const draw = (all) => fill(box,
    h('table', { class: 'changes' },
      h('tr', {}, past ? h('th', {}, 'When') : null, h('th', {}, 'Word'), h('th', {}, ''), h('th', {}, 'The list said → says'), h('th', {}, 'Your card')),
      (all ? items : items.slice(0, SHOWN_CHANGES)).map(row)),
    !all && items.length > SHOWN_CHANGES
      ? h('button', { class: 'btn quiet small', onclick: () => draw(true) }, `Show all ${items.length}`) : null);
  draw(false);
  return box;
}

const date = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const dateTime = (ms) => new Date(ms).toLocaleString(undefined, { day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit' });
const percent = (part, total) => (total ? (100 * part / total).toFixed(1) + '%' : '0%');

export function wordLists() {
  const box = h('div', { class: 'wordlists' });
  let showAll = false;

  const checkSwitch = (checked, onchange) => h('div', {},
    checkBox(checked, onchange, 'Check what I already know first'),
    h('details', {}, h('summary', { class: 'muted small' }, 'What does the check do?'), h('p', { class: 'muted small' }, CHECK_EXPLAINED)));

  // ---------- a list you have not fetched ----------
  function offer(list) {
    let placement = false;
    const button = h('button', { class: 'btn primary', onclick: fetchIt }, 'Add');
    async function fetchIt() {
      let fetchedList;
      try {
        fetchedList = await withBusy(button, 'Downloading…', () => api('POST', `/lists/${list.id}/fetch`, { placement }));
      } catch (e) { problem(e.message); return; }
      if (!box.isConnected) return; // you went to another page while it downloaded: the list is fetched, and you stay where you are
      // straight to the check, if your cards suggest there is anything to ask about
      if (placement && fetchedList.toCheck) { toast(`${list.title} added: ${plural(fetchedList.toCheck, 'word')} to check`); location.hash = '#/check/' + list.id; return; }
      toast(placement ? `${list.title} added. None of its words look familiar from your cards.` : `${list.title} added`);
      await draw();
    }
    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip' }, `${list.words} words`)),
        h('p', { class: 'muted small' }, list.description, ' By ',
          outsideLink(list.sourceUrl, list.source), `, ${list.licence}.`),
        checkSwitch(false, (e) => { placement = e.target.checked; })),
      h('div', { class: 'row top' }, button));
  }

  // ---------- a list you have ----------
  function mine(list, d) {
    const f = list.fetched;
    const change = async (patch, box = null) => { // box: the tick box it came from, put back if nothing was saved
      try { await api('PUT', '/lists/' + list.id, patch); } catch (e) {
        problem(e.message);
        if (box) box.checked = !box.checked;
        return;
      }
      await draw();
    };
    const more = h('button', { class: 'btn', title: 'Add ten more words today', onclick: async () => {
      try {
        const r = await withBusy(more, 'Adding…', () => api('POST', `/lists/${list.id}/more`));
        toast(r.added ? `${plural(r.added, 'word')} added to today` : 'No words left to add');
      } catch (e) { problem(e.message); }
      await draw();
    } }, 'More now');
    const review = () => reviewTag(f.tagId, f.tag);
    const remove = async () => {
      if (!confirm(`Remove ${list.title}? You’ll keep the cards you have${f.waiting ? `, but won’t get the ${plural(f.waiting, 'remaining word')}` : ''}.`)) return;
      await api('DELETE', '/lists/' + list.id);
      await draw();
    };

    // Cards that gained a meaning when this list was fetched, because the word is also on a list you
    // already had. Shown until "Got it" is pressed.
    const SHOWN = 8;
    // Two things can have happened to a card: it gained this list's meaning beside the one it had (two
    // ready-made lists), or this list's meaning replaced an automatic translation (a list from a link
    // gave the word no meaning, so the card only had the dictionary's guess).
    const gained = f.merged.filter((m) => !m.replaced).length, replaced = f.merged.length - gained;
    const merged = !f.merged.length ? null : h('div', { class: 'merged' },
      h('p', { class: 'small' },
        h('b', {}, !replaced ? `${plural(gained, 'card')} of yours gained a meaning from this list. `
          : !gained ? `This list replaced ${plural(replaced, 'automatic translation')} in your cards. `
            : `${plural(f.merged.length, 'card')} of yours changed with this list. `),
        !replaced ? 'Another of your lists gives these words a different meaning, so the card shows both:'
          : !gained ? 'These cards only had the dictionary’s guess, so they now use this list’s meaning:'
            : `${gained} gained this list’s meaning beside ${gained === 1 ? 'its' : 'their'} own, and ${replaced} had only an automatic translation, which this list replaced:`),
      h('ul', { class: 'small' }, f.merged.slice(0, SHOWN).map((m) => h('li', {},
        h('a', { href: '#/note/' + m.noteId, lang: 'zh-Hans' }, m.hanzi), ': ', h('span', { class: 'muted' }, m.before), ' → ', m.after))),
      f.merged.length > SHOWN ? h('p', { class: 'muted small' }, `…and ${f.merged.length - SHOWN} more.`) : null,
      h('button', { class: 'btn small', onclick: () => change({ seen: true }) }, 'Got it'));

    // The list's source has changed since you fetched it. Nothing has been taken in: this box says
    // what would change, word by word and card by card, and waits for you to decide.
    const details = h('div');
    const seeUpdate = async (button) => {
      const { update } = await withBusy(button, 'Loading…', () => api('GET', `/lists/${list.id}/update`));
      if (!update) { await draw(); return; } // taken in or set aside meanwhile (another tab)
      const touched = update.items.filter((i) => i.card === 'updated').length, cards = update.items.filter((i) => i.noteId).length;
      fill(details,
        h('p', { class: 'small' }, `${cards || 'None'} of these words ${cards === 1 ? 'is' : 'are'} in your cards, and `,
          h('b', {}, `${plural(touched, 'card')} would be updated`),
          '. Cards you made or edited won’t change, and neither will your progress.'),
        changeTable(update.items));
    };
    const decide = async (button, ignore) => {
      if (ignore && !confirm(`Ignore this update to ${list.title}? You won’t be asked again until its next update.`)) return;
      try {
        const r = await withBusy(button, ignore ? 'Ignoring…' : 'Updating…', () => api('POST', `/lists/${list.id}/update`, { ignore }));
        toast(ignore ? 'Update ignored' : `${list.title} updated: ${plural(r.applied, 'word')} changed`);
      } catch (e) { problem(e.message); }
      await draw();
    };
    const u = f.update;
    const updateBox = !u ? null : h('div', { class: 'merged' },
      h('p', { class: 'small' }, h('b', {}, `${list.link ? 'This list has been updated' : `${list.source} has updated this list`}: `),
        [u.changed && `${plural(u.changed, 'word')} changed`, u.added && `${u.added} added`, u.removed && `${u.removed} removed`].filter(Boolean).join(', '),
        '. Your copy hasn’t changed yet.'),
      h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: (e) => seeUpdate(e.target) }, 'See what would change'),
        h('button', { class: 'btn small primary', onclick: (e) => decide(e.target, false) }, 'Update the list'),
        h('button', { class: 'btn small quiet', onclick: (e) => decide(e.target, true) }, 'Ignore')),
      details);

    // The record of every change taken in or set aside, opened on request.
    const record = h('div');
    const history = !f.changesRecorded ? null : h('details', { ontoggle: async (e) => {
      if (!e.target.open || record.hasChildNodes()) return;
      fill(record, changeTable((await api('GET', `/lists/${list.id}/changes`)).changes, { past: true }));
    } }, h('summary', { class: 'muted small' }, `Past updates (${plural(f.changesRecorded, 'word')})`), record);
    // A linked list whose site you have not allowed (it came with a backup, or you chose "Remove") is not asked about
    // at all. "Allow" is your yes to that site; the check then runs at once.
    const allow = async (site, button) => {
      try {
        await withBusy(button, 'Checking…', async () => { await api('POST', '/lists/sites/allow', { site }); await api('POST', '/lists/check'); });
        draw();
      } catch (e) { problem(e.message); }
    };
    const checkedText = list.siteAgreed === false ? h('p', { class: 'muted small' }, notAllowed(list.source), ' ',
      h('button', { class: 'btn quiet small', type: 'button', onclick: (e) => allow(list.source, e.target) }, 'Allow'))
      // (askSite: the link now redirects to a site you haven't allowed; the button allows that one)
      : f.checkProblem ? h('p', { class: 'problem small' }, f.checkProblem,
        list.askSite ? [' ', h('button', { class: 'btn quiet small', type: 'button', onclick: (e) => allow(list.askSite, e.target) }, `Allow ${list.askSite}`)] : null)
      : h('p', { class: 'muted small' }, f.checkedAt ? `Last checked for updates on ${dateTime(f.checkedAt)}.` : 'Not checked for updates yet.');

    const wordsADay = d.pace / d.cardsPerWord;
    // With the check on, the words it asks about are held back; only the others arrive by themselves.
    const held = f.placement ? f.toCheck : 0, arriving = f.waiting - held;
    const paceText = f.paused ? 'Paused: no new words arrive.'
      : !arriving && held ? 'You’ll get the remaining words as you check them.'
      : !f.waiting && !f.finish ? 'You’ve started every word on this list.'
      : !d.pace ? 'You won’t get new words because your daily limit is 0. You can change it in Settings.'
      : `At ${plural(d.pace, 'new card')} a day${d.shared ? ' (one limit for everything)' : ''}, about ${
        wordsADay >= 1 ? plural(Math.round(wordsADay), 'word') + ' a day' : 'one word every ' + Math.round(1 / wordsADay) + ' days'}`
        + (f.finish ? `: done around ${date(f.finish)}` : '') + (held ? ` (not counting the ${plural(held, 'word')} in your check).` : '.');

    // What the check will ask, said before you start it.
    const checkText = !f.placement || !f.waiting ? null : h('p', { class: 'small' },
      f.toCheck
        ? [h('b', {}, `${plural(f.toCheck, 'word')} to check`), ' that you may already know. ']
        : [h('b', {}, 'Nothing left to check. ')],
      f.assumedNew ? (f.assumedNew === 1 ? 'You’ll get the other word as a new card.' : `You’ll get the other ${f.assumedNew} words a few at a time.`) : null);

    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip tag', title: 'Every card of this list carries this tag' }, 'tag: ' + f.tag)),
        // a list from a link of your own says where it comes from: the address is your choice, and the app has not checked it
        list.link ? h('p', { class: 'muted small address' }, 'From ', outsideLink(list.sourceUrl, list.sourceUrl), '.') : null,
        h('div', { class: 'listbar', role: 'img', 'aria-label': `${f.solid} solid, ${f.cards - f.solid} more in your deck, ${f.waiting} waiting, of ${f.total}` },
          h('span', { class: 'solid', style: `width: ${percent(f.solid, f.total)}` }),
          h('span', { class: 'learning', style: `width: ${percent(f.cards - f.solid, f.total)}` })),
        h('p', { class: 'small' },
          h('b', {}, f.solid), ' solid · ', h('b', {}, f.cards - f.solid), ' more in your deck · ', h('b', {}, f.waiting), ` waiting, of ${f.total} words`,
          h('span', { class: 'muted', title: 'Solid words are ones you should remember for at least three weeks' }, ' ⓘ')),
        h('p', { class: 'muted small' }, `${plural(f.started7, 'word')} started in the last 7 days. `, paceText),
        updateBox,
        merged,
        checkText,
        f.waiting ? checkSwitch(f.placement, (e) => change({ placement: e.target.checked }, e.target)) : null,
        f.waiting ? checkBox(f.paused, (e) => change({ paused: e.target.checked }, e.target),
          h('span', { title: 'You won’t get new words from this list, but you’ll keep reviewing the ones you have.' }, 'Pause this list')) : null,
        checkedText,
        history),
      h('div', { class: 'row top end' },
        f.placement && f.toCheck ? h('a', { class: 'btn primary', href: '#/check/' + list.id }, `Start the check (${f.toCheck})`) : null,
        f.placement && f.assumedNew ? h('a', { class: 'btn' + (f.toCheck ? ' quiet' : ''), href: `#/check/${list.id}?rest=1`,
          title: 'Optional: also go through the words taken to be new, and set aside the ones you know' }, `Check the rest too (${f.assumedNew})`) : null,
        arriving ? more : null,
        f.tagId ? h('button', { class: 'btn', title: 'Review only the cards of this list', onclick: review }, 'Review') : null,
        h('button', { class: 'btn quiet', onclick: remove }, 'Remove')));
  }

  // "Check now": asks every list's source at once, instead of waiting for the background check.
  let checkedNow = '';
  const checkNow = async (button) => {
    let d;
    try { d = await withBusy(button, 'Checking…', () => api('POST', '/lists/check')); } catch (e) { problem(e.message); return; }
    const changed = d.lists.filter((l) => l.fetched?.update).length;
    checkedNow = changed || d.lists.some((l) => l.fetched?.checkProblem) ? '' : 'No updates found.'; // a list that could not be checked says so itself
    await draw(d);
  };

  // "A list from a link": made once, so that what you typed stays while the lists are redrawn.
  const link = listLink({ checkSwitch, added: async ({ name, placement, list }) => {
    if (!box.isConnected) return;
    if (placement && list.toCheck) { toast(`${name} added: ${plural(list.toCheck, 'word')} to check`); location.hash = '#/check/' + list.id; return; }
    toast(placement ? `${name} added. None of its words look familiar from your cards.` : `${name} added`);
    await draw();
  }, changed: () => draw() });

  async function draw(given = null) {
    const d = given ?? await api('GET', '/lists');
    const have = d.lists.filter((l) => l.fetched), rest = d.lists.filter((l) => !l.fetched);
    document.dispatchEvent(new CustomEvent('listnews', { detail: have.filter((l) => l.fetched.update).length })); // for the dot on "Discover" (app.js)
    const shown = showAll ? rest : rest.slice(0, 2);
    fill(box,
      h('p', { class: 'muted small' },
        'Add a list and you’ll get a few of its words each day. The HSK lists have the words of each level, or you can add your own from a link. '
        + 'The HSK words and meanings are by ', outsideLink('https://pandarin.me', 'Pandarin'), ' (CC BY 4.0) and haven’t been checked for this app, so if you spot a mistake, edit the card.'),
      d.problem ? h('p', { class: 'problem small' }, d.problem) : null,
      have.length ? h('div', { class: 'row' },
        h('button', { class: 'btn small', title: 'This also happens when you open the app', onclick: (e) => checkNow(e.target) }, 'Check for updates now'), h('span', { class: 'muted small' }, checkedNow)) : null,
      have.map((l) => mine(l, d)),
      shown.map(offer),
      rest.length > shown.length ? h('button', { class: 'btn quiet', onclick: () => { showAll = true; draw(); } }, `Show ${plural(rest.length - shown.length, 'more list')}`) : null,
      link.el);
    link.sites(d.sites);
  }

  return { el: box, draw };
}
