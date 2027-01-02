// The Cards page: every card in the deck, with search and a tag filter.
// The page opens as you left it: after looking at a card and coming back, the search text, the
// chosen tag and the place you had scrolled to are still there (ctx.keep and ctx.kept, see app.js).
// Kept while the app is open in this browser tab; reloading the page starts afresh.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { zh, fmtDue, plural, pickChip, reviewScope } from '../ui/common.js';
import { latestOnly } from '../shared/latest-only.js';

export async function cardsView(ctx) {
  const list = h('div', { class: 'list' });
  const count = h('span', { class: 'muted small' });
  const tagBar = h('div', { class: 'tags' });
  let query = ctx.kept?.query ?? ''; // the search text
  let tag = ctx.kept?.tag ?? 0;      // the selected tag id, 0 for all
  let tags = [];
  const beginList = latestOnly(); // results for an earlier search must not replace a later one

  // The tags first, then the list: if the remembered tag has been deleted meanwhile, drawTags() falls
  // back to "All", and the list must be asked for after that. Asked for at the same time, it would
  // still be the dead tag's list: an empty page under "All".
  const refresh = async () => { await drawTags(); await drawList(); };

  function selectTag(id) {
    tag = id;
    return refresh();
  }

  async function renameTag(current) {
    const name = prompt('Rename this tag', current.name);
    if (name == null) return; // cancelled
    await api('PUT', '/tags/' + current.id, { name });
    await refresh();
    // Review remembers its tag with its name (reviewScope in ui/common.js): the new name is passed on,
    // or Review would take the renamed tag for another one and go back to all cards.
    const renamed = tags.find((t) => t.id === current.id);
    if (renamed && reviewScope.get() === current.id) reviewScope.set(renamed.id, renamed.name);
  }

  async function deleteTag(current) {
    if (!confirm(`Delete the tag “${current.name}”? ${current.count === 1 ? 'The card carrying it is' : `The ${current.count} cards carrying it are`} kept.`)) return;
    await api('DELETE', '/tags/' + current.id);
    if (reviewScope.get() === current.id) reviewScope.set(0); // Review was narrowed to it: forgotten at once
    await selectTag(0);
  }

  async function drawTags() {
    tags = await api('GET', '/tags');
    if (!tags.some((t) => t.id === tag)) tag = 0; // the selected tag was deleted
    if (!tags.length) {
      fill(tagBar, h('span', { class: 'muted small' },
        'No tags yet. Open a card to add one, such as “food” or “travel”.'));
      return;
    }
    const chip = (id, label) => pickChip(id === tag, label, { onclick: () => selectTag(id) });
    const current = tags.find((t) => t.id === tag);
    const actions = !current ? null : h('span', { class: 'row tag-actions' },
      h('a', {
        class: 'btn quiet', href: '#/discover?tag=' + current.id, title: 'Get AI suggestions for this tag',
      }, 'Suggest more'),
      h('button', { class: 'btn quiet', onclick: () => renameTag(current) }, 'Rename'),
      h('button', { class: 'btn quiet danger', onclick: () => deleteTag(current) }, 'Delete tag'));
    fill(tagBar, chip(0, 'All'), tags.map((t) => chip(t.id, `${t.name} ${t.count}`)), actions);
  }

  /** Where a note is in its life: never studied, partly studied, due, or the time until it is due. Only the cards you study count (Settings). */
  function status(note) {
    if (!note.max_state) return 'new';             // none of its cards studied
    if (note.min_state === 0) return 'started';    // some of its cards studied, some still new
    return note.next_due <= Date.now() ? 'due' : fmtDue(note.next_due);
  }

  async function drawList() {
    const stillLatest = beginList();
    const notes = await api('GET', '/notes?q=' + encodeURIComponent(query) + (tag ? '&tag=' + tag : ''));
    if (!stillLatest()) return;
    count.textContent = plural(notes.length, 'card');
    const row = (n) => h('a', { class: 'item', href: '#/note/' + n.id },
      h('div', {}, zh(n.hanzi, n.pinyin, { showPinyin: false }), h('div', { class: 'sub' }, n.pinyin)),
      h('div', { class: 'mid' }, n.english),
      h('div', { class: 'row end' },
        n.tags.map((t) => h('span', { class: 'chip tag' }, t)),
        n.needs_check ? h('span', { class: 'chip flag' }, 'check') : null,
        h('span', { class: 'chip' }, status(n))));
    const empty = h('p', { class: 'muted empty' }, query || tag ? 'No matches.' : 'No cards yet.');
    fill(list, notes.length ? notes.map(row) : empty);
  }

  // Search as you type, but wait for a 150 ms pause so each keystroke does not send a request.
  let timer;
  const onSearch = (e) => {
    clearTimeout(timer);
    timer = setTimeout(() => { query = e.target.value; drawList(); }, 150);
  };

  const search = h('input', { type: 'search', 'aria-label': 'Search your cards', placeholder: 'Search characters, pinyin or English', value: query, oninput: onSearch });
  fill(ctx.page,
    h('div', { class: 'row spread' }, h('h1', {}, 'Cards'), count),
    search,
    tagBar,
    list);
  await refresh();
  // What to find in ctx.kept next time (the router asks for it when the page is left, and also
  // puts back the scroll position). search.value, not `query`: text typed in the last 150 ms has not reached `query` yet.
  ctx.keep(() => ({ query: search.value, tag }));
}
