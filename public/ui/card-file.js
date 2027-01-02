// "Import cards from a file", on the Add page: choose or drop a CSV file, see what it holds, then add its cards.
// The server does the reading (lib/cardfile.js). This file gets the file's text to it and shows the answer.
import { h, fill } from './dom.js';
import { textOf } from '../shared/text-of.js';
import { api } from './api.js';
import { problem, plural, withBusy, deckChanged, session } from './common.js';
import { tagEditor } from './tags.js';
import { ASK_ABOVE, MAX_FILE } from '../shared/limits.js';
import { AUTO_TRANSLATED, IN_YOUR_CARDS, columnsRead, extraFields, firstLineDoubt } from '../shared/messages.js';
import { latestOnly } from '../shared/latest-only.js';

const megabytes = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

const HAPPENS = { new: 'becomes a card', have: IN_YOUR_CARDS, twice: 'repeated in the file: the first one counts' };

/** Rows of the file as a table: what the app read in each, and what happens to it. */
function rowTable(rows) {
  const happens = (r) => (r.status === 'bad' ? `not added: ${r.why}`
    : r.status === 'have' ? [h('a', { href: '#/note/' + r.noteId }, IN_YOUR_CARDS)]
      : HAPPENS[r.status]);
  return h('table', { class: 'changes' },
    h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Chinese'), h('th', {}, 'Pinyin'), h('th', {}, 'Meaning'), h('th', {}, 'What happens')),
    rows.map((r) => h('tr', { class: r.status === 'new' ? '' : 'set-aside' },
      h('td', { class: 'muted small' }, r.row),
      h('td', { class: 'zh', lang: 'zh-Hans' }, r.hanzi),
      h('td', { class: 'small' }, r.pinyin ?? '', r.pinyinReplaced ? h('div', { class: 'muted' }, 'from the dictionary (the file’s didn’t fit)') : null),
      h('td', { class: 'small' }, r.english, r.guessed ? h('div', { class: 'muted' }, AUTO_TRANSLATED) : null),
      h('td', { class: 'small' }, happens(r)))));
}

/**
 * The whole part of the page. Returns its element.
 *   allTags  every tag that exists (GET /api/tags), for the tag picker
 */
export function cardFile(allTags = []) {
  const result = h('div');
  const input = h('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', hidden: true, onchange: () => { take(input.files[0]); input.value = ''; } });
  const zone = h('div', { class: 'dropzone',
    ondragover: (e) => { e.preventDefault(); zone.classList.add('over'); },
    ondragleave: () => zone.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); zone.classList.remove('over'); take(e.dataTransfer.files[0]); },
  }, 'Drop a file here, or ', h('button', { class: 'btn small', type: 'button', onclick: () => input.click() }, 'Choose a file'), input);
  const problem = (message) => fill(result, h('p', { class: 'problem' }, message));
  const beginReading = latestOnly(); // when a second file is chosen while the first is still being read, the second wins

  async function take(file) {
    if (!file) return;
    const stillLatest = beginReading();
    if (file.size > MAX_FILE) {
      problem(`${file.name} is ${megabytes(file.size)}. The limit is ${megabytes(MAX_FILE)}.`);
      return;
    }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    let text, seen;
    try {
      text = textOf(new Uint8Array(await file.arrayBuffer())); // whatever way its characters were stored (shared/text-of.js)
      seen = await api('POST', '/notes/file/preview', { text });
    } catch (e) { if (stillLatest()) problem(e.status === 413 ? `${file.name} is too large to read.` : e.message); return; }
    if (stillLatest()) show(file, text, seen);
  }

  function show(file, text, seen) {
    const n = seen.counts, c = seen.columns;
    const doubt = firstLineDoubt(seen); // '' when the first line was surely column names
    const tags = tagEditor([], allTags);
    const read = [['Chinese', c.word], ['pinyin', c.pinyin], ['meaning', c.meaning], ['notes', c.notes], ['tags', c.tags]].filter(([, from]) => from);
    const add = async (button) => {
      if (n.new > ASK_ABOVE && !confirm(`This will add ${n.new.toLocaleString()} cards, which could slow the app down. Continue?`)) return;
      let done;
      try {
        done = await withBusy(button, 'Adding…', () => api('POST', '/notes/file', { text, tags: tags.get(), sure: n.new > ASK_ABOVE }));
      } catch (e) { problem(e.message); return; }
      const limit = session.settings.newPerDay;
      fill(result, h('p', {}, h('b', {}, `${plural(done.added, 'card')} added from ${file.name}. `),
        `You’ll see them in Review, up to ${plural(limit, 'new card')} a day. `, h('a', { href: '#/cards' }, 'See your cards')));
      deckChanged();
    };
    fill(result,
      h('p', {}, h('b', {}, file.name), ` · ${megabytes(file.size)} · ${plural(n.rows, 'row')}. `,
        h('span', { class: 'muted' }, columnsRead(seen.headerless, read.map(([what, from]) => `${from} as ${what}`)))),
      doubt ? h('p', { class: 'small' }, doubt) : null,
      seen.extra?.count ? h('p', { class: 'small' }, extraFields(seen.extra, 'row')) : null, // 'row': what the table below calls its numbers
      h('p', {}, h('b', {}, n.new ? `${plural(n.new, 'new card')} would be added.` : 'This file holds no new cards.'),
        [n.have && ` ${n.have} you already have.`, n.twice && ` ${n.twice} repeated in the file.`, n.bad && ` ${plural(n.bad, 'row')} cannot be a card.`].filter(Boolean)),
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'card')} ${n.guessed === 1 ? 'has no meaning, so it’ll' : 'have no meaning, so they’ll'} use the dictionary’s translation. ${n.guessed === 1 ? 'It’ll' : 'They’ll'} be marked for you to check.`) : null,
      n.pinyinReplaced ? h('p', { class: 'small' }, `${plural(n.pinyinReplaced, 'card')} will use the dictionary’s pinyin, since the file’s doesn’t fit the characters.`) : null,
      seen.notAdded.length ? h('details', {},
        h('summary', { class: 'small' }, `What would not be added (${n.rows - n.new})`),
        rowTable(seen.notAdded),
        seen.notAdded.length < n.rows - n.new ? h('p', { class: 'muted small' }, `The first ${seen.notAdded.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.rows ? `The first ${seen.sample.length} rows, as the app read them:` : 'Every row, as the app read it:'),
      rowTable(seen.sample),
      n.new ? [h('label', {}, 'Tags for these cards (optional)'), tags.el] : null,
      h('div', { class: 'row' },
        n.new ? h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, `Add ${plural(n.new, 'card')}`) : null,
        h('button', { class: 'btn quiet', type: 'button', onclick: () => { beginReading(); fill(result); } }, n.new ? 'Cancel' : 'Close')));
  }

  return h('section', { class: 'cardfile' },
    h('h2', {}, 'Import cards from a file'),
    h('p', { class: 'muted' }, 'Upload a CSV file with one card per line. The first line should name the columns: ',
      h('b', {}, 'Word'), ', and optionally ', h('b', {}, 'Pinyin'), ', ', h('b', {}, 'Meaning'), ', ', h('b', {}, 'Notes'), ' and ', h('b', {}, 'Tags'),
      '. Missing pinyin and meanings are filled in from the dictionary. You’ll see a preview before anything is added.'),
    zone, result);
}
