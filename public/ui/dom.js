// Building the page without a framework. Everything on screen is made by h().

export const $ = (selector) => document.querySelector(selector);

/**
 * Builds one element:  h('button', { class: 'btn', onclick: save }, 'Save')
 *   tag       the HTML tag name
 *   attrs     attributes; a name starting with "on" is an event listener; null/false values are skipped
 *   children  elements or text; arrays are flattened and null/false are skipped, so a view can write
 *             `condition ? h(...) : null` or `list.map(...)` straight in the argument list
 * Text is always added as text, never as HTML, so data from the server cannot inject markup.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs || {})) {
    // spellcheck is the one attribute where false must be written out: leaving it off means "on"
    if (name === 'spellcheck') { el.setAttribute('spellcheck', String(Boolean(value))); continue; }
    if (value === false || value == null) continue;
    if (name.startsWith('on')) el.addEventListener(name.slice(2), value);
    else if (name === 'class') el.className = value;
    else if (name in el && name !== 'list') el[name] = value; // a property such as value, checked, hidden
    else el.setAttribute(name, value);                        // anything else, e.g. data-tip
  }
  add(el, children);
  return el;
}

const usable = (children) => children.flat(Infinity).filter((c) => c != null && c !== false);

/** Replaces everything inside `el` with the given children (same child rules as h). */
export const fill = (el, ...children) => el.replaceChildren(...usable(children));

/** Appends children to `el` (same child rules as h). */
export const add = (el, ...children) => el.append(...usable(children));
