// The "Word lists" part of the Discover page: ready-made lists (HSK 1, HSK 2, …) to fetch, and the
// progress of the ones you have. What happens behind each button is in lib/wordlists.js.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, withBusy, reviewTag, plural, checkBox, outsideLink } from './common.js';
import { listLink } from './list-link.js';

/** What the check is, in the same words wherever the switch appears. */
export const CHECK_EXPLAINED = 'The check only asks about words you have probably met: words that appear inside one of your cards, '
  + 'and words made only of characters your cards contain. For each you guess the meaning, see the answer, and say whether you knew it. '
  + 'Words you knew are set aside and come back once in about three weeks, to confirm. Words you did not know become new cards, '
  + 'and having guessed first helps them stick. Every other word has a character you have never had, so it is taken to be new and '
  + 'arrives at your daily pace without asking (you can check those too, if you like). '
  + 'With this off, every word simply arrives as a new card at your daily pace, and you press Easy on the ones you know.';

// What happened to your card for a changed word, as the record and the preview say it (cardEffect in lib/wordlists.js).
// Each as [for a change that is waiting, for one in the record].
const CARD_EFFECT = {
  updated: ['your card would be updated', 'your card was updated'],
  // the card does not say what your lists give it: you reworded it, or it came from a list you have since removed
  edited: ['your card would be kept: it is worded differently from the list', 'your card was kept: it was worded differently from the list'],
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
    const button = h('button', { class: 'btn primary', onclick: fetchIt }, 'Fetch');
    async function fetchIt() {
      let fetchedList;
      try {
        fetchedList = await withBusy(button, 'Downloading…', () => api('POST', `/lists/${list.id}/fetch`, { placement }));
      } catch (e) { toast(e.message); return; }
      if (!box.isConnected) return; // you went to another page while it downloaded: the list is fetched, and you stay where you are
      // straight to the check, if your cards suggest there is anything to ask about
      if (placement && fetchedList.toCheck) { toast(`${list.title} fetched: ${plural(fetchedList.toCheck, 'word')} to check`); location.hash = '#/check/' + list.id; return; }
      toast(placement ? `${list.title} fetched. None of its words look familiar from your cards, so there is nothing to check.` : `${list.title} fetched`);
      await draw();
    }
    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip' }, `${list.words} words`)),
        h('p', { class: 'muted small' }, list.description, ' The words and their meanings are by ',
          outsideLink(list.sourceUrl, list.source), ` (${list.licence}); they are downloaded when you press Fetch.`),
        checkSwitch(false, (e) => { placement = e.target.checked; })),
      h('div', { class: 'row top' }, button));
  }

  // ---------- a list you have ----------
  function mine(list, d) {
    const f = list.fetched;
    const change = async (patch) => {
      try { await api('PUT', '/lists/' + list.id, patch); } catch (e) { toast(e.message); }
      await draw();
    };
    const more = h('button', { class: 'btn', title: 'Turn the next ten words into cards now, on top of today’s pace', onclick: async () => {
      try {
        const r = await withBusy(more, 'Adding…', () => api('POST', `/lists/${list.id}/more`));
        toast(r.added ? `${plural(r.added, 'word')} added to today` : 'No words left to add');
      } catch (e) { toast(e.message); }
      await draw();
    } }, 'More now');
    const review = () => reviewTag(f.tagId, f.tag);
    const remove = async () => {
      if (!confirm(`Remove ${list.title}? Waiting words dropped: ${f.waiting}. Cards kept, with their tag: ${f.cards}.`)) return;
      await api('DELETE', '/lists/' + list.id);
      await draw();
    };

    // Cards that gained a meaning when this list was fetched, because the word is also on a list you
    // already had. Shown until "Got it" is pressed.
    const SHOWN = 8;
    // Two things can have happened to a card: it gained this list's meaning beside the one it had (two
    // ready-made lists), or it now says what this list says (it came from a list from a link, and a
    // ready-made list is the checked source).
    const gained = f.merged.filter((m) => !m.replaced).length, replaced = f.merged.length - gained;
    const merged = !f.merged.length ? null : h('div', { class: 'merged' },
      h('p', { class: 'small' },
        h('b', {}, !replaced ? `${plural(gained, 'card')} you already had gained a meaning from this list. `
          : !gained ? `${plural(replaced, 'card')} you already had now ${replaced === 1 ? 'says' : 'say'} what this list says. `
            : `${plural(f.merged.length, 'card')} you already had changed with this list. `),
        !replaced ? 'These words are on another of your lists with a different meaning, so the card now shows both:'
          : !gained ? 'These cards came from a list from a link, which nobody has checked; this list is the checked source, so its wording is used:'
            : `${gained} gained this list’s meaning beside the one ${gained === 1 ? 'it' : 'they'} had; ${replaced} came from a list from a link and now ${replaced === 1 ? 'says' : 'say'} what this list says:`),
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
        h('p', { class: 'small' }, `${plural(cards, 'word')} of these ${cards === 1 ? 'is a card' : 'are cards'} of yours; `,
          h('b', {}, `${plural(touched, 'card')} would be updated`),
          '. A card you made or reworded yourself is never overwritten, no card is deleted, and no schedule changes.'),
        changeTable(update.items));
    };
    const decide = async (button, ignore) => {
      if (ignore && !confirm(`Set this change to ${list.title} aside? Your copy of the list and your cards stay as they are. It is noted in the record, and offered again if the list changes once more.`)) return;
      try {
        const r = await withBusy(button, ignore ? 'Setting aside…' : 'Updating…', () => api('POST', `/lists/${list.id}/update`, { ignore }));
        toast(ignore ? 'Set aside, and noted in the record' : `${list.title} updated: ${plural(r.applied, 'word')} changed, all noted in the record`);
      } catch (e) { toast(e.message); }
      await draw();
    };
    const u = f.update;
    const updateBox = !u ? null : h('div', { class: 'merged' },
      h('p', { class: 'small' }, h('b', {}, `${list.source} has changed this list. `),
        [u.changed && `${plural(u.changed, 'word')} changed`, u.added && `${u.added} added`, u.removed && `${u.removed} removed`].filter(Boolean).join(', '),
        `, found on ${date(u.foundAt)}. Nothing has been changed here yet.`),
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
    } }, h('summary', { class: 'muted small' }, `Record of changes to this list (${plural(f.changesRecorded, 'word')})`), record);
    const checkedText = f.checkProblem ? h('p', { class: 'problem small' }, f.checkProblem)
      : h('p', { class: 'muted small' }, f.checkedAt ? `Last checked for changes at its source on ${dateTime(f.checkedAt)}.` : 'Not yet checked for changes at its source.');

    const wordsADay = d.pace / d.cardsPerWord;
    // With the check on, the words it asks about are held back; only the others arrive by themselves.
    const held = f.placement ? f.toCheck : 0, arriving = f.waiting - held;
    const paceText = f.paused ? 'Paused: no new words arrive.'
      : !arriving && held ? 'The words still waiting are all in your check: they become cards as you check them.'
      : !f.waiting && !f.finish ? 'Every word of this list is a card you have met.'
      : !d.pace ? 'The daily pace is 0, so no new words arrive (change it in Settings).'
      : `At ${plural(d.pace, 'new card')} a day${d.shared ? ' (one limit for everything)' : ''}, about ${
        wordsADay >= 1 ? plural(Math.round(wordsADay), 'word') + ' a day' : 'one word every ' + Math.round(1 / wordsADay) + ' days'}`
        + (f.finish ? `: done around ${date(f.finish)}` : '') + (held ? ` (not counting the ${plural(held, 'word')} in your check).` : '.');

    // What the check will ask, said before you start it.
    const checkText = !f.placement || !f.waiting ? null : h('p', { class: 'small' },
      f.toCheck
        ? [h('b', {}, `${plural(f.toCheck, 'word')} to check`), ` of the ${f.waiting} waiting: you have probably met ${f.toCheck === 1 ? 'it' : 'them'}, going by your cards. `]
        : [h('b', {}, 'Nothing left to check: '), 'none of the waiting words look familiar from your cards. '],
      f.assumedNew ? `The other ${f.assumedNew === 1 ? 'word is' : f.assumedNew + ' words are'} taken to be new and ${f.assumedNew === 1 ? 'arrives' : 'arrive'} at the daily pace.` : null);

    return h('div', { class: 'wordlist' },
      h('div', {},
        h('div', { class: 'row' }, h('b', {}, list.title), h('span', { class: 'chip tag', title: 'Every card of this list carries this tag' }, 'tag: ' + f.tag)),
        // a list from a link of your own says where it comes from: the address is your choice, and the app has not checked it
        list.link ? h('p', { class: 'muted small address' }, 'From a link of yours: ', outsideLink(list.sourceUrl, list.sourceUrl), '. Used as its author wrote it.') : null,
        h('div', { class: 'listbar', role: 'img', 'aria-label': `${f.solid} solid, ${f.cards - f.solid} more in your deck, ${f.waiting} waiting, of ${f.total}` },
          h('span', { class: 'solid', style: `width: ${percent(f.solid, f.total)}` }),
          h('span', { class: 'learning', style: `width: ${percent(f.cards - f.solid, f.total)}` })),
        h('p', { class: 'small' },
          h('b', {}, f.solid), ' solid · ', h('b', {}, f.cards - f.solid), ' more in your deck · ', h('b', {}, f.waiting), ` waiting, of ${f.total} words`,
          h('span', { class: 'muted', title: 'Solid: every card of the word has been answered and should last three weeks or more' }, ' ⓘ')),
        h('p', { class: 'muted small' }, `${plural(f.started7, 'word')} started in the last 7 days. `, paceText),
        updateBox,
        merged,
        checkText,
        f.waiting ? checkSwitch(f.placement, (e) => change({ placement: e.target.checked })) : null,
        f.waiting ? checkBox(f.paused, (e) => change({ paused: e.target.checked }),
          h('span', { title: 'No new words arrive from this list. The cards you already have carry on as usual.' }, 'Pause this list')) : null,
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
    try { d = await withBusy(button, 'Checking…', () => api('POST', '/lists/check')); } catch (e) { toast(e.message); return; }
    const changed = d.lists.filter((l) => l.fetched?.update).length;
    checkedNow = changed || d.lists.some((l) => l.fetched?.checkProblem) ? '' : 'No changes found.'; // a list that could not be checked says so itself
    await draw(d);
  };

  // "A list from a link": made once, so that what you typed stays while the lists are redrawn.
  const link = listLink({ checkSwitch, added: async ({ name, placement, list }) => {
    if (!box.isConnected) return;
    if (placement && list.toCheck) { toast(`${name} added: ${plural(list.toCheck, 'word')} to check`); location.hash = '#/check/' + list.id; return; }
    toast(placement ? `${name} added. None of its words look familiar from your cards, so there is nothing to check.` : `${name} added`);
    await draw();
  } });

  async function draw(given = null) {
    const d = given ?? await api('GET', '/lists');
    const have = d.lists.filter((l) => l.fetched), rest = d.lists.filter((l) => !l.fetched);
    const shown = showAll ? rest : rest.slice(0, 2);
    fill(box,
      h('p', { class: 'muted small' },
        'Ready-made lists of useful words, and below them any list of your own from a link. Fetching one downloads its words; they then become cards a few each day, most common first, '
        + 'with a daily limit of their own so they do not crowd out your cards. Words you already have as cards just get the list’s tag. '
        + 'Words and meanings: ', outsideLink('https://pandarin.me', 'Pandarin'), ', CC BY 4.0, used as published: this app has not checked them word by word, so edit a card whose meaning looks wrong (your wording is then kept). '
        + 'Where two ready-made lists give a word different meanings, the card shows both; a list from a link never rewords a card you already have.'),
      d.problem ? h('p', { class: 'problem small' }, d.problem) : null,
      have.length ? h('p', { class: 'muted small' },
        'When the app is opened it asks each list’s source whether the list has changed. A change is shown here first, with the cards it would touch, and nothing is taken in until you say so.') : null,
      have.length ? h('div', { class: 'row' },
        h('button', { class: 'btn small', onclick: (e) => checkNow(e.target) }, 'Check for changes now'), h('span', { class: 'muted small' }, checkedNow)) : null,
      have.map((l) => mine(l, d)),
      shown.map(offer),
      rest.length > shown.length ? h('button', { class: 'btn quiet', onclick: () => { showAll = true; draw(); } }, `Show ${plural(rest.length - shown.length, 'more list')}`) : null,
      link.el);
    link.sites(d.sites);
  }

  return { el: box, draw };
}
