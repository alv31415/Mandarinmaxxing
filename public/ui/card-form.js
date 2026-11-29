// The form for adding a card. There is one form and two places that show it: the Add page, and the
// side panel when you press "Add as card" in a breakdown. Both call cardForm(), so a change made
// here appears in both.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast, formValues, saveOnEnter, escapeTo, deckChanged } from './common.js';
import { tagEditor } from './tags.js';
import { HAN } from '../shared/pinyin.js';
import { latestOnly } from '../shared/latest-only.js';

/**
 * Builds the form.
 *   text         Chinese to start with
 *   onBreakdown  called with the breakdown tree of what is typed (or null), for a page that draws it
 *   onSaved      called with the new card after saving. Without it the form empties itself, ready
 *                for the next card (what the Add page wants).
 *   onCancel     if given, a Cancel button is shown, and Escape cancels too
 *   autofocus    true on a page of its own: the router puts the cursor in the Chinese box
 * Returns { el, focus(), refresh() }: put `el` on the page.
 */
export async function cardForm({ text = '', onBreakdown = () => {}, onSaved = null, onCancel = null, autofocus = false } = {}) {
  const fields = {
    hanzi: h('input', { type: 'text', class: 'zh', placeholder: '输入中文…', style: 'font-size:24px', autofocus, value: text }),
    pinyin: h('input', { type: 'text' }),
    english: h('input', { type: 'text' }),
    notes: h('textarea', { rows: 2 }),
  };
  const tags = tagEditor([], await api('GET', '/tags'));
  const status = h('span', { class: 'muted small' });
  const draftButton = h('button', { class: 'btn', onclick: draft }, 'Draft with Claude');
  const saveButton = h('button', { class: 'btn primary', onclick: save }, 'Save card');

  // Pinyin and English are filled in automatically while you type the Chinese, but only until you
  // edit them yourself: `edited` remembers which of the two you have touched.
  let edited = { pinyin: false, english: false };
  fields.pinyin.oninput = () => { edited.pinyin = true; };
  fields.english.oninput = () => { edited.english = true; };

  const beginLookup = latestOnly(); // if you keep typing, only the newest lookup may update the form

  async function lookUp() {
    const typed = fields.hanzi.value.trim();
    const stillLatest = beginLookup();
    if (![...typed].some((c) => HAN.test(c))) {
      onBreakdown(null);
      status.textContent = '';
      saveButton.disabled = false;
      return;
    }
    const r = await api('GET', '/breakdown?text=' + encodeURIComponent(typed)).catch(() => null);
    if (!r || !stillLatest()) return;
    if (!edited.pinyin) fields.pinyin.value = r.pinyin;
    if (!edited.english) fields.english.value = r.english;
    if (r.noteId) status.textContent = 'You already have this card.';
    else if (r.exact) status.textContent = 'Filled from the dictionary.';
    else status.textContent = 'Dictionary guess, word by word — check it or ask Claude.';
    saveButton.disabled = Boolean(r.noteId);
    onBreakdown(r.tree);
  }

  async function draft() {
    const hanzi = fields.hanzi.value.trim();
    if (!hanzi) return;
    draftButton.disabled = true;
    draftButton.textContent = 'Asking Claude…';
    try {
      const r = await api('POST', '/draft', { hanzi });
      fields.pinyin.value = r.pinyin;
      fields.english.value = r.english + (r.literal ? ` (lit. ${r.literal})` : '');
      if (r.note && !fields.notes.value) fields.notes.value = r.note;
      edited = { pinyin: true, english: true }; // keep the draft even if the dictionary lookup returns later
      status.textContent = r.source === 'claude'
        ? 'Drafted by Claude — edit freely.'
        : `Claude unavailable (${r.aiError}); used the dictionary.`;
    } catch (e) {
      toast(e.message);
    } finally {
      draftButton.disabled = false;
      draftButton.textContent = 'Draft with Claude';
    }
  }

  let saving = false; // so that pressing Enter twice cannot send the card twice
  async function save() {
    if (saving || saveButton.disabled) return;
    saving = true;
    let note;
    try {
      note = await api('POST', '/notes', { ...formValues(fields), tags: tags.get() });
    } catch (e) {
      toast(e.message);
      return;
    } finally {
      saving = false;
    }
    toast(`Added ${note.hanzi}`);
    session.deckSize += 1;
    deckChanged(); // tell whichever page is on screen (Review recounts its "new" cards)
    if (onSaved) { onSaved(note); return; }
    // Clear the text for the next card, but keep the chosen tags: adding a run of "colours" cards
    // then needs the tag picked only once.
    beginLookup(); // a lookup still on its way was for the card just saved; it must not refill the boxes
    for (const el of Object.values(fields)) el.value = '';
    edited = { pinyin: false, english: false };
    onBreakdown(null);
    status.textContent = '';
    fields.hanzi.focus();
  }

  // Look up as you type, after a 200 ms pause.
  let timer;
  fields.hanzi.oninput = () => {
    edited = { pinyin: false, english: false }; // new text: the automatic values apply again
    clearTimeout(timer);
    timer = setTimeout(lookUp, 200);
  };

  saveOnEnter([fields.hanzi, fields.pinyin, fields.english], save);

  const el = h('div', { class: 'cardform' },
    fields.hanzi,
    h('label', {}, 'Pinyin'), fields.pinyin,
    h('label', {}, 'English'), fields.english,
    h('label', {}, 'Notes (optional)'), fields.notes,
    h('label', {}, 'Tags (optional)'), tags.el,
    h('div', { class: 'row', style: 'margin-top:16px' },
      saveButton,
      onCancel ? h('button', { class: 'btn', onclick: onCancel }, 'Cancel') : null,
      session.ai ? draftButton : null,
      status));

  if (onCancel) escapeTo(el, onCancel);

  if (fields.hanzi.value) lookUp();
  return {
    el,
    /** Puts the cursor where you most likely want to type: the Chinese if empty, otherwise the English. */
    focus: () => (fields.hanzi.value ? fields.english : fields.hanzi).focus(),
    /** Looks the typed text up again, for when the deck changed while the form was open. */
    refresh: lookUp,
  };
}
