// The side panel: opens when you click something in a breakdown tree, and shows what it is, where
// you have met it, and words that use it. Adding a card and opening one of your cards also happen
// here, so that the page behind (a review in progress, say) is left as it is.
import { $, h, add, fill } from './dom.js';
import { api, apiOrNull } from './api.js';
import { session, zh, problem, plural, askAi } from './common.js';
import { cardEditor, memoryTable } from './card-editor.js';
import { cardForm } from './card-form.js';
import { speakButton } from './speak.js';
import { examplesBox } from './examples.js';
import { compareBox } from './compare.js';
import { opinionBar, undoRewrite } from './opinion.js';
import { HAN, cardKey } from '../shared/pinyin.js';
import { latestOnly } from '../shared/latest-only.js';
import { IN_YOUR_CARDS, aiFailed, gone } from '../shared/messages.js';

/**
 * "Why it is built this way": shows the dictionary's short answer at once, and the AI's fuller
 * sentence in its place when there is one. A sentence the AI wrote before is saved on the server and
 * shown straight away, at no cost. For anything not asked about yet, the setting "autoWhy" decides:
 *   on   the AI is asked as soon as the panel opens (one small paid request per new character or word)
 *   off  a button asks, so that nothing is spent just by looking around
 * Under the AI's sentence you can say whether it helped, and have it written again.
 */
function whyBox(text, offline) {
  const body = h('p', { class: 'why-text' }, offline || (session.ai ? '…' : ''));
  const opinion = h('div');
  const box = h('div', { class: 'why', hidden: !offline && !session.ai },
    h('div', { class: 'why-label' }, 'Why it’s built this way'), body, opinion);
  // shows an answer; only the AI's can be judged (the dictionary's is not written to anyone's taste)
  const show = (r) => {
    fill(body, r.why);
    fill(opinion, ...(r.source !== 'ai' ? [] : [opinionBar({
      kind: 'why', text: r.why, context: text,
      rewrite: async (another) => {
        const next = await api('POST', '/why/rewrite', { text, current: r.why, again: another });
        if (next.source === 'ai') show(next); else problem(next.aiError || aiFailed(session.aiName));
      },
      // a rewrite just made: the one it replaced can be put back, and is then what is asked for again
      undo: r.undo ? async () => { await undoRewrite(r.undo); show(await api('GET', '/why?text=' + encodeURIComponent(text))); } : null,
    })]));
  };
  if (session.ai) {
    const path = '/why?text=' + encodeURIComponent(text);
    // nothing to show at all; called with the error when a request failed, which goes to the console
    const giveUp = (e) => { if (e) console.error(e); if (!offline) box.hidden = true; };
    const askButton = h('button', { class: 'btn quiet small', onclick: (e) => askAi(e.target, async () => {
      const r = await api('GET', path);
      if (r.source === 'ai') show(r); else problem(r.aiError || aiFailed(session.aiName));
    }).catch((err) => problem(err.message)) }, `Ask ${session.aiName} why`);
    /** The dictionary's answer (or nothing) with the button under it. */
    const offerButton = (why = offline) => {
      fill(body, why || '');
      box.hidden = false;
      fill(opinion, askButton);
    };
    if (session.settings.autoWhy) {
      // Asked at once. If that fails (no connection, a bad key), the button takes its place, and
      // pressing it says what went wrong; a failure with nothing on screen would look like no AI at all.
      api('GET', path).then((r) => {
        if (r.source === 'ai') show(r); else offerButton(r.why);
      }, (e) => { console.error(e); offerButton(); });
    } else {
      api('GET', path + '&ai=saved').then((r) => {
        if (r.source === 'ai') show(r); // explained before: shown at once
        else offerButton(r.why);
      }, giveUp);
    }
  }
  return box;
}

const panel = $('#panel');
const beginPanel = latestOnly(); // only the newest thing clicked may fill the panel

// ---------- the panel and the keyboard ----------
// Asked for with Enter on a button you reached with Tab, the panel takes the keyboard: the next Tab is then inside
// it, and not wherever the page happens to go on. It keeps the keyboard for as long as keys are what you use in
// it, and closing it gives the keyboard back to that button. Asked for with the mouse, or clicked in, the panel
// leaves the keyboard alone: on Review, space and 1 to 4 must go on grading.
let keyLast = false; // was the last thing used a key (true) or the mouse (false)?
// The `true` at the end: told on the way down to the element, so before the click or key press asks for the panel.
document.addEventListener('mousedown', () => { keyLast = false; }, true);
document.addEventListener('keydown', () => { keyLast = true; }, true);

/**
 * Where the panel is being asked for from, if a key did the asking: a button of the page, or anything in the
 * panel itself (Enter in one of its boxes saves, and shows the panel again). null after a click, and for a
 * shortcut of the page, when no button has the keyboard. To be asked first thing, before anything is waited for.
 */
function keyedFrom() {
  if (!keyLast) return null;
  const at = document.activeElement;
  return panel.contains(at) ? at : at?.closest('button, a, [role="button"]') ?? null;
}

// The button of the page that the panel was asked for from with a key. While there is one, the panel has the
// keyboard, and closing goes back to it.
let opener = null;

/**
 * Shows the panel with `children` in it: the one way anything gets into the panel.
 * `from`: what keyedFrom() said when the panel was asked for.
 */
function showPanel(from, ...children) {
  // A key on a button of the page: the panel has the keyboard from now on. A key inside the panel: nothing
  // changes. The mouse (null): it no longer has.
  if (!(from && panel.contains(from))) opener = from;
  panel.hidden = false;
  // fill(), never the browser's own function for this: that one writes the word "null" for a part that is absent (test/page.test.js keeps it out)
  fill(panel, children);
  if (opener) panel.querySelector('button').focus(); // the first button is Close
}

export function closePanel() {
  beginPanel(); // anything still loading for the panel is now out of date
  // back to where the keyboard came from, if it is still in the panel and that button is still on the page
  if (opener?.isConnected && panel.contains(document.activeElement)) opener.focus();
  opener = null;
  panel.hidden = true;
  fill(panel);
}

/** The top line of the panel: what is being shown, and the Close button. */
const panelHeader = (label) => h('div', { class: 'row spread' },
  h('span', { class: 'muted small' }, label),
  h('button', { class: 'btn quiet', onclick: closePanel }, 'Close'));

/** Opens the panel for a tree node, or for anything shaped like one: { text, type }. */
export async function openPanel(node) {
  const stillLatest = beginPanel();
  const text = node.text;
  showPanel(keyedFrom(), panelHeader(node.type === 'char' ? 'character' : node.type));

  // Adding or opening a card happens here in the panel, so the page behind it (a review in
  // progress, say) is left alone. Afterwards the panel shows this same item again.
  const back = () => openPanel(node);
  // A word's buttons are chosen from node.noteId, which was read when the tree was drawn. If the
  // card added (or deleted) is this very item, bring that up to date, or the panel would go on
  // offering "Add as card" for a card you now have.
  const added = (note) => {
    if (cardKey(note.hanzi) === cardKey(text)) node.noteId = note.id;
    back();
  };
  const addHere = (hanzi) => showAddForm(hanzi, { onSaved: added, onCancel: back });
  const forget = (noteId) => { if (node.noteId === noteId) node.noteId = null; };
  const addButton = (hanzi) => h('button', { class: 'btn', onclick: () => addHere(hanzi) }, 'Add as card');
  const openCard = (noteId) => h('button', { class: 'btn', onclick: () => openCardPanel(noteId, { back, onDeleted: forget }) }, 'Open card');

  if ([...text].length > 1) { // a word or phrase: everything needed is already in the node
    add(panel,
      h('div', { class: 'glyph' }, zh(text, node.pinyin || ''), speakButton(text)),
      h('p', {}, node.gloss || ''),
      whyBox(text, ''),
      h('div', { class: 'row' }, node.noteId ? openCard(node.noteId) : addButton(text)));
    return;
  }

  // a single character or component: ask the server for the details
  const d = await api('GET', '/char/' + encodeURIComponent(text));
  if (!stillLatest()) return; // something else was clicked, or the panel was closed, while this loaded
  const noMeaning = h('span', { class: 'muted' }, 'A building block with no meaning of its own.');
  const canBeCard = HAN.test(text) && d.definition;
  add(panel,
    h('div', { class: 'glyph', lang: 'zh-Hans' }, text, HAN.test(text) ? speakButton(text) : null),
    h('p', {}, h('b', {}, d.pinyin.join(', ')), d.pinyin.length ? ' · ' : '', d.definition || noMeaning),
    // a small word of grammar: what it does when it stands by itself in a sentence, which the line above (the character's own meaning) often hides
    d.asWord?.length ? h('p', { class: 'asword' }, h('span', { class: 'muted small' }, 'By itself in a sentence: '),
      d.asWord.map((r, i) => [i ? ' · ' : '', h('b', {}, r.pinyin), ' ', r.meaning])) : null,
    whyBox(text, d.why),
    h('div', { class: 'row' }, d.noteId ? openCard(d.noteId) : canBeCard ? addButton(text) : null),
    d.notes.length ? [
      h('h2', {}, `In ${d.notes.length} of your cards`),
      h('div', { class: 'pills' }, d.notes.map((n) =>
        h('button', { class: 'pill', lang: 'zh-Hans', title: n.english, onclick: () => openCardPanel(n.id, { back, onDeleted: forget }) }, n.hanzi))),
    ] : null,
    d.inChars.length ? [
      h('h2', {}, `Inside ${plural(d.inChars.length, 'character')} you know`),
      h('div', { class: 'pills' }, d.inChars.map((c) =>
        h('button', { class: 'pill', lang: 'zh-Hans', onclick: () => openPanel({ text: c, type: 'char' }) }, c))),
    ] : null,
    d.words.length ? [
      h('h2', {}, 'Common words with it'),
      d.words.map((w) => h('div', { class: 'wordrow' },
        h('span', { class: 'zh', lang: 'zh-Hans' }, w.simp),
        h('span', { class: 'muted' }, `${w.pinyin} · ${w.meaning}`),
        w.known
          ? h('span', { class: 'chip' }, IN_YOUR_CARDS)
          : h('button', { class: 'btn quiet', title: 'Add', onclick: () => addHere(w.simp) }, '+'))),
    ] : null);
}

/** Replaces the panel's content with the form for adding `hanzi`. onSaved gets the new card; onCancel redraws what was there before. */
async function showAddForm(hanzi, { onSaved, onCancel }) {
  const stillLatest = beginPanel();
  const from = keyedFrom();
  const form = await cardForm({ text: hanzi, onSaved, onCancel });
  if (!stillLatest()) return;
  showPanel(from, panelHeader('new card'),
    form.el);
  form.focus();
}

/**
 * Shows one of your cards in the panel: how well you remember it, and the form to edit it.
 *   back   what Save and Cancel return to; by default the panel closes
 *   focus  true to put the cursor in the form straight away (the Edit button on the Review page)
 *   onDeleted  called with the card's id if it is deleted here
 */
export async function openCardPanel(noteId, { back = closePanel, focus = false, onDeleted = () => {} } = {}) {
  const stillLatest = beginPanel();
  const from = keyedFrom();
  const data = await apiOrNull('/notes/' + noteId);
  if (!data) {
    if (stillLatest()) problem(gone('card'));
    return;
  }
  const { note, examples, lookalikes } = data;
  // After a delete there is nothing to go back to: the item behind may be the deleted card itself.
  const editor = await cardEditor({ note, onSaved: back, onCancel: back, onDeleted: () => { onDeleted(note.id); closePanel(); } });
  if (!stillLatest()) return;
  showPanel(from,
    panelHeader('your card'),
    h('div', { class: 'glyph' }, zh(note.hanzi, note.pinyin), speakButton(note.hanzi)),
    h('p', {}, note.english),
    lookalikes.length ? compareBox({ hanzi: note.hanzi }, lookalikes) : null,
    examplesBox(note, examples),
    h('h2', {}, 'Memory'),
    memoryTable(note),
    h('h2', {}, 'Edit'),
    editor.el,
    h('p', { class: 'mt20' },
      h('a', { class: 'muted small', href: '#/note/' + note.id, onclick: closePanel }, 'Open the full page (leaves this one) →')));
  if (focus) editor.focus();
}
