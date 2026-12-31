// "A list from a link", inside Word lists on the Discover page: paste the address of a CSV file
// on the internet, see what it holds, then keep it as a word list like the ready-made ones.
// The server does the downloading and the reading (lib/link.js, lib/wordlists.js). This file asks
// it, shows the answer, and puts the two questions that only you can answer: do you want lists
// from this site (asked before the site is contacted at all), and, for an enormous file, do you want that many words.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, plural, withBusy } from './common.js';

/** The first words of the list as a table: what each would say as a card. */
function wordTable(words) {
  return h('table', { class: 'changes' },
    h('tr', {}, h('th', {}, 'Chinese'), h('th', {}, 'Pinyin'), h('th', {}, 'Meaning'), h('th', {}, '')),
    words.map((w) => h('tr', {},
      h('td', { class: 'zh', lang: 'zh-Hans' }, w.hanzi),
      h('td', { class: 'small' }, w.pinyin, w.pinyinReplaced ? h('div', { class: 'muted' }, 'from the dictionary: the file’s did not fit') : null),
      h('td', { class: 'small' }, w.english, w.guessed ? h('div', { class: 'muted' }, 'from the dictionary, flagged “check”') : null),
      h('td', { class: 'muted small' }, w.have ? 'you already have this card' : ''))));
}

/** The rows of the file that would not be used, and why. */
function leftOutTable(rows) {
  return h('table', { class: 'changes' },
    h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Chinese'), h('th', {}, 'Meaning'), h('th', {}, 'Why')),
    rows.map((r) => h('tr', { class: 'set-aside' },
      h('td', { class: 'muted small' }, r.row),
      h('td', { class: 'zh', lang: 'zh-Hans' }, r.hanzi),
      h('td', { class: 'small' }, r.english),
      h('td', { class: 'small' }, r.status === 'twice' ? 'repeated in the file: the first one counts' : r.why))));
}

const SITE_QUESTION = 'The site sees your internet (IP) address, as any site you visit does. Nothing about you or your cards is sent.\n\n'
  + 'The app does not know this site and has not checked its list. The file is only read as text, never run. '
  + 'If you keep the list, the app asks the same address again when it is opened, to see whether the list has changed.\n\n'
  + 'You are asked this once per site.';

/**
 * The whole part. Returns { el, sites }: its element, made once and kept (what you typed stays while the
 * lists above it are redrawn), and sites(list), which shows the sites you have said yes to.
 *   checkSwitch  (checked, onchange) => element: the "Check what I already know first" switch of the other lists
 *   added        called with ({ name, placement, list }) once the list is stored, to redraw or to start the check
 */
export function listLink({ checkSwitch, added }) {
  // role and aria-live: a screen reader says what appears here (the preview, or why there is none) without being sent there
  const result = h('div', { role: 'status', 'aria-live': 'polite' });
  const known = h('div');
  const address = h('input', { type: 'url', placeholder: 'https://…', autocomplete: 'off', spellcheck: false, 'aria-label': 'Address of a word list' });
  const look = h('button', { class: 'btn', type: 'submit' }, 'Look');
  let turn = 0; // a second address looked at while the first is still downloading wins
  const say = (...what) => fill(result, h('p', { class: 'muted small' }, ...what));
  const problem = (message) => fill(result, h('p', { class: 'problem small' }, message));

  /**
   * Asks the server, and puts the question about a site when the server says one is needed: the first
   * time for the site in the address, and again for a site that one passes the app on to. The server
   * contacts no site you have not said yes to; `yes` collects your answers for this address.
   * Returns the server's answer, or null if you said no (the page then says that nothing was sent).
   */
  async function withYourYes(send, yes = []) {
    for (;;) {
      try { return await send(yes); } catch (err) {
        const site = err.status === 409 ? err.data?.askTrust : null;
        if (!site || yes.includes(site)) throw err;
        const first = !yes.length;
        if (!confirm(first ? `Take word lists from ${site}?\n\nTo look at the list, the app asks that site for the file. ${SITE_QUESTION}`
          : `This address passes the app on to another site, ${site}, and the file is there.\n\nTake word lists from ${site} too? ${SITE_QUESTION}`)) {
          say(first ? `Nothing was sent to ${site}, and nothing was added.` : `The app stopped there: nothing was sent to ${site}, and nothing was added.`);
          return null;
        }
        yes = [...yes, site];
      }
    }
  }

  async function see(e) {
    e.preventDefault();
    const mine = ++turn, url = address.value;
    fill(result);
    let seen;
    try { seen = await withBusy(look, 'Looking…', () => withYourYes((trust) => api('POST', '/lists/link/preview', { url, trust }))); } catch (err) {
      if (mine === turn) problem(err.message);
      return;
    }
    if (seen && mine === turn) show(seen);
  }

  function show(seen) {
    const n = seen.counts, c = seen.columns;
    const close = (label) => h('button', { class: 'btn quiet', type: 'button', onclick: () => { turn++; fill(result); } }, label);
    const read = [['Chinese', c.word], ['pinyin', c.pinyin], ['meaning', c.meaning]].filter(([, from]) => from);
    const name = h('input', { type: 'text', value: seen.name, maxLength: 40, id: 'link-list-name' });
    let placement = false;

    const add = async (button) => {
      if (seen.askSure && !confirm(`This list has ${n.words.toLocaleString()} words, more than any ordinary word list. Add it anyway?`)) return;
      const send = (sure) => withYourYes((trust) => api('POST', '/lists/link', { url: seen.url, name: name.value, placement, trust, sure }));
      let list;
      try {
        list = await withBusy(button, 'Adding…', async () => {
          try { return await send(seen.askSure); } catch (err) {
            // the file has grown past the size that is asked about since you looked at it: asked now
            if (err.status !== 409 || !err.data?.askSure) throw err;
            if (!confirm(`This list now has ${Number(err.data.askSure).toLocaleString()} words, more than any ordinary word list. Add it anyway?`)) return null;
            return send(true);
          }
        });
      } catch (err) { toast(err.message); return; }
      if (!list) return;
      turn++;
      address.value = '';
      fill(result);
      added({ name: list.title, placement, list }); // the name as it was stored, which may be tidier than what was typed
    };

    fill(result,
      h('p', {}, h('b', {}, seen.site), ` · ${plural(n.rows, 'row')}. `,
        h('span', { class: 'muted' }, seen.headerless ? 'The first line is already a word, so the columns were taken by position: ' : 'Columns read: ',
          read.map(([what, from]) => `${from} as ${what}`).join(', '), '.')),
      seen.from ? h('p', { class: 'small' }, `That address passes the app on to ${seen.from}, and the file came from there.`) : null,
      h('p', {}, h('b', {}, `${plural(n.words, 'word')} would be in the list.`),
        [n.have && ` ${n.have} you already have as ${n.have === 1 ? 'a card' : 'cards'}: ${n.have === 1 ? 'it gets' : 'they get'} the list’s tag, and ${n.have === 1 ? 'its' : 'their'} wording is not touched.`,
          n.twice && ` ${n.twice} repeated in the file.`, n.bad && ` ${plural(n.bad, 'row')} cannot be a word.`].filter(Boolean)),
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'word')} would get a meaning from the dictionary, because the file gives none. A dictionary meaning is a guess, so ${n.guessed === 1 ? 'its card is' : 'those cards are'} flagged “check”.`) : null,
      n.pinyinReplaced ? h('p', { class: 'small' }, `${plural(n.pinyinReplaced, 'word')} would get pinyin from the dictionary, because the file’s did not fit the characters.`) : null,
      seen.flagged.length ? h('details', {},
        h('summary', { class: 'small' }, `The ${plural(seen.flagged.length, 'word')} that would get something from the dictionary`),
        wordTable(seen.flagged),
        seen.flagged.length < n.guessed + n.pinyinReplaced ? h('p', { class: 'muted small' }, `The first ${seen.flagged.length} are shown.`) : null) : null,
      seen.notUsed.length ? h('details', {},
        h('summary', { class: 'small' }, `The ${plural(n.twice + n.bad, 'row')} that would not be used`),
        leftOutTable(seen.notUsed),
        seen.notUsed.length < n.twice + n.bad ? h('p', { class: 'muted small' }, `The first ${seen.notUsed.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.words ? `The first ${seen.sample.length} words, as the app read them:` : 'Every word, as the app read it:'),
      wordTable(seen.sample),
      seen.already
        ? [h('p', { class: 'problem small' }, 'You already have the list at this address: it is among your lists above.'), h('div', { class: 'row' }, close('Close'))]
        : [
          h('label', { for: 'link-list-name' }, 'Name of the list'),
          name,
          h('p', { class: 'muted small' }, 'Every card of the list carries this name as its tag.'),
          checkSwitch(false, (e) => { placement = e.target.checked; }),
          h('p', { class: 'muted small' }, `The words and meanings are as their author wrote them: the app has not checked them, and ${seen.site} is your choice, not the app’s.`),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, 'Add this list'), close('Cancel')),
        ]);
  }

  /** The sites you have said yes to, each with a way to take the yes back. */
  function sites(list = []) {
    const forget = async (site, button) => {
      try { sites((await withBusy(button, 'Forgetting…', () => api('POST', '/lists/sites/forget', { site }))).sites); } catch (err) { toast(err.message); }
    };
    fill(known, !list.length ? null : h('details', {},
      h('summary', { class: 'muted small' }, `Sites you take lists from (${list.length})`),
      h('p', { class: 'muted small' }, 'You said yes to these, so the app asks them for a file without asking you again. Forgetting one brings the question back for the next list from there; the lists you already have from it stay, and are still checked for changes.'),
      h('ul', { class: 'small' }, list.map((site) => h('li', {}, site, ' ',
        h('button', { class: 'btn quiet small', type: 'button', onclick: (e) => forget(site, e.target) }, 'Forget'))))));
  }

  const el = h('div', { class: 'listlink' },
    h('h3', {}, 'A list from a link'),
    h('p', { class: 'muted small' },
      'Any CSV file on the internet can be a word list: a spreadsheet you published, a teacher’s list, a textbook’s. It needs a column of Chinese words, '
      + 'and if it has them, Pinyin and Meaning. Paste its address (it must start with https://). Nothing is kept until you have seen what the file holds. '
      + 'Afterwards it behaves like the lists above: a few words a day in the file’s order, and when the app is opened it asks the address whether the list has changed.'),
    h('form', { class: 'row', onsubmit: see }, address, look),
    result, known);
  return { el, sites };
}
