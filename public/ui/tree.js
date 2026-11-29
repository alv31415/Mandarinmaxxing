// The breakdown tree (phrase -> words -> characters -> components). Clicking something in it
// opens the side panel (panel.js).
import { h } from './dom.js';
import { openPanel } from './panel.js';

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
