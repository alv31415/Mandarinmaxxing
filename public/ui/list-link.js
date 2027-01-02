// "A list from a link", inside Word lists on the Discover page: paste the address of a CSV file
// on the internet, see what it holds, then keep it as a word list like the ready-made ones.
// The server does the downloading and the reading (lib/link.js, lib/list-sources.js). This file asks
// it, shows the answer, and puts the two questions that only you can answer: do you want lists
// from this site (asked before the site is contacted at all), and, for an enormous file, do you want that many words.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { problem, plural, withBusy } from './common.js';
import { AUTO_TRANSLATED, IN_YOUR_CARDS, columnsRead, extraFields, firstLineDoubt } from '../shared/messages.js';
import { latestOnly } from '../shared/latest-only.js';

/** The first words of the list as a table: what each would say as a card. */
function wordTable(words) {
  return h('table', { class: 'changes' },
    h('tr', {}, h('th', {}, 'Chinese'), h('th', {}, 'Pinyin'), h('th', {}, 'Meaning'), h('th', {}, '')),
    words.map((w) => h('tr', {},
      h('td', { class: 'zh', lang: 'zh-Hans' }, w.hanzi),
      h('td', { class: 'small' }, w.pinyin, w.pinyinReplaced ? h('div', { class: 'muted' }, 'from the dictionary (the file’s didn’t fit)') : null),
      h('td', { class: 'small' }, w.english, w.guessed ? h('div', { class: 'muted' }, AUTO_TRANSLATED) : null),
      h('td', { class: 'muted small' }, w.have ? IN_YOUR_CARDS : ''))));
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

const SITE_QUESTION = 'If you add the list, the app will check it for updates when you open it. Like any website you visit, the site will see your IP address.';

/**
 * The whole part. Returns { el, sites }: its element, made once and kept (what you typed stays while the
 * lists above it are redrawn), and sites(list), which shows the sites you have said yes to.
 *   checkSwitch  (checked, onchange) => element: the "Check what I already know first" switch of the other lists
 *   added        called with ({ name, placement, list }) once the list is stored, to redraw or to start the check
 *   changed      called after a site was removed, because its lists are then no longer checked and say so
 */
export function listLink({ checkSwitch, added, changed }) {
  // role and aria-live: a screen reader says what appears here (the preview, or why there is none) without being sent there
  const result = h('div', { role: 'status', 'aria-live': 'polite' });
  const known = h('div');
  const address = h('input', { type: 'url', placeholder: 'https://…', autocomplete: 'off', spellcheck: false, 'aria-label': 'Link to a word list' });
  const look = h('button', { class: 'btn', type: 'submit' }, 'Preview');
  const beginPreview = latestOnly(); // when a second link is previewed while the first is still downloading, the second wins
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
        if (!confirm(first ? `Get this list from ${site}?\n\n${SITE_QUESTION}`
          : `This link redirects to ${site}. Get the list from there?\n\n${SITE_QUESTION}`)) {
          say(`Nothing was sent to ${site}.`);
          return null;
        }
        yes = [...yes, site];
      }
    }
  }

  async function see(e) {
    e.preventDefault();
    const stillLatest = beginPreview(), url = address.value;
    fill(result);
    let seen;
    try { seen = await withBusy(look, 'Downloading…', () => withYourYes((trust) => api('POST', '/lists/link/preview', { url, trust }))); } catch (err) {
      if (stillLatest()) problem(err.message);
      return;
    }
    if (seen && stillLatest()) show(seen);
  }

  function show(seen) {
    const n = seen.counts, c = seen.columns;
    const doubt = firstLineDoubt(seen); // '' when the first line was surely column names
    const close = (label) => h('button', { class: 'btn quiet', type: 'button', onclick: () => { beginPreview(); fill(result); } }, label);
    const read = [['Chinese', c.word], ['pinyin', c.pinyin], ['meaning', c.meaning]].filter(([, from]) => from);
    const name = h('input', { type: 'text', value: seen.name, maxLength: 40, id: 'link-list-name' });
    let placement = false;

    const add = async (button) => {
      if (seen.askSure && !confirm(`This list has ${n.words.toLocaleString()} words, which could slow the app down. Continue?`)) return;
      const send = (sure) => withYourYes((trust) => api('POST', '/lists/link', { url: seen.url, name: name.value, placement, trust, sure }));
      let list;
      try {
        list = await withBusy(button, 'Adding…', async () => {
          try { return await send(seen.askSure); } catch (err) {
            // the file has grown past the size that is asked about since you looked at it: asked now
            if (err.status !== 409 || !err.data?.askSure) throw err;
            if (!confirm(`This list now has ${Number(err.data.askSure).toLocaleString()} words, which could slow the app down. Continue?`)) return null;
            return send(true);
          }
        });
      } catch (err) { problem(err.message); return; }
      if (!list) return;
      beginPreview(); // a preview still on its way must not appear over the list just added
      address.value = '';
      fill(result);
      added({ name: list.title, placement, list }); // the name as it was stored, which may be tidier than what was typed
    };

    fill(result,
      h('p', {}, h('b', {}, `${plural(n.words, 'word')} from ${seen.site}. `),
        h('span', { class: 'muted' }, columnsRead(seen.headerless, read.map(([what, from]) => `${from} as ${what}`)))),
      doubt ? h('p', { class: 'small' }, doubt) : null,
      seen.extra?.count ? h('p', { class: 'small' }, extraFields(seen.extra, 'row')) : null, // 'row': what the table below calls its numbers
      seen.from ? h('p', { class: 'small' }, `The link redirects to ${seen.from}, which is where the file came from.`) : null,
      n.have ? h('p', { class: 'small' }, `${n.have} of them ${n.have === 1 ? 'is' : 'are'} already in your cards, which won’t change.`) : null,
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'word')} ${n.guessed === 1 ? 'has no meaning, so it’ll' : 'have no meaning, so they’ll'} use the dictionary’s translation. ${n.guessed === 1 ? 'It’ll' : 'They’ll'} be marked for you to check.`) : null,
      n.pinyinReplaced ? h('p', { class: 'small' }, `${plural(n.pinyinReplaced, 'word')} will use the dictionary’s pinyin, since the file’s doesn’t fit the characters.`) : null,
      seen.flagged.length ? h('details', {},
        h('summary', { class: 'small' }, `Words that use the dictionary (${seen.flagged.length})`),
        wordTable(seen.flagged),
        seen.flagged.length < n.guessed + n.pinyinReplaced ? h('p', { class: 'muted small' }, `The first ${seen.flagged.length} are shown.`) : null) : null,
      seen.notUsed.length ? h('details', {},
        h('summary', { class: 'small' }, `What would not be added (${n.twice + n.bad})`),
        leftOutTable(seen.notUsed),
        seen.notUsed.length < n.twice + n.bad ? h('p', { class: 'muted small' }, `The first ${seen.notUsed.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.words ? `The first ${seen.sample.length} words:` : 'Every word:'),
      wordTable(seen.sample),
      seen.already
        ? [h('p', { class: 'problem small' }, 'You already have this list.'), h('div', { class: 'row' }, close('Close'))]
        : [
          h('label', { for: 'link-list-name' }, 'Name (also becomes the tag of its cards)'),
          name,
          checkSwitch(false, (e) => { placement = e.target.checked; }),
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, 'Add this list'), close('Cancel')),
        ]);
  }

  /** The sites you have said yes to, each with a way to take the yes back. */
  function sites(list = []) {
    const forget = async (site, button) => {
      try { await withBusy(button, 'Removing…', () => api('POST', '/lists/sites/forget', { site })); } catch (err) { problem(err.message); return; }
      await changed(); // the lists are drawn again, and this part with them
    };
    fill(known, !list.length ? null : h('details', {},
      h('summary', { class: 'muted small' }, `Allowed sites (${list.length})`),
      h('p', { class: 'muted small' }, 'If you remove a site, you’ll keep its lists, but they won’t be checked for updates.'),
      h('ul', { class: 'small' }, list.map((site) => h('li', {}, site, ' ',
        h('button', { class: 'btn quiet small', type: 'button', onclick: (e) => forget(site, e.target) }, 'Remove'))))));
  }

  const el = h('div', { class: 'listlink' },
    h('h3', {}, 'Add a list from a link'),
    h('p', { class: 'muted small' },
      'Paste a link to a Google Sheet or a CSV file with a column named ', h('b', {}, 'Word'), ' and, if possible, ones named ', h('b', {}, 'Pinyin'), ' and ', h('b', {}, 'Meaning'),
      '. A Google Sheet has to be shared with anyone who has the link.'),
    h('form', { class: 'row', onsubmit: see }, address, look),
    result, known);
  return { el, sites };
}
