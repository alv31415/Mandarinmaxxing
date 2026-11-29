// The Add page: type Chinese, watch the breakdown appear, save it as a card.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, formValues } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { tagEditor } from '../ui/tags.js';
import { HAN } from '../shared/pinyin.js';
import { latestOnly } from '../shared/review-logic.js';

export async function addView(ctx) {
  const fields = {
    hanzi: h('input', {
      type: 'text', class: 'zh', placeholder: '输入中文…', style: 'font-size:24px', autofocus: true,
      value: ctx.params.get('text') || '', // filled in when arriving from "Add as card" or "Look"
    }),
    pinyin: h('input', { type: 'text' }),
    english: h('input', { type: 'text' }),
    notes: h('textarea', { rows: 2 }),
  };
  const tags = tagEditor([], await api('GET', '/tags'));
  const treeBox = h('div');
  const status = h('span', { class: 'muted small' });
  const draftButton = h('button', { class: 'btn', onclick: draft }, 'Draft with Claude');
  const saveButton = h('button', { class: 'btn primary', onclick: save }, 'Save card');

  // Pinyin and English are filled in automatically while you type the Chinese, but only until you
  // edit them yourself: `edited` remembers which of the two you have touched.
  let edited = { pinyin: false, english: false };
  fields.pinyin.oninput = () => { edited.pinyin = true; };
  fields.english.oninput = () => { edited.english = true; };

  const beginLookup = latestOnly(); // if you keep typing, only the newest lookup may update the page

  async function lookUp() {
    const text = fields.hanzi.value.trim();
    const stillLatest = beginLookup();
    if (![...text].some((c) => HAN.test(c))) {
      fill(treeBox);
      status.textContent = '';
      return;
    }
    const r = await api('GET', '/breakdown?text=' + encodeURIComponent(text)).catch(() => null);
    if (!r || !stillLatest()) return;
    if (!edited.pinyin) fields.pinyin.value = r.pinyin;
    if (!edited.english) fields.english.value = r.english;
    if (r.noteId) status.textContent = 'You already have this card.';
    else if (r.exact) status.textContent = 'Filled from the dictionary.';
    else status.textContent = 'Dictionary guess, word by word — check it or ask Claude.';
    saveButton.disabled = Boolean(r.noteId);
    fill(treeBox, h('h2', {}, 'Breakdown'), treeView(r.tree));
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

  async function save() {
    let note;
    try {
      note = await api('POST', '/notes', { ...formValues(fields), tags: tags.get() });
    } catch (e) {
      toast(e.message);
      return;
    }
    toast(`Added ${note.hanzi}`);
    // Clear the text for the next card, but keep the chosen tags: adding a run of "colours" cards
    // then needs the tag picked only once.
    for (const el of Object.values(fields)) el.value = '';
    edited = { pinyin: false, english: false };
    fill(treeBox);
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

  fill(ctx.page,
    h('h1', {}, 'Add a phrase'),
    h('p', { class: 'muted' }, 'Type or paste Chinese. You will see what it is made of and which parts you already know.'),
    fields.hanzi,
    h('label', {}, 'Pinyin'), fields.pinyin,
    h('label', {}, 'English'), fields.english,
    h('label', {}, 'Notes (optional)'), fields.notes,
    h('label', {}, 'Tags (optional)'), tags.el,
    h('div', { class: 'row', style: 'margin-top:16px' }, saveButton, session.ai ? draftButton : null, status),
    treeBox);
  if (fields.hanzi.value) lookUp();
}
