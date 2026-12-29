// The "Word lists" part of the Discover page: ready-made lists (HSK 1, HSK 2, …) to fetch, and the
// progress of the ones you have. What happens behind each button is in lib/wordlists.js.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, withBusy, remember, plural } from './common.js';

/** What the check is, in the same words wherever the switch appears. */
export const CHECK_EXPLAINED = 'The check only asks about words you have probably met: words that appear inside one of your cards, '
  + 'and words made only of characters your cards contain. For each you guess the meaning, see the answer, and say whether you knew it. '
  + 'Words you knew are set aside and come back once in about three weeks, to confirm. Words you did not know become new cards, '
  + 'and having guessed first helps them stick. Every other word has a character you have never had, so it is taken to be new and '
  + 'arrives at your daily pace without asking (you can check those too, if you like). '
  + 'With this off, every word simply arrives as a new card at your daily pace, and you press Easy on the ones you know.';

const date = (ms) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const percent = (part, total) => (total ? (100 * part / total).toFixed(1) + '%' : '0%');

export function wordLists() {
  const box = h('div', { class: 'wordlists' });
  let showAll = false;

  const checkSwitch = (checked, onchange) => h('div', {},
    h('label', { class: 'check' }, h('input', { type: 'checkbox', checked, onchange }), 'Check what I already know first'),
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
          h('a', { href: list.sourceUrl, target: '_blank', rel: 'noopener' }, list.source), ` (${list.licence}); they are downloaded when you press Fetch.`),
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
    const review = () => { remember('scope', f.tagId); location.hash = '#/review'; }; // the Review page opens on the tag remembered here
    const remove = async () => {
      if (!confirm(`Remove ${list.title}? Its ${plural(f.waiting, 'waiting word')} go. The ${plural(f.cards, 'card')} you have are kept, with their tag.`)) return;
      await api('DELETE', '/lists/' + list.id);
      await draw();
    };

    // Cards that gained a meaning when this list was fetched, because the word is also on a list you
    // already had. Shown until "Got it" is pressed.
    const SHOWN = 8;
    const merged = !f.merged.length ? null : h('div', { class: 'merged' },
      h('p', { class: 'small' }, h('b', {}, `${plural(f.merged.length, 'card')} you already had gained a meaning from this list. `),
        'These words are on another of your lists with a different meaning, so the card now shows both:'),
      h('ul', { class: 'small' }, f.merged.slice(0, SHOWN).map((m) => h('li', {},
        h('a', { href: '#/note/' + m.noteId, lang: 'zh-Hans' }, m.hanzi), ': ', h('span', { class: 'muted' }, m.before), ' → ', m.after))),
      f.merged.length > SHOWN ? h('p', { class: 'muted small' }, `…and ${f.merged.length - SHOWN} more.`) : null,
      h('button', { class: 'btn small', onclick: () => change({ seen: true }) }, 'Got it'));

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
        h('div', { class: 'listbar', role: 'img', 'aria-label': `${f.solid} solid, ${f.cards - f.solid} more in your deck, ${f.waiting} waiting, of ${f.total}` },
          h('span', { class: 'solid', style: `width: ${percent(f.solid, f.total)}` }),
          h('span', { class: 'learning', style: `width: ${percent(f.cards - f.solid, f.total)}` })),
        h('p', { class: 'small' },
          h('b', {}, f.solid), ' solid · ', h('b', {}, f.cards - f.solid), ' more in your deck · ', h('b', {}, f.waiting), ` waiting, of ${f.total} words`,
          h('span', { class: 'muted', title: 'Solid: every card of the word has been answered and should last three weeks or more' }, ' ⓘ')),
        h('p', { class: 'muted small' }, `${plural(f.started7, 'word')} started in the last 7 days. `, paceText),
        merged,
        checkText,
        f.waiting ? checkSwitch(f.placement, (e) => change({ placement: e.target.checked })) : null,
        f.waiting ? h('label', { class: 'check' }, h('input', { type: 'checkbox', checked: f.paused, onchange: (e) => change({ paused: e.target.checked }) }),
          h('span', { title: 'No new words arrive from this list. The cards you already have carry on as usual.' }, 'Pause this list')) : null),
      h('div', { class: 'row top end' },
        f.placement && f.toCheck ? h('a', { class: 'btn primary', href: '#/check/' + list.id }, `Start the check (${f.toCheck})`) : null,
        f.placement && f.assumedNew ? h('a', { class: 'btn' + (f.toCheck ? ' quiet' : ''), href: `#/check/${list.id}?rest=1`,
          title: 'Optional: also go through the words taken to be new, and set aside the ones you know' }, `Check the rest too (${f.assumedNew})`) : null,
        arriving ? more : null,
        f.tagId ? h('button', { class: 'btn', title: 'Review only the cards of this list', onclick: review }, 'Review') : null,
        h('button', { class: 'btn quiet', onclick: remove }, 'Remove')));
  }

  async function draw() {
    const d = await api('GET', '/lists');
    const have = d.lists.filter((l) => l.fetched), rest = d.lists.filter((l) => !l.fetched);
    const shown = showAll ? rest : rest.slice(0, 2);
    fill(box,
      h('p', { class: 'muted small' },
        'Ready-made lists of useful words. Fetching one downloads its words; they then become cards a few each day, most common first, '
        + 'with a daily limit of their own so they do not crowd out your cards. Words you already have as cards just get the list’s tag. '
        + 'Words and meanings: ', h('a', { href: 'https://pandarin.me', target: '_blank', rel: 'noopener' }, 'Pandarin'), ', CC BY 4.0. '
        + 'Where two of your lists give a word different meanings, the card shows both.'),
      d.problem ? h('p', { class: 'problem small' }, d.problem) : null,
      have.map((l) => mine(l, d)),
      shown.map(offer),
      rest.length > shown.length ? h('button', { class: 'btn quiet', onclick: () => { showAll = true; draw(); } }, `Show ${rest.length - shown.length} more lists`) : null);
  }

  return { el: box, draw };
}
