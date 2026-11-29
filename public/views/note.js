// One card's page: its breakdown, how well you remember it, and the form to edit it.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { toast, zh, fmtDue, directionLabel, formValues } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { tagEditor } from '../ui/tags.js';

const STATE_NAMES = ['new', 'learning', 'review', 'relearning']; // cards.state 0-3

export async function noteView(ctx) {
  const id = ctx.arg;
  let data;
  try {
    data = await api('GET', '/notes/' + id);
  } catch (e) {
    // Only "404 not found" means the card is gone. Anything else (the server stopped, a bug) is
    // rethrown so the router shows the real error.
    if (e.status !== 404) throw e;
    fill(ctx.page, h('p', {}, 'That card no longer exists. ', h('a', { href: '#/cards' }, 'Back to cards')));
    return;
  }
  const { note, tree } = data;
  const tags = tagEditor(note.tags, await api('GET', '/tags'));
  const fields = {
    hanzi: h('input', { type: 'text', value: note.hanzi, class: 'zh' }),
    pinyin: h('input', { type: 'text', value: note.pinyin }),
    english: h('input', { type: 'text', value: note.english }),
    notes: h('textarea', { rows: 2, value: note.notes }),
  };

  async function save() {
    try {
      await api('PUT', '/notes/' + id, { ...formValues(fields), tags: tags.get() });
    } catch (e) {
      toast(e.message); // e.g. "Another card already has that text."
      return;
    }
    toast('Saved');
    ctx.reload(); // redraw from the saved data (the breakdown may have changed)
  }

  async function suggestRelated(e) {
    const button = e.target;
    button.disabled = true;
    button.textContent = 'Asking Claude…';
    const r = await api('POST', '/suggestions/generate', { noteId: Number(id) }).catch((err) => ({ ok: false, reason: err.message }));
    if (r.ok) { location.hash = '#/discover'; return; }
    toast(r.reason);
    button.disabled = false;
    button.textContent = 'Suggest related';
  }

  async function remove() {
    if (!confirm(`Delete “${note.hanzi}” and its review history?`)) return;
    await api('DELETE', '/notes/' + id);
    location.hash = '#/cards';
  }

  const memoryRow = (c) => h('tr', {},
    h('td', {}, directionLabel(c.direction)),
    h('td', {}, STATE_NAMES[c.state]),
    h('td', {}, c.attempts),
    h('td', {}, c.failures),
    h('td', { 'data-tip': 'Days until you would have a 90% chance of recalling it' }, c.stability ? c.stability.toFixed(1) + ' d' : '—'),
    h('td', {}, c.state === 0 ? '—' : fmtDue(c.due)));

  fill(ctx.page,
    h('p', {}, h('a', { class: 'muted small', href: '#/cards' }, '← Cards')),
    h('div', { class: 'center', style: 'font-size:44px; line-height:1.8' }, zh(note.hanzi, note.pinyin)),
    h('p', { class: 'center' }, note.english),
    note.tags.length
      ? h('p', { class: 'center' }, note.tags.map((t) => h('span', { class: 'chip tag', style: 'margin:0 3px' }, t)))
      : null,
    note.needs_check
      ? h('p', { class: 'center' }, h('span', { class: 'chip flag' }, 'translation was auto-filled — edit or just save to confirm'))
      : null,

    h('h2', {}, 'Breakdown'),
    treeView(tree),

    h('h2', {}, 'Memory'),
    h('table', {},
      h('tr', {}, ['Direction', 'State', 'Attempts', 'Forgot', 'Stability', 'Next'].map((title) => h('th', {}, title))),
      note.cards.map(memoryRow)),

    h('h2', {}, 'Edit'),
    h('label', {}, 'Chinese'), fields.hanzi,
    h('label', {}, 'Pinyin (one syllable per character)'), fields.pinyin,
    h('label', {}, 'English'), fields.english,
    h('label', {}, 'Notes'), fields.notes,
    h('label', {}, 'Tags (click to switch on or off; a card can have several)'), tags.el,
    h('div', { class: 'row spread', style: 'margin-top:16px' },
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: save }, 'Save'),
        h('button', { class: 'btn', onclick: suggestRelated }, 'Suggest related')),
      h('button', { class: 'btn quiet danger', onclick: remove }, 'Delete')));
}
