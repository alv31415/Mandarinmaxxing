// The look (public/theme.js): what is remembered, what is applied, and that a colour of yours is used as given.
// The file is a plain script for a browser, so it is run here inside a small pretend one (node:vm).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SCRIPT = readFileSync(new URL('../public/theme.js', import.meta.url), 'utf8');
const CSS = readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');

/** Runs theme.js in a pretend browser that remembers `stored`. Returns what it did. */
function open(stored = {}, { dark = false } = {}) {
  const style = {}, dataset = {}, system = { matches: dark, addEventListener: (_, fn) => { system.changed = fn; } };
  const page = {
    document: { documentElement: { dataset, style: { setProperty: (k, v) => { style[k] = v; }, removeProperty: (k) => { delete style[k]; } } } },
    localStorage: { getItem: (k) => stored[k] ?? null, setItem: (k, v) => { stored[k] = v; } },
    matchMedia: () => system, addEventListener: () => {},
  };
  page.window = page;
  vm.runInNewContext(SCRIPT, page);
  return { theme: page.theme, style, dataset, stored, system };
}

test('with nothing chosen, the look follows the computer and no colour is overridden', () => {
  const { theme, style, dataset } = open({}, { dark: true });
  assert.deepEqual([dataset.theme, dataset.set, theme.look(), Object.keys(style)], ['auto', 'paper', 'dark', []]);
});

test('any colour is used exactly as chosen, and is still there next time', () => {
  const first = open();
  first.theme.setOwn('bg', '#ffff00');
  first.theme.setOwn('ink', '#ffff01');      // nearly the same: unreadable, and your choice
  first.theme.setOwn('t3', '#123456');
  first.theme.setSet('ocean');
  const { style, dataset, theme } = open(first.stored);
  assert.deepEqual([style['--bg'], style['--ink'], style['--t3'], dataset.set], ['#ffff00', '#ffff01', '#123456', 'ocean']);
  assert.match(style['--muted'], /color-mix/);  // follows the text and background you chose …
  theme.setOwn('muted', '#00ff00');
  assert.equal(style['--muted'], '#00ff00');    // … until you choose it too
  theme.setOwn('t3', null);
  assert.equal(style['--t3'], undefined);
  theme.clearOwn();
  assert.deepEqual(style, {});
});

test('boxes follow your background and text, so that text in a box can be read', () => {
  const { theme, style } = open();
  theme.setOwn('accent', '#ffee00');
  assert.equal(style['--surface'], undefined); // the set's boxes fit the set's background
  theme.setOwn('bg', '#000000');
  theme.setOwn('ink', '#ffffff');
  assert.match(style['--surface'], /color-mix.*--ink.*--bg/);
  theme.setOwn('surface', '#333333');
  assert.equal(style['--surface'], '#333333');
});

test('light and dark keep their own colours, also when the computer changes by itself', () => {
  const { theme, style, system } = open();
  theme.setOwn('accent', '#ffee00');
  assert.equal(style['--accent-ink'], '#0d0d0c'); // black text on yellow
  system.matches = true; system.changed();
  assert.deepEqual(style, {});
  theme.setOwn('accent', '#000080');
  assert.equal(style['--accent-ink'], '#ffffff'); // white on navy
  theme.setMode('light');
  assert.equal(style['--accent'], '#ffee00');
});

test('what is remembered is checked: nonsense is ignored and nothing breaks', () => {
  for (const themeOwn of ['{', 'null', '5', '{"light":{"bg":"red;x","--x":"#ffffff","ink":7}}']) {
    assert.deepEqual(open({ themeMode: 'purple', themeSet: 'x', themeOwn }).style, {}, themeOwn);
  }
});

test('every set and every colour that can be chosen exists in the stylesheet', () => {
  const { theme } = open();
  for (const [id] of theme.SETS) assert.ok(CSS.includes(`[data-set="${id}"]`), id);
  for (const [name] of [...theme.COLOURS, ...theme.TONES]) assert.ok(CSS.includes(`--${name}: light-dark(`), name);
});

test('in every set, light and dark, the words on a coloured button and the words in that colour are easy to read', () => {
  // How far apart two colours are for the eye, from 1 (the same) to 21 (black on white). Small text needs 4.5
  // (WCAG, level AA). The blue of the first set was once 4.1 under white: its buttons were the hardest words to read.
  const light = (hex) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (one, other) => { const [a, b] = [light(one), light(other)].sort((x, y) => y - x); return (a + 0.05) / (b + 0.05); };
  // each set is one block of the stylesheet; a variable holds a pair, light-dark(#light, #dark)
  const sets = [...CSS.matchAll(/\[data-set="(\w+)"\] \{([^}]*)\}/g)];
  assert.equal(sets.length, open().theme.SETS.length);
  for (const [, id, block] of sets) {
    const pair = (name) => block.match(new RegExp(`--${name}: light-dark\\((#\\w{6}), (#\\w{6})\\)`)).slice(1);
    const [bg, accent, ink] = [pair('bg'), pair('accent'), pair('accent-ink')];
    for (const [i, mode] of [[0, 'light'], [1, 'dark']]) {
      assert.ok(contrast(ink[i], accent[i]) >= 4.5, `${id}, ${mode}: the words on a button (${contrast(ink[i], accent[i]).toFixed(2)})`);
      assert.ok(contrast(accent[i], bg[i]) >= 4.5, `${id}, ${mode}: words in the accent colour (${contrast(accent[i], bg[i]).toFixed(2)})`);
    }
  }
});

test('a tone colour is only a tone colour: right, nearly right and flags have colours of their own', () => {
  // Choosing another colour for the third tone must not change the colour of a correct answer. So outside the
  // variables themselves, --t1 to --t5 may be used by the tone classes (.t1 to .t5) and by nothing else.
  const uses = CSS.split('\n').filter((line) => /var\(--t[1-5]\)/.test(line));
  assert.equal(uses.length, 1, uses.join('\n'));
  assert.match(uses[0], /^\.tones \.t1 \{ color: var\(--t1\); \}/);
  for (const name of ['ok', 'warn', 'danger']) assert.ok(CSS.includes(`--${name}: light-dark(`), name);
  const { theme, style } = open();
  theme.setOwn('ok', '#123456'); theme.setOwn('danger', '#123456'); // not among the colours that can be chosen
  assert.deepEqual(style, {});
});

test('every colour or size the pages use by name is defined in the stylesheet', () => {
  // A misspelt name, such as var(--text), is no error to a browser: it falls back to some other value, and the page looks nearly right.
  const defined = new Set([...CSS.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
  const folder = fileURLToPath(new URL('../public/', import.meta.url));
  for (const file of globSync('**/*.{css,js,html}', { cwd: folder })) {
    for (const [, name] of readFileSync(folder + file, 'utf8').matchAll(/var\((--[\w-]+)\s*[,)]/g)) assert.ok(defined.has(name), `${file} uses ${name}`);
  }
});
