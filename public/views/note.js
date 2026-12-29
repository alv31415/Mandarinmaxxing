// One card's page: its breakdown, how well you remember it, and the form to edit it.
// The memory table and the form live in ui/card-editor.js, because the side panel shows them too.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { session, toast, zh, withBusy } from '../ui/common.js';
import { newTreeState } from '../shared/tree-depth.js';
import { treeView } from '../ui/tree.js';
import { cardEditor, memoryTable } from '../ui/card-editor.js';
import { speakButton } from '../ui/speak.js';
import { examplesBox } from '../ui/examples.js';
import { grammarBox } from '../ui/grammar.js';
import { applyRoles } from '../shared/tree-roles.js';

export async function noteView(ctx) {
  const id = ctx.arg;
  // null means the card is gone. Anything else that goes wrong (the server stopped, a bug) is
  // thrown, so the router shows the real error.
  const data = await apiOrNull('/notes/' + id);
  if (!data) {
    fill(ctx.page, h('p', {}, 'That card no longer exists. ', h('a', { href: '#/cards' }, 'Back to cards')));
    return;
  }
  const { note, examples } = data;
  let tree = data.tree;

  const suggestRelated = (e) => withBusy(e.target, `Asking ${session.aiName}…`, async () => {
    const r = await api('POST', '/suggestions/generate', { noteId: Number(id) }).catch((err) => ({ ok: false, reason: err.message }));
    if (r.ok) { if (ctx.isCurrent()) location.hash = '#/discover'; else toast('New ideas are waiting on the Discover page'); }
    else toast(r.reason);
  });

  // The side panel can change the deck while this page is open, including this very card: its
  // breakdown starts with the card itself, and "Open card" there edits it. The form below would
  // then hold the old text, and its Save button would quietly put that old text back.
  // So when the deck changes: if this card's saved data is different from what the page was drawn
  // from, draw the page again. If not, keep the page (and anything half-typed in the form) and
  // only refresh the breakdown, where a newly added part now counts as "already in your cards".
  const savedText = (n) => JSON.stringify([n.hanzi, n.pinyin, n.english, n.notes, n.tags, n.needs_check]);
  const treeState = newTreeState(session.settings.breakdownDepth); // so a refresh keeps what you opened
  const treeBox = h('div', {}, treeView(tree, treeState));
  ctx.onDeckChanged(async () => {
    const fresh = await apiOrNull('/notes/' + id); // null: deleted from the panel
    if (!ctx.isCurrent()) return; // you already went to another page
    if (!fresh || savedText(fresh.note) !== savedText(note)) ctx.reload();
    else { tree = fresh.tree; applyRoles(tree, roles); fill(treeBox, treeView(tree, treeState)); }
  });
  // When the AI's account of the sentence arrives, each word of the tree shows its job in this
  // sentence instead of its dictionary meaning. Kept in `roles` to put back after a refresh.
  let roles = null;
  const grammar = grammarBox(note.hanzi, {
    onWords: async (words) => {
      roles = words;
      // The AI may have cut the sentence into words differently from the tree on screen. The server
      // has saved that cut, so asking for the tree again gives one the roles fit.
      if (!applyRoles(tree, roles)) {
        const fresh = await apiOrNull('/notes/' + id);
        if (!fresh || !applyRoles(fresh.tree, roles)) return;
        tree = fresh.tree;
      }
      if (ctx.isCurrent()) fill(treeBox, treeView(tree, treeState));
    },
  });

  const editor = await cardEditor({
    note,
    onSaved: () => {}, // nothing more to do: saving announces a deck change, which the lines above handle
    onDeleted: () => { location.hash = '#/cards'; },
    extra: session.ai ? h('button', { class: 'btn', onclick: suggestRelated }, 'Suggest related') : null,
  });

  fill(ctx.page,
    h('p', {}, h('a', { class: 'muted small', href: '#/cards' }, '← Cards')),
    h('div', { class: 'center card-title' }, zh(note.hanzi, note.pinyin), speakButton(note.hanzi)),
    h('p', { class: 'center' }, note.english),
    note.tags.length
      ? h('p', { class: 'center tag-line' }, note.tags.map((t) => h('span', { class: 'chip tag' }, t)))
      : null,
    note.needs_check
      ? h('p', { class: 'center' }, h('span', { class: 'chip flag' }, 'translation was auto-filled — edit or just save to confirm'))
      : null,

    h('h2', {}, 'Breakdown'),
    treeBox,
    grammar,

    h('h2', {}, 'In context'),
    examplesBox(note.id, examples),

    h('h2', {}, 'Memory'),
    memoryTable(note),

    h('h2', {}, 'Edit'),
    editor.el);
}
