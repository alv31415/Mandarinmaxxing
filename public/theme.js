// The look of the app: light or dark, a set of colours, and any colours of your own. Chosen in
// Settings (ui/look.js) and kept in this browser, not with your cards.
//
// This is a plain script, not a module: the browser runs it the moment it meets it in index.html, before
// anything is drawn, so the page never flashes in the wrong colours. (A module waits for the whole page.)
// It has no colours in it: they are all in style.css. It marks <html> with what was chosen, and
// style.css has a rule for each mark. Only your own colours are written onto <html> directly.
(() => {
  const root = document.documentElement;
  const MODES = ['auto', 'light', 'dark'];
  const SETS = [['paper', 'Paper'], ['ocean', 'Ocean'], ['forest', 'Forest'], ['lavender', 'Lavender'], ['sunset', 'Sunset']];
  // The colours you can choose yourself: the ones a set changes, and the five of the tones (the fifth is the
  // neutral tone). The names are those of the variables in style.css. The colours for right and wrong answers are not among them.
  const COLOURS = [['accent', 'Main colour'], ['bg', 'Background'], ['surface', 'Boxes'], ['ink', 'Text'], ['muted', 'Quieter text'], ['line', 'Lines']];
  const TONES = [['t1', '1st tone'], ['t2', '2nd tone'], ['t3', '3rd tone'], ['t4', '4th tone'], ['t5', 'Neutral tone']];
  const CHOOSABLE = [...COLOURS, ...TONES].map(([name]) => name);
  const isColour = (v) => /^#[0-9a-f]{6}$/i.test(v);
  const systemDark = matchMedia('(prefers-color-scheme: dark)');

  // What was chosen. Light and dark each have their own colours: a background good for one is wrong for the other.
  const chosen = { mode: 'auto', set: 'paper', own: { light: {}, dark: {} } };
  /** Reads what this browser remembers. Anything that is not one of the choices is ignored. */
  function read() {
    try {
      const mode = localStorage.getItem('themeMode'), set = localStorage.getItem('themeSet'), own = JSON.parse(localStorage.getItem('themeOwn')) || {};
      chosen.mode = MODES.includes(mode) ? mode : 'auto';
      chosen.set = SETS.some(([id]) => id === set) ? set : 'paper';
      for (const look of ['light', 'dark']) {
        chosen.own[look] = Object.fromEntries(CHOOSABLE.map((name) => [name, own[look]?.[name]]).filter(([, v]) => isColour(v)));
      }
    } catch { /* nothing readable is remembered: what is chosen now stays */ }
  }
  function write() {
    try {
      localStorage.setItem('themeMode', chosen.mode);
      localStorage.setItem('themeSet', chosen.set);
      localStorage.setItem('themeOwn', JSON.stringify(chosen.own));
    } catch { /* not remembered, but it holds for this visit */ }
  }

  /** Which of the two is showing now: 'light' or 'dark'. */
  const look = () => (chosen.mode === 'auto' ? (systemDark.matches ? 'dark' : 'light') : chosen.mode);

  /** Black or white, whichever is easier to read on this colour. (Eyes find green bright and blue dark, hence the weights.) */
  function textOn(colour) {
    const [r, g, b] = [1, 3, 5].map((i) => (parseInt(colour.slice(i, i + 2), 16) / 255) ** 2.2);
    const light = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return light > 0.18 ? '#0d0d0c' : '#ffffff';
  }

  function apply() {
    root.dataset.theme = chosen.mode; // becomes data-theme="…" on <html>
    root.dataset.set = chosen.set;
    const own = chosen.own[look()], values = { ...own };
    // The colours nobody chooses follow the ones you did: otherwise white text on a black background of
    // yours would keep the quiet grey made for a white one. Choosing one of them yourself goes before this.
    if (own.accent) Object.assign(values, { bar: own.accent, 'accent-ink': textOn(own.accent) });
    if (own.bg || own.ink) {
      const between = (share) => `color-mix(in srgb, var(--ink) ${share}%, var(--bg))`;
      values.muted ??= between(62);
      values.faint = between(40);
      values.line ??= between(14);
      values.surface ??= between(5);
    }
    for (const name of [...CHOOSABLE, 'bar', 'accent-ink', 'faint']) {
      if (values[name]) root.style.setProperty('--' + name, values[name]); else root.style.removeProperty('--' + name);
    }
  }
  const change = (work) => { work(); write(); apply(); };

  read();
  apply();
  systemDark.addEventListener('change', apply);                          // the computer went dark or light while the app is open
  addEventListener('storage', (e) => { if (!e.key || e.key.startsWith('theme')) { read(); apply(); } }); // changed in another tab

  // For ui/look.js. A plain script cannot export, so what it offers is put on `window`, where every file can see it.
  window.theme = {
    SETS, COLOURS, TONES, look,
    mode: () => chosen.mode,
    set: () => chosen.set,
    own: () => ({ ...chosen.own[look()] }),
    setMode: (mode) => { if (MODES.includes(mode)) change(() => { chosen.mode = mode; }); },
    setSet: (set) => { if (SETS.some(([id]) => id === set)) change(() => { chosen.set = set; }); },
    /** One colour of your own for the look showing now, used exactly as given; null goes back to the set's. */
    setOwn: (name, colour) => {
      if (!CHOOSABLE.includes(name) || (colour !== null && !isColour(colour))) return;
      change(() => { if (colour === null) delete chosen.own[look()][name]; else chosen.own[look()][name] = colour; });
    },
    clearOwn: () => change(() => { chosen.own[look()] = {}; }),
  };
})();
