// One card's page: its breakdown, how well you remember it, and the form to edit it.
// The memory table and the form live in ui/card-editor.js, because the side panel shows them too.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { toast, zh } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { cardEditor, memoryTable } from '../ui/card-editor.js';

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

  const editor = await cardEditor({
    note,
    onSaved: ctx.reload, // redraw from the saved data (the breakdown may have changed)
    onDeleted: () => { location.hash = '#/cards'; },
    extra: h('button', { class: 'btn', onclick: suggestRelated }, 'Suggest related'),
  });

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
    memoryTable(note),

    h('h2', {}, 'Edit'),
    editor.el);
}
