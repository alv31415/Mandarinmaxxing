// The tag picker used when adding and editing a card.
import { h, fill } from './dom.js';
import { isSubmitEnter } from '../shared/keys.js';

/**
 * A row of tag chips you can switch on and off, plus a box to type a new tag.
 *   selected  names of the tags the card has now
 *   all       every tag that exists, as returned by GET /api/tags
 * Returns { el, get() }: put `el` on the page, call get() for the chosen names when saving.
 */
export function tagEditor(selected = [], all = []) {
  const chosen = new Set(selected);
  const names = [...new Set([...all.map((t) => t.name), ...selected])];
  const box = h('div', { class: 'tags' });

  const addTyped = (e) => {
    if (!isSubmitEnter(e)) return; // a tag can be typed in Chinese: the Enter that confirms the characters must not add it
    e.preventDefault();
    const name = input.value.replace(/[,\s]+/g, ' ').trim();
    input.value = '';
    if (!name) return;
    // reuse an existing tag whatever the capitals, as the server would
    const existing = names.find((n) => n.toLowerCase() === name.toLowerCase());
    if (!existing) names.push(name);
    chosen.add(existing || name);
    draw();
    input.focus();
  };
  const input = h('input', { type: 'text', class: 'newtag', placeholder: 'New tag, then Enter', maxlength: 40, onkeydown: addTyped });

  const toggle = (name) => {
    if (chosen.has(name)) chosen.delete(name); else chosen.add(name);
    draw();
  };
  function draw() {
    const chips = names.map((name) =>
      h('button', { type: 'button', class: 'chip pick' + (chosen.has(name) ? ' on' : ''), onclick: () => toggle(name) }, name));
    fill(box, chips, input);
  }
  draw();
  return { el: box, get: () => [...chosen] };
}
