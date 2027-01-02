// The tag picker used when adding and editing a card.
import { h, fill } from './dom.js';
import { pickChip } from './common.js';
import { isSubmitEnter } from '../shared/keys.js';

/**
 * A row of tag chips you can switch on and off, plus a box to type a new tag.
 *   selected  names of the tags the card has now
 *   all       every tag that exists, as returned by GET /api/tags
 * Returns { el, get() }: put `el` on the page, call get() for the chosen names when saving
 * (a name still in the box, not yet confirmed with Enter, is included).
 */
export function tagEditor(selected = [], all = []) {
  const chosen = new Set(selected);
  const names = [...new Set([...all.map((t) => t.name), ...selected])];
  const box = h('div', { class: 'tags' });

  /** Turns what is in the box into a chosen tag. Returns false if the box was empty. */
  const takeTyped = () => {
    const name = input.value.replace(/[,\s]+/g, ' ').trim();
    input.value = '';
    if (!name) return false;
    // reuse an existing tag whatever the capitals, as the server would
    const existing = names.find((n) => n.toLowerCase() === name.toLowerCase());
    if (!existing) names.push(name);
    chosen.add(existing || name);
    return true;
  };
  const addTyped = (e) => {
    if (!isSubmitEnter(e)) return; // a tag can be typed in Chinese: the Enter that confirms the characters must not add it
    e.preventDefault();
    if (!takeTyped()) return;
    draw();
    input.focus();
  };
  const input = h('input', { type: 'text', class: 'newtag', 'aria-label': 'New tag', placeholder: 'New tag, then Enter', maxlength: 40, onkeydown: addTyped });

  const toggle = (name) => {
    if (chosen.has(name)) chosen.delete(name); else chosen.add(name);
    draw();
  };
  function draw() {
    const chips = names.map((name) =>
      pickChip(chosen.has(name), name, { type: 'button', onclick: () => toggle(name) }));
    fill(box, chips, input);
  }
  draw();
  // get() is called when the card is saved. A tag typed but not confirmed with Enter counts too:
  // pressing Save straight after typing it is the natural thing to do.
  return { el: box, get: () => { if (takeTyped()) draw(); return [...chosen]; } };
}
