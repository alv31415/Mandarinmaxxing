// Finds a Chrome on this computer and drives it, for the two scripts that need to see the app as it
// really looks: record-demo.js (films the tour) and check-pages.js (opens every page).
//
// Chrome has a "debugging connection": a program can connect to it and send commands such as "go to
// this address" or "press this key", and Chrome reports back what happens. That is what its own
// developer tools use, and it needs no package to be installed.
import { spawn } from 'node:child_process';
import { existsSync, globSync, mkdtempSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';

export const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** Where Chrome is: CHROME=/path/to/it if that is set, else Google Chrome, else Playwright's headless Chromium. Stops the script if there is none. */
export function findChrome() {
  const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    ...globSync(path.join(homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell'))].find((p) => p && existsSync(p));
  if (!chrome) { console.error('No Chrome found. Set CHROME=/path/to/chrome.'); process.exit(1); }
  return chrome;
}

// However a script ends, it leaves nothing behind: no Chrome still running and no temporary folder. Ctrl+C
// normally ends a program on the spot, without this tidying up, so it is turned into an ordinary exit.
const folders = [];
let browser = null;
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(1));
process.on('exit', () => {
  // SIGKILL: Chrome stops at once. Asked politely, it would still be writing into its folder while that is being deleted.
  browser?.kill('SIGKILL');
  for (const folder of folders) rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

/** A new temporary folder, deleted when the script ends. */
export function throwaway(name) {
  folders.push(mkdtempSync(path.join(tmpdir(), name)));
  return folders.at(-1);
}

/**
 * Starts Chrome without a window, with one empty page.
 *   dir     a folder for its profile (a throwaway one, so it knows nothing of your own Chrome)
 *   scale   how many real pixels make one pixel of the page (2: as sharp as a Mac's screen)
 *   patience  how long Chrome may take to start, in ms; after that the script ends with an error instead of waiting for ever
 * Returns:
 *   send(method, params)   one command of the debugging connection; resolves with its result
 *   on(event, handler)     calls handler(params) whenever Chrome reports that event
 *   run(expression)        works out some JavaScript inside the page and returns its value
 *   until(expression, tries)  waits until that JavaScript is true, looking 20 times a second; gives up after
 *                          `tries` looks (100, about 5 seconds, unless you say otherwise: a download needs longer)
 *   press(key, text)       presses and releases a key; `text` is what it types, when that is not the key itself ('\r' for Enter)
 */
export async function openBrowser({ chrome = findChrome(), dir, width, height, scale = 1, patience = 30_000 }) {
  browser = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${dir}`, `--window-size=${width},${height}`,
    `--force-device-scale-factor=${scale}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const port = await new Promise((resolve, reject) => {
    let text = '';
    const clock = setTimeout(() => { browser.kill('SIGKILL'); reject(new Error(`Chrome did not start within ${patience / 1000} seconds. ${text}`)); }, patience);
    browser.stderr.on('data', (d) => { text += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(text); if (m) { clearTimeout(clock); resolve(m[1]); } });
    browser.on('error', (e) => { clearTimeout(clock); reject(e); }); // the program could not be run at all
    browser.on('exit', () => { clearTimeout(clock); reject(new Error('Chrome stopped: ' + text)); });
  });
  const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error('Chrome closed the connection.')); });

  // Each command gets a number, and Chrome's answer carries the same one. A message without a number is an event.
  let lastId = 0;
  const waiting = new Map(), handlers = new Map();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data), w = waiting.get(m.id);
    if (!w) { handlers.get(m.method)?.(m.params); return; }
    waiting.delete(m.id);
    if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
  };
  const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++lastId, { resolve, reject }); socket.send(JSON.stringify({ id: lastId, method, params })); });
  async function run(expression) {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
    return r.result.value;
  }
  async function until(expression, tries = 100) {
    for (let i = 0; i < tries; i++) { if (await run(`Boolean(${expression})`)) return; await sleep(50); }
    throw new Error('Waited too long for: ' + expression);
  }
  // A key that types something (a letter, a digit, space) is sent with its text. One that does not (Escape) has
  // none, and Chrome wants that said with another type of event and the key's number.
  const CODES = { Escape: 27, Backspace: 8, Tab: 9, ArrowUp: 38, ArrowDown: 40 };
  async function press(key, text = key.length === 1 ? key : '') {
    await send('Input.dispatchKeyEvent', text ? { type: 'keyDown', key, text } : { type: 'rawKeyDown', key, windowsVirtualKeyCode: CODES[key] });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key });
  }
  return { send, run, until, press, on: (event, handler) => handlers.set(event, handler) };
}
