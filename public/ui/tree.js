// The breakdown tree (phrase -> words -> characters -> components). Clicking something in it
// opens the side panel (panel.js).
import { h, fill } from './dom.js';
import { session, pickChip } from './common.js';
import { openPanel } from './panel.js';
import { DEPTHS, newTreeState, isOpen, toggle, setDepth } from '../shared/tree-depth.js';
import { IN_YOUR_CARDS } from '../shared/messages.js';

/**
 * Draws a tree returned by breakdown() in lib/breakdown.js.
 *
 * How deep it opens comes from the "breakdown depth" setting. Above the tree are three buttons to
 * change the depth of the whole tree, and under every node that has parts is a small + or − to open
 * or close just that node. Pass `state` (from newTreeState) to make the tree remember what was
 * opened when it is drawn again; without it every drawing starts from the setting.
 */
export function treeView(tree, state = newTreeState(session.settings.breakdownDepth)) {
  const box = h('div');

  const nodeEl = (node, path) => {
    // "seen" = you already have it in your cards (solid outline); otherwise it is new to you (dashed)
    const seen = node.type === 'component' ? node.seen + node.inChars > 0 : node.seen > 0 || node.noteId;
    const select = (e) => {
      document.querySelectorAll('.node.sel').forEach((el) => el.classList.remove('sel'));
      e.currentTarget.classList.add('sel');
      openPanel(node);
    };
    const gloss = node.type === 'component' ? node.gloss?.split(/[;,]/)[0] : node.gloss; // components: first meaning only
    const button = h('button', { class: `node ${node.type} ${seen ? '' : 'unseen'}`, onclick: select },
      h('span', { class: 'g', lang: 'zh-Hans' }, node.text),
      node.pinyin && h('span', { class: 'p' }, node.pinyin),
      gloss && h('span', { class: 'd' }, gloss),
      node.role && h('span', { class: 'r' }, node.role));

    const hasParts = node.children?.length > 0;
    const open = isOpen(state, node, path);
    const fold = !hasParts ? null : h('button', {
      class: 'fold', 'aria-expanded': String(open), // tells a screen reader whether the parts are showing
      title: open ? `Hide the parts of ${node.text}` : `Show the parts of ${node.text}`,
      onclick: () => { toggle(state, node, path); draw(); },
    }, open ? '−' : '+');
    const parts = open ? h('ul', {}, node.children.map((child, i) => nodeEl(child, `${path}.${i}`))) : null;
    return h('li', {}, button, fold, parts);
  };

  const depthButton = ([depth, label]) => pickChip(state.depth === depth, label, { onclick: () => { setDepth(state, depth); draw(); } });

  function draw() {
    // A phrase is drawn as a row of small trees (one per word) that wraps, instead of one very wide tree.
    const roots = tree.type === 'phrase' ? tree.children : [tree];
    fill(box,
      h('div', { class: 'depth' }, h('span', {}, 'Show down to'), DEPTHS.map(depthButton)),
      h('div', { class: 'forest' },
        roots.map((root, i) => h('div', { class: 'treewrap' }, h('ul', { class: 'tree' }, nodeEl(root, String(i)))))),
      h('div', { class: 'legend' },
        h('span', {}, h('i'), IN_YOUR_CARDS),
        h('span', {}, h('i', { class: 'dash' }), 'new to you'),
        h('span', {}, 'Click a word for details, or + and − to show and hide its parts.')));
  }
  draw();
  return box;
}
