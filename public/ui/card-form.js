// The form for adding a card. There is one form and two places that show it: the Add page, and the
// side panel when you press "Add as card" in a breakdown. Both call cardForm(), so a change made
// here appears in both.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast, problem, formValues, saveOnEnter, escapeTo, deckChanged, askAi, labelled } from './common.js';
import { tagEditor } from './tags.js';
import { compareBox } from './compare.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { HAN } from '../shared/pinyin.js';
import { latestOnly } from '../shared/latest-only.js';
import { HAVE_CARD } from '../shared/messages.js';
import { draftedBoxes } from '../shared/draft.js';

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
    hanzi: h('input', { type: 'text', class: 'zh entry', lang: 'zh-Hans', 'aria-label': 'Chinese', placeholder: '输入中文…', autofocus, value: text }),
    pinyin: h('input', { type: 'text' }),
    english: h('input', { type: 'text' }),
    notes: h('textarea', { rows: 2 }),
  };
  const tags = tagEditor([], await api('GET', '/tags'));
  const status = h('span', { class: 'muted small' });
  const similar = h('div'); // the cards you have that the typed text is easy to take for
  const draftButton = h('button', { class: 'btn', onclick: draft }, `Draft with ${session.aiName}`);
  const saveButton = h('button', { class: 'btn primary', onclick: save }, 'Save card');

  // Pinyin and English are filled in automatically while you type the Chinese, but only until you
  // edit them yourself: `edited` remembers which of the two you have touched.
  let edited = { pinyin: false, english: false };
  // The pinyin you type says which word you mean: 便宜 is "convenient" read biànyí and "cheap" read piányi. So while
  // the English is still the automatic one, it is looked up again for your pinyin (after a pause, as for the Chinese).
  fields.pinyin.oninput = () => {
    edited.pinyin = true;
    if (!edited.english) lookUpSoon();
  };
  fields.english.oninput = () => { edited.english = true; };

  const beginLookup = latestOnly(); // if you keep typing, only the newest lookup may update the form
  // True from the moment the Chinese changes until its lookup has answered. During that time the
  // pinyin and English on screen still belong to the text before (你's, while the box says 你好).
  let awaitingLookup = false;

  async function lookUp() {
    const typed = fields.hanzi.value.trim();
    const stillLatest = beginLookup();
    if (![...typed].some((c) => HAN.test(c))) {
      onBreakdown(null);
      status.textContent = '';
      fill(similar);
      saveButton.disabled = false;
      awaitingLookup = false;
      return;
    }
    const mine = edited.pinyin ? '&pinyin=' + encodeURIComponent(fields.pinyin.value.trim()) : ''; // your own pinyin, for the English to go by
    const r = await api('GET', '/breakdown?text=' + encodeURIComponent(typed) + mine).catch((e) => { console.error(e); return null; });
    if (!r || !stillLatest()) return;
    awaitingLookup = false;
    if (!edited.pinyin) fields.pinyin.value = r.pinyin;
    if (!edited.english) fields.english.value = r.english;
    if (r.noteId) status.textContent = HAVE_CARD;
    else if (r.exact) status.textContent = 'Filled from the dictionary.';
    else status.textContent = 'This is a guess from the dictionary, so check it.';
    saveButton.disabled = Boolean(r.noteId);
    fill(similar, ...(r.lookalikes.length
      ? [compareBox({ hanzi: r.text }, r.lookalikes, { title: 'Easy to mix up with a card you have' })] : []));
    onBreakdown(r.tree);
  }

  async function draft() {
    const hanzi = fields.hanzi.value.trim();
    if (!hanzi) return;
    await askAi(draftButton, async () => {
      const r = await api('POST', '/draft', { hanzi });
      if (fields.hanzi.value.trim() !== hanzi) return; // the Chinese was changed meanwhile: this draft is for other text
      const boxes = draftedBoxes(formValues(fields), r);
      // the AI failed, and your own wording was left alone: the dictionary had no empty box to fill
      const yours = (edited.pinyin || edited.english) && boxes.pinyin === fields.pinyin.value && boxes.english === fields.english.value;
      fields.pinyin.value = boxes.pinyin;
      fields.english.value = boxes.english;
      fields.notes.value = boxes.notes;
      if (r.source === 'ai') {
        edited = { pinyin: true, english: true }; // keep the draft even if the dictionary lookup returns later
        status.textContent = `Drafted by ${session.aiName} — edit freely.`;
      } else status.textContent = yours ? r.aiError : `${r.aiError} Used the dictionary.`;
    }).catch((e) => problem(e.message));
  }

  const saving = oneAtATime(); // so that pressing Enter twice cannot send the card twice
  async function save() {
    if (saveButton.disabled) return;
    // `note` stays empty if the save failed, or if this press was the second one and did nothing
    const note = await saving.run(async () => {
      const values = formValues(fields);
      // Saved before the lookup answered (a fast Enter): the automatic values are the previous
      // text's, so they are left out. The server fills an empty box from the dictionary itself, and
      // marks a translation it had to guess.
      if (awaitingLookup) for (const box of ['pinyin', 'english']) if (!edited[box]) values[box] = '';
      try { return await api('POST', '/notes', { ...values, tags: tags.get() }); } catch (e) { problem(e.message); return null; }
    });
    if (!note) return;
    toast(`Added ${note.hanzi}`);
    session.deckSize += 1;
    deckChanged(); // tell whichever page is on screen (Review recounts its "new" cards)
    if (onSaved) { onSaved(note); return; }
    // Clear the text for the next card, but keep the chosen tags: adding a run of "colours" cards
    // then needs the tag picked only once.
    beginLookup(); // a lookup still on its way was for the card just saved; it must not refill the boxes
    clearTimeout(timer);
    awaitingLookup = false;
    for (const el of Object.values(fields)) el.value = '';
    edited = { pinyin: false, english: false };
    onBreakdown(null);
    status.textContent = '';
    fill(similar);
    fields.hanzi.focus();
  }

  // Look up as you type, after a 200 ms pause. (A function written with the word `function` can be used above
  // the line it is written on, which is how the pinyin box further up calls this one.)
  let timer;
  function lookUpSoon() {
    awaitingLookup = true; // until the answer is in, a box you did not fill yourself is sent empty (see save)
    clearTimeout(timer);
    timer = setTimeout(lookUp, 200);
  }
  fields.hanzi.oninput = () => {
    edited = { pinyin: false, english: false }; // new text: the automatic values apply again
    lookUpSoon();
  };

  saveOnEnter([fields.hanzi, fields.pinyin, fields.english], save);

  const el = h('div', { class: 'cardform' },
    fields.hanzi,
    labelled('Pinyin', fields.pinyin),
    labelled('English', fields.english),
    labelled('Notes (optional)', fields.notes),
    h('label', {}, 'Tags (optional)'), tags.el,
    h('div', { class: 'row mt16' },
      saveButton,
      onCancel ? h('button', { class: 'btn', onclick: onCancel }, 'Cancel') : null,
      session.ai ? draftButton : null,
      status),
    similar);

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
