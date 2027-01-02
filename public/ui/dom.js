// Building the page without a framework. Everything on screen is made by h().

export const $ = (selector) => document.querySelector(selector);

/**
 * Builds one element:  h('button', { class: 'btn', onclick: save }, 'Save')
 *   tag       the HTML tag name
 *   attrs     attributes; a name starting with "on" is an event listener; null/false values are skipped
 *   children  elements or text; arrays are flattened and null/false are skipped, so a view can write
 *             `condition ? h(...) : null` or `list.map(...)` straight in the argument list
 * Text is always added as text, never as HTML, so data from the server cannot inject markup.
 * Chinese in a text is marked as Chinese (see `marked` below).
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

// A run of Chinese: characters, with the Chinese punctuation between and after them. (The brackets make split() keep the runs.)
const HAN_RUN = /(\p{Script=Han}[\p{Script=Han}，。！？、；：“”‘’（）《》…—·]*)/u;

/**
 * One child, ready to go into `el`. A text with Chinese in it ("tag: 静夜思", a meaning that says "see 大学")
 * comes back in pieces, each run of Chinese in a <span lang="zh-Hans">. The mark is what makes a screen reader
 * say it in Chinese, and the browser draw it with Chinese shapes and not Japanese ones. Done here, once, it
 * holds for every text on every page. Left as it is: text in an element that is marked itself (lang: 'zh-Hans',
 * for what is Chinese through and through), and in an <option>, which can hold nothing but text.
 */
function marked(el, child) {
  if (typeof child !== 'string' || el.lang || el.tagName === 'OPTION' || !HAN_RUN.test(child)) return child;
  return child.split(HAN_RUN).filter(Boolean).map((piece) => {
    if (!HAN_RUN.test(piece)) return piece;
    const span = document.createElement('span');
    span.lang = 'zh-Hans';
    span.textContent = piece;
    return span;
  });
}

const usable = (el, children) => children.flat(Infinity).filter((c) => c != null && c !== false).flatMap((c) => marked(el, c));

/** Replaces everything inside `el` with the given children (same child rules as h). */
export const fill = (el, ...children) => el.replaceChildren(...usable(el, children));

/** Appends children to `el` (same child rules as h). */
export const add = (el, ...children) => el.append(...usable(el, children));
