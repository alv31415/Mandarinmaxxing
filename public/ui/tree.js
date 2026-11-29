// The breakdown tree (phrase -> words -> characters -> components) and the side panel that opens
// when you click something in it.
import { $, h, add } from './dom.js';
import { api } from './api.js';
import { session, zh, goAdd } from './common.js';
import { HAN } from '../shared/pinyin.js';
import { latestOnly } from '../shared/latest-only.js';

/** Draws a tree returned by breakdown() in lib/hanzi.js. */
export function treeView(tree) {
  const nodeEl = (node) => {
    // "seen" = you already have it in your cards (solid outline); otherwise it is new to you (dashed)
    const seen = node.type === 'component' ? node.seen + node.inChars > 0 : node.seen > 0 || node.noteId;
    const select = (e) => {
      document.querySelectorAll('.node.sel').forEach((el) => el.classList.remove('sel'));
      e.currentTarget.classList.add('sel');
      openPanel(node);
    };
    const gloss = node.type === 'component' ? node.gloss?.split(/[;,]/)[0] : node.gloss; // components: first meaning only
    const button = h('button', { class: `node ${node.type} ${seen ? '' : 'unseen'}`, onclick: select },
      h('span', { class: 'g' }, node.text),
      node.pinyin && h('span', { class: 'p' }, node.pinyin),
      gloss && h('span', { class: 'd' }, gloss),
      node.role && h('span', { class: 'r' }, node.role));
    return h('li', {}, button, node.children?.length ? h('ul', {}, node.children.map(nodeEl)) : null);
  };
  // A phrase is drawn as a row of small trees (one per word) that wraps, instead of one very wide tree.
  const roots = tree.type === 'phrase' ? tree.children : [tree];
  return h('div', {},
    h('div', { class: 'forest' },
      roots.map((root) => h('div', { class: 'treewrap' }, h('ul', { class: 'tree' }, nodeEl(root))))),
    h('div', { class: 'legend' },
      h('span', {}, h('i'), 'already in your cards'),
      h('span', {}, h('i', { class: 'dash' }), 'new to you'),
      h('span', {}, 'Click anything to look inside it.')));
}

/**
 * "Why it is built this way": shows the dictionary's short answer at once, then swaps in
 * Claude's fuller sentence when it arrives (cached on the server, so each item is asked once).
 */
function whyBox(text, offline) {
  const body = h('p', { class: 'why-text' }, offline || (session.ai ? '…' : ''));
  const box = h('div', { class: 'why', hidden: !offline && !session.ai },
    h('div', { class: 'why-label' }, 'Why it is built this way'), body);
  if (session.ai) {
    const giveUp = () => { if (!offline) box.hidden = true; }; // nothing to show at all
    api('GET', '/why?text=' + encodeURIComponent(text))
      .then((r) => { if (r.why) body.textContent = r.why; else giveUp(); })
      .catch(giveUp);
  }
  return box;
}

// ---------- side panel ----------
const panel = $('#panel');
const beginPanel = latestOnly(); // only the newest thing clicked may fill the panel

export function closePanel() {
  beginPanel(); // anything still loading for the panel is now out of date
  panel.hidden = true;
  panel.replaceChildren();
}

/** Opens the panel for a tree node, or for anything shaped like one: { text, type }. */
export async function openPanel(node) {
  const stillLatest = beginPanel();
  const text = node.text;
  panel.hidden = false;
  panel.replaceChildren(h('div', { class: 'row spread' },
    h('span', { class: 'muted small' }, node.type === 'char' ? 'character' : node.type),
    h('button', { class: 'btn quiet', onclick: closePanel }, 'Close')));

  const addButton = (hanzi) => h('button', { class: 'btn', onclick: () => { closePanel(); goAdd(hanzi); } }, 'Add as card');
  const openCard = (noteId) => h('a', { class: 'btn', href: '#/note/' + noteId, onclick: closePanel }, 'Open card');

  if ([...text].length > 1) { // a word or phrase: everything needed is already in the node
    add(panel,
      h('div', { class: 'glyph' }, zh(text, node.pinyin || '')),
      h('p', {}, node.gloss || ''),
      whyBox(text, ''),
      h('div', { class: 'row' }, node.noteId ? openCard(node.noteId) : addButton(text)));
    return;
  }

  // a single character or component: ask the server for the details
  const d = await api('GET', '/char/' + encodeURIComponent(text));
  if (!stillLatest()) return; // something else was clicked, or the panel was closed, while this loaded
  const noMeaning = h('span', { class: 'muted' }, 'A building block with no meaning of its own on record.');
  const canBeCard = HAN.test(text) && d.definition;
  add(panel,
    h('div', { class: 'glyph' }, text),
    h('p', {}, h('b', {}, d.pinyin.join(', ')), d.pinyin.length ? ' · ' : '', d.definition || noMeaning),
    whyBox(text, d.why),
    h('div', { class: 'row' }, d.noteId ? openCard(d.noteId) : canBeCard ? addButton(text) : null),
    d.notes.length ? [
      h('h2', {}, `In ${d.notes.length} of your cards`),
      h('div', { class: 'pills' }, d.notes.map((n) =>
        h('a', { class: 'pill', href: '#/note/' + n.id, title: n.english, onclick: closePanel }, n.hanzi))),
    ] : null,
    d.inChars.length ? [
      h('h2', {}, `Inside ${d.inChars.length} characters you know`),
      h('div', { class: 'pills' }, d.inChars.map((c) =>
        h('button', { class: 'pill', onclick: () => openPanel({ text: c, type: 'char' }) }, c))),
    ] : null,
    d.words.length ? [
      h('h2', {}, 'Common words with it'),
      d.words.map((w) => h('div', { class: 'wordrow' },
        h('span', { class: 'zh' }, w.simp),
        h('span', { class: 'muted' }, `${w.pinyin} · ${w.meaning}`),
        w.known
          ? h('span', { class: 'chip' }, 'have')
          : h('button', { class: 'btn quiet', title: 'Add', onclick: () => { closePanel(); goAdd(w.simp); } }, '+'))),
    ] : null);
}
