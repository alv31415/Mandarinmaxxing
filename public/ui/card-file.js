// "Add many from a file", on the Add page: choose or drop a CSV file, see what it holds, then add its cards.
// The server does the reading (lib/cardfile.js). This file gets the file's text to it and shows the answer.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { toast, plural, withBusy, deckChanged, session } from './common.js';
import { tagEditor } from './tags.js';
import { ASK_ABOVE, MAX_FILE } from '../shared/limits.js';

const megabytes = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * The text of a file, whatever way its characters were stored.
 * Text is stored as numbers, and there are several schemes ("encodings") for which numbers mean
 * which character. Nearly everything uses UTF-8 today, but a spreadsheet's "Unicode text" is
 * UTF-16 (it announces itself with two marker bytes at the start), and a plain "CSV" saved by a
 * Chinese-language Windows is GB18030. So: look for the marker, else try UTF-8 strictly (it fails
 * on bytes that are not UTF-8), else read it as GB18030.
 */
async function textOf(file) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('gb18030').decode(bytes); }
}

const HAPPENS = { new: 'becomes a card', have: 'you already have this card', twice: 'repeated in the file: the first one counts' };

/** Rows of the file as a table: what the app read in each, and what happens to it. */
function rowTable(rows) {
  const happens = (r) => (r.status === 'bad' ? `not added: ${r.why}`
    : r.status === 'have' ? [h('a', { href: '#/note/' + r.noteId }, 'you already have this card')]
      : HAPPENS[r.status]);
  return h('table', { class: 'changes' },
    h('tr', {}, h('th', {}, 'Row'), h('th', {}, 'Chinese'), h('th', {}, 'Pinyin'), h('th', {}, 'Meaning'), h('th', {}, 'What happens')),
    rows.map((r) => h('tr', { class: r.status === 'new' ? '' : 'set-aside' },
      h('td', { class: 'muted small' }, r.row),
      h('td', { class: 'zh', lang: 'zh-Hans' }, r.hanzi),
      h('td', { class: 'small' }, r.pinyin ?? '', r.pinyinReplaced ? h('div', { class: 'muted' }, 'from the dictionary: the file’s did not fit') : null),
      h('td', { class: 'small' }, r.english, r.guessed ? h('div', { class: 'muted' }, 'from the dictionary, flagged “check”') : null),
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
  let turn = 0; // a second file chosen while the first is still being read wins

  async function take(file) {
    if (!file) return;
    const mine = ++turn;
    if (file.size > MAX_FILE) {
      problem(`${file.name} is ${megabytes(file.size)}. A file larger than ${megabytes(MAX_FILE)} is not read: no list of words should be that large. (The limit is MAX_FILE in public/shared/limits.js.)`);
      return;
    }
    fill(result, h('p', { class: 'muted' }, `Reading ${file.name}…`));
    let text, seen;
    try {
      text = await textOf(file);
      seen = await api('POST', '/notes/file/preview', { text });
    } catch (e) { if (mine === turn) problem(e.status === 413 ? `${file.name} is too large to read.` : e.message); return; }
    if (mine === turn) show(file, text, seen);
  }

  function show(file, text, seen) {
    const n = seen.counts, c = seen.columns;
    const tags = tagEditor([], allTags);
    const read = [['Chinese', c.word], ['pinyin', c.pinyin], ['meaning', c.meaning], ['notes', c.notes], ['tags', c.tags]].filter(([, from]) => from);
    const add = async (button) => {
      if (n.new > ASK_ABOVE && !confirm(`This would add ${n.new.toLocaleString()} cards at once. A deck that large can make the app slower. Add them all?`)) return;
      let done;
      try {
        done = await withBusy(button, 'Adding…', () => api('POST', '/notes/file', { text, tags: tags.get(), sure: n.new > ASK_ABOVE }));
      } catch (e) { toast(e.message); return; }
      const limit = session.settings.newPerDay;
      fill(result, h('p', {}, h('b', {}, `${plural(done.added, 'card')} added from ${file.name}. `),
        `They wait as new cards and come up in Review at your daily limit of ${limit} new cards. `, h('a', { href: '#/cards' }, 'See your cards')));
      deckChanged();
    };
    fill(result,
      h('p', {}, h('b', {}, file.name), ` · ${megabytes(file.size)} · ${plural(n.rows, 'row')}. `,
        h('span', { class: 'muted' }, seen.headerless ? 'The first line is already a card, so the columns were taken by position: ' : 'Columns read: ',
          read.map(([what, from]) => `${from} as ${what}`).join(', '), '.')),
      h('p', {}, h('b', {}, n.new ? `${plural(n.new, 'new card')} would be added.` : 'This file holds no new cards.'),
        [n.have && ` ${n.have} you already have.`, n.twice && ` ${n.twice} repeated in the file.`, n.bad && ` ${plural(n.bad, 'row')} cannot be a card.`].filter(Boolean)),
      n.guessed ? h('p', { class: 'small' }, `${plural(n.guessed, 'card')} would get a meaning from the dictionary, because the file gives none. A dictionary meaning is a guess, so those cards are flagged “check”.`) : null,
      n.pinyinReplaced ? h('p', { class: 'small' }, `${plural(n.pinyinReplaced, 'card')} would get pinyin from the dictionary, because the file’s did not fit the characters.`) : null,
      seen.notAdded.length ? h('details', {},
        h('summary', { class: 'small' }, `The ${plural(n.rows - n.new, 'row')} that would not be added`),
        rowTable(seen.notAdded),
        seen.notAdded.length < n.rows - n.new ? h('p', { class: 'muted small' }, `The first ${seen.notAdded.length} are shown.`) : null) : null,
      h('p', { class: 'muted small' }, seen.sample.length < n.rows ? `The first ${seen.sample.length} rows, as the app read them:` : 'Every row, as the app read it:'),
      rowTable(seen.sample),
      n.new ? [h('label', {}, 'Tags for these cards (optional)'), tags.el] : null,
      h('div', { class: 'row' },
        n.new ? h('button', { class: 'btn primary', type: 'button', onclick: (e) => add(e.target) }, `Add ${plural(n.new, 'card')}`) : null,
        h('button', { class: 'btn quiet', type: 'button', onclick: () => { turn++; fill(result); } }, n.new ? 'Cancel' : 'Close')));
  }

  return h('section', { class: 'cardfile' },
    h('h2', {}, 'Add many from a file'),
    h('p', { class: 'muted' }, 'A CSV file with one card per line, which any spreadsheet can save. The first line names the columns: ',
      h('b', {}, 'Word'), ', and if you have them ', h('b', {}, 'Pinyin'), ', ', h('b', {}, 'Meaning'), ', ', h('b', {}, 'Notes'), ' and ', h('b', {}, 'Tags'),
      '. Only the Chinese is needed: the app fills in the pinyin, and a meaning from the dictionary. Nothing is added until you have seen what the file holds.'),
    zone, result);
}
