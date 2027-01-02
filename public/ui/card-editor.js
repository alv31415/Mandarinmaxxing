// Looking at and editing a card you already have. Like the add form (card-form.js), there is one
// editor and two places that show it: the card's own page, and the side panel when you press
// "Open card" or "Edit" while doing something else.
import { h } from './dom.js';
import { api } from './api.js';
import { session, toast, problem, fmtDue, directionLabel, formValues, saveOnEnter, escapeTo, deckChanged, labelled } from './common.js';
import { tagEditor } from './tags.js';
import { oneAtATime } from '../shared/one-at-a-time.js';

const STATE_NAMES = ['new', 'learning', 'review', 'relearning']; // cards.state 0-3

/** The table of how well you remember a card, one row per direction. `note` comes from GET /api/notes/:id. */
export function memoryTable(note) {
  const row = (c) => h('tr', {},
    h('td', {}, directionLabel(c.direction)),
    h('td', {}, STATE_NAMES[c.state]),
    h('td', {}, c.attempts),
    h('td', {}, c.failures),
    h('td', { 'data-tip': 'Days until you would have a 90% chance of recalling it' }, c.stability ? c.stability.toFixed(1) + ' d' : '—'),
    h('td', {}, c.state === 0 ? '—' : fmtDue(c.opens)));
  return h('table', { class: 'memory' },
    h('tr', {}, ['Direction', 'State', 'Attempts', 'Forgot', 'Stability', 'Next'].map((title) => h('th', {}, title))),
    note.cards.map(row));
}

/**
 * Builds the edit form for `note`.
 *   onSaved    called after saving
 *   onDeleted  called after the card was deleted
 *   onCancel   if given, a Cancel button is shown, and Escape cancels too
 *   extra      more buttons to put next to Save
 * Returns { el, focus() }: put `el` on the page.
 */
export async function cardEditor({ note, onSaved, onDeleted, onCancel = null, extra = null }) {
  const tags = tagEditor(note.tags, await api('GET', '/tags'));
  const fields = {
    hanzi: h('input', { type: 'text', value: note.hanzi, class: 'zh', lang: 'zh-Hans' }),
    pinyin: h('input', { type: 'text', value: note.pinyin }),
    english: h('input', { type: 'text', value: note.english }),
    notes: h('textarea', { rows: 2, value: note.notes }),
  };

  const saving = oneAtATime(); // so that pressing Enter twice cannot save twice
  async function save() {
    const saved = await saving.run(async () => {
      try {
        await api('PUT', '/notes/' + note.id, { ...formValues(fields), tags: tags.get() });
        return true;
      } catch (e) {
        problem(e.message); // e.g. "Another card already has that text."
        return false;
      }
    });
    if (!saved) return; // it failed, or this press was the second one and did nothing
    toast('Saved');
    deckChanged();
    onSaved();
  }

  async function remove() {
    if (!confirm(`Delete “${note.hanzi}” and its review history?`)) return;
    const deleted = await saving.run(async () => { await api('DELETE', '/notes/' + note.id); return true; });
    if (!deleted) return; // a save or another delete is on its way
    session.deckSize -= 1;
    toast(`Deleted ${note.hanzi}`);
    deckChanged();
    onDeleted();
  }

  saveOnEnter([fields.hanzi, fields.pinyin, fields.english], save);
  const el = h('div', { class: 'cardform' },
    labelled('Chinese', fields.hanzi),
    labelled('Pinyin (one syllable per character)', fields.pinyin),
    labelled('English', fields.english),
    labelled('Notes', fields.notes),
    h('label', {}, 'Tags (click to switch on or off; a card can have several)'), tags.el,
    h('div', { class: 'row spread mt16' },
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', onclick: save }, 'Save'),
        onCancel ? h('button', { class: 'btn', onclick: onCancel }, 'Cancel') : null,
        extra),
      h('button', { class: 'btn quiet danger', onclick: remove }, 'Delete')));
  if (onCancel) escapeTo(el, onCancel);

  return { el, focus: () => fields.english.focus() };
}
