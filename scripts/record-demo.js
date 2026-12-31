// Records the walkthrough video, docs/demo.mp4, by clicking through the real app. Also makes docs/demo.gif
// from it, because GitHub plays a GIF inside the README but not a video kept in the repository.
//
//   node scripts/record-demo.js [output.mp4]
//
// Run it again after changing how the app looks. It uses a throwaway example deck in a temporary
// folder, with the AI switched off, so your own cards and API keys can never appear in the video.
// It downloads the HSK 1 word list as the app does, so it needs the internet.
// It needs two programs the app itself does not: ffmpeg, and Chrome or Playwright's headless Chromium
// (set CHROME=/path/to/it if it is not found).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, globSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.resolve(process.argv[2] || path.join(ROOT, 'docs', 'demo.mp4'));
const WIDTH = 960, HEIGHT = 600, SCALE = 2; // the page is laid out at 960x600 and filmed at twice that
const DAY = 86_400_000;

const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ...globSync(path.join(homedir(), 'Library/Caches/ms-playwright/chromium_headless_shell-*/*/chrome-headless-shell'))].find((p) => p && existsSync(p));
if (!chrome) { console.error('No Chrome found. Set CHROME=/path/to/chrome.'); process.exit(1); }
if (spawnSync('ffmpeg', ['-version']).status !== 0) { console.error('ffmpeg is needed to make the video.'); process.exit(1); }

const tmp = mkdtempSync(path.join(tmpdir(), 'mandarin-demo-'));
const frames = path.join(tmp, 'frames');
mkdirSync(frames);
let browser;
process.on('exit', () => { browser?.kill(); rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

// ---------- the app, with an example deck ----------
Object.assign(process.env, {
  MANDARIN_DATA_DIR: tmp, MANDARIN_REF_DB: path.join(ROOT, 'data', 'reference.db'), MANDARIN_ENV_FILE: path.join(tmp, 'none.env'),
  MANDARIN_NO_AI: '1', MANDARIN_NO_BROWSER: '1', MANDARIN_NO_LIST_CHECK: '1', PORT: process.env.PORT || '4746',
});
const { start } = await import('../server.js'); // imported only now, so it sees the variables set above
const { openDb, setSettings } = await import('../lib/db.js');
const { addStarterDeck } = await import('../lib/starter.js');
const { createNote } = await import('../lib/notes.js');
const { createText } = await import('../lib/texts.js');
const { answer } = await import('../lib/scheduler.js');
const { playNetwork } = await import('../lib/link.js');

// The example deck, a sentence card, two words that are easy to mix up, and a short poem to learn by heart.
addStarterDeck();
// listening: listening cards are off for a new deck, and the tour shows one.
// linkHosts: the site of the tour's Google Sheet is allowed already. The question about it is the browser's own box, which cannot be filmed.
setSettings({ autoSpeak: false, listening: true, linkHosts: ['docs.google.com'] });
const SENTENCE = '他会说中文，说得还挺好';
createNote({ hanzi: SENTENCE, pinyin: 'tā huì shuō zhōng wén shuō de hái tǐng hǎo', english: 'He can speak Chinese, and speaks it quite well' });
createNote({ hanzi: '买', pinyin: 'mǎi', english: 'to buy' });
createNote({ hanzi: '卖', pinyin: 'mài', english: 'to sell' });
// A poem by Li Bai (701-762).
createText({ title: '静夜思', lines: [
  { hanzi: '床前明月光', pinyin: 'chuáng qián míng yuè guāng', english: 'Before my bed, the bright moonlight' },
  { hanzi: '疑是地上霜', pinyin: 'yí shì dì shàng shuāng', english: 'I take it for frost on the ground' },
  { hanzi: '举头望明月', pinyin: 'jǔ tóu wàng míng yuè', english: 'I raise my head and gaze at the bright moon' },
  { hanzi: '低头思故乡', pinyin: 'dī tóu sī gù xiāng', english: 'I lower my head and think of home' },
] });
// Three cards are due today, and come up in this order (the longest overdue first): 买, the sentence, and a listening card.
const cardId = (hanzi, direction) => openDb().prepare('SELECT c.id FROM cards c JOIN notes n ON n.id = c.note_id WHERE n.hanzi = ? AND c.direction = ?').get(hanzi, direction).id;
answer(cardId('买', 'zh2en'), 4, { now: Date.now() - 45 * DAY });
answer(cardId('卖', 'zh2en'), 4, { now: Date.now() - DAY }); // known, so it is shown next to 买
answer(cardId(SENTENCE, 'zh2en'), 4, { now: Date.now() - 40 * DAY });
answer(cardId('谢谢', 'listen'), 4, { now: Date.now() - 35 * DAY });

// The Google Sheet of the tour does not exist: lib/link.js is given a pretend internet that answers with these words.
const SHEET = 'https://docs.google.com/spreadsheets/d/1aB2cD3eF4gH5iJ6kL7mN8oP9qR0sT/edit';
const WORDS = 'Word,Pinyin,Meaning\n服务员,fú wù yuán,waiter\n账单,zhàng dān,bill\n小费,xiǎo fèi,tip\n甜点,tián diǎn,dessert\n';
playNetwork({ resolve: async () => [{ address: '93.184.216.34', family: 4 }], request: async () => ({ status: 200, headers: {}, body: Buffer.from(WORDS) }) });
await start();

// ---------- the browser, driven through its debugging connection ----------
browser = spawn(chrome, ['--headless', '--remote-debugging-port=0', `--user-data-dir=${path.join(tmp, 'chrome')}`, `--window-size=${WIDTH},${HEIGHT}`, `--force-device-scale-factor=${SCALE}`, '--hide-scrollbars', '--no-first-run', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise((resolve, reject) => {
  let text = '';
  browser.stderr.on('data', (d) => { text += d; const m = /DevTools listening on ws:\/\/[^:]+:(\d+)/.exec(text); if (m) resolve(m[1]); });
  browser.on('exit', () => reject(new Error('Chrome stopped: ' + text)));
});
const target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve) => { socket.onopen = resolve; });
let lastId = 0;
const waiting = new Map();
socket.onmessage = ({ data }) => {
  const m = JSON.parse(data), w = waiting.get(m.id);
  if (!w) return;
  waiting.delete(m.id);
  if (m.error) w.reject(new Error(m.error.message)); else w.resolve(m.result);
};
const send = (method, params = {}) => new Promise((resolve, reject) => { waiting.set(++lastId, { resolve, reject }); socket.send(JSON.stringify({ id: lastId, method, params })); });
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
async function run(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
async function until(expression, tries = 100) {
  for (let i = 0; i < tries; i++) { if (await run(`Boolean(${expression})`)) return; await sleep(50); }
  throw new Error('Waited too long for: ' + expression);
}

// ---------- things drawn on top of the app: captions, the pointer, title cards ----------
function overlay() {
  for (const k of ['review', 'cards', 'add', 'tones', 'discover']) localStorage.setItem('hint:' + k, '1'); // hide first-visit hints
  addEventListener('DOMContentLoaded', () => {
    const root = document.createElement('div');
    root.style.fontFamily = '-apple-system, BlinkMacSystemFont, sans-serif';
    root.innerHTML = `<style>
      #dv-cap { position: fixed; left: 50%; bottom: 22px; transform: translateX(-50%); z-index: 9999; background: #1c1b19f2; color: #fff; font-size: 18px; line-height: 1.35;
        padding: 11px 22px; border-radius: 12px; max-width: 860px; width: max-content; text-align: center; opacity: 0; transition: opacity .25s; pointer-events: none; }
      #nav a { outline: none; }
      #toast { bottom: 88px !important; } /* above the caption */
      #dv-dot { position: fixed; left: 0; top: 0; width: 24px; height: 24px; margin: -12px; border-radius: 50%; background: #1c1b1944; border: 2px solid #1c1b19aa; z-index: 9998;
        transform: translate(480px, 640px); transition: transform .55s ease-in-out; pointer-events: none; }
      #dv-dot.press { background: #257de0aa; }
      #dv-title { position: fixed; inset: 0; z-index: 10000; background: #fbfaf8; color: #1c1b19; display: grid; place-content: center; text-align: center; transition: opacity .4s; pointer-events: none; }
      #dv-title b { font-size: 52px; letter-spacing: .02em; } #dv-title p { font-size: 21px; color: #6f6b64; margin: 12px 0 0; }
    </style><div id="dv-title"><b>Mandarin<i>maxxing</i></b><p></p></div><div id="dv-cap"></div><div id="dv-dot"></div>`;
    document.documentElement.append(root);
  });
}
const caption = async (text) => {
  await run("document.querySelector('#dv-cap').style.opacity = 0"); await sleep(250);
  if (text) await run(`{ const c = document.querySelector('#dv-cap'); c.textContent = ${JSON.stringify(text)}; c.style.opacity = 1; }`);
};
const title = (text) => run(`{ const t = document.querySelector('#dv-title'); t.style.opacity = ${text ? 1 : 0}; ${text ? `t.querySelector('p').textContent = ${JSON.stringify(text)};` : ''} }`);

/** Moves the pointer to an element (a CSS selector, and optionally the text it holds) and clicks it. */
async function click(selector, text = '') {
  const find = `[...document.querySelectorAll(${JSON.stringify(selector)})].find((e) => e.textContent.includes(${JSON.stringify(text)}))`;
  await until(find);
  // scroll the page if the element is off the screen or under the caption
  const moved = await run(`(() => { const e = ${find}, r = e.getBoundingClientRect(); if (r.top >= 0 && r.bottom <= ${HEIGHT - 90}) return false;
    e.scrollIntoView({ block: 'center', behavior: 'smooth' }); return true; })()`);
  if (moved) await sleep(700);
  const [x, y] = await run(`(() => { const r = ${find}.getBoundingClientRect(); return [r.x + Math.min(r.width / 2, 200), r.y + r.height / 2]; })()`);
  if (y < 0 || y > HEIGHT) throw new Error(`${selector} is off the screen`);
  await run(`document.querySelector('#dv-dot').style.transform = 'translate(${x}px, ${y}px)'`);
  await sleep(700);
  await run("document.querySelector('#dv-dot').classList.add('press')");
  for (const type of ['mousePressed', 'mouseReleased']) await send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(180);
  await run("document.querySelector('#dv-dot').classList.remove('press')");
}
/** Moves the pointer out of the way of what is being shown. */
const park = (x, y) => run(`document.querySelector('#dv-dot').style.transform = 'translate(${x}px, ${y}px)'`);
async function type(text) { for (const c of text) { await send('Input.insertText', { text: c }); await sleep(95); } }
async function press(key, text = key) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, text });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key });
}
const scroll = (top) => run(`window.scrollTo({ top: ${top}, behavior: 'smooth' })`);

// ---------- filming: a screenshot as often as possible, each shown until the next ----------
const shots = [];
let filming = false;
async function film() {
  while (filming) {
    const at = performance.now();
    const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 95 });
    const file = path.join(frames, `${String(shots.length).padStart(5, '0')}.jpg`);
    writeFileSync(file, Buffer.from(data, 'base64'));
    shots.push({ file, at });
  }
}

await send('Page.enable');
await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${overlay})()` });
await send('Page.navigate', { url: `http://localhost:${process.env.PORT}/#/review` });
await until("document.querySelector('.card .big')");
await title('Mandarin flashcards that show you how characters are built');

filming = true;
const camera = film();
camera.catch(() => {}); // reported by the await below

// ---------- the walkthrough ----------
// The pages in the order of the menu: Review, Cards, Add, Texts, Tones, Discover, Stats, Settings.
await sleep(2600);
await title('');
await caption('Review: cards come back just before you’d forget them');
await until("document.querySelector('.card .big')");
await park(900, 330);
await sleep(1800);
await press(' ');
await until("document.querySelector('.compare')");
await scroll("document.querySelector('.compare').getBoundingClientRect().top + scrollY - 300");
await caption('Words that are easy to mix up are shown side by side: 买 or 卖?');
await sleep(3400);
await caption('Grade yourself, and the app picks the next date');
await click('.grades button', 'Good');

await until("document.querySelector('.card .big')?.textContent.includes('他')");
await scroll(0);
await park(900, 330);
await sleep(1200);
await press(' ');
await until("document.querySelector('.grades')");
await caption('Colours show the tones');
await sleep(2400);
await caption('Break a sentence down into its words and the patterns that hold it together');
await press('b');
await until("document.querySelector('.tree')");
await until("document.querySelector('.pattern')");
await scroll("document.querySelector('.forest').getBoundingClientRect().top + scrollY - 140");
await sleep(2600);
await scroll("document.querySelector('.grammar').getBoundingClientRect().top + scrollY - 90");
await sleep(3000);
await scroll("document.querySelector('.grades').getBoundingClientRect().top + scrollY - 330");
await sleep(900);
await click('.grades button', 'Good');

await until("document.querySelector('.listen')");
await scroll(0);
await caption('Listening cards: hear it, then type what you heard');
await park(900, 330);
await sleep(2200);
await run("document.querySelector('.typed input').focus()");
await type('xie2 xie');
await sleep(500);
await press('Enter', '\r');
await until("document.querySelector('.typed-back')");
await scroll(130);
await caption('A wrong tone is marked, so you see exactly what you misheard');
await sleep(3000);

await caption('Cards: everything in your deck, to search and edit');
await scroll(0);
await sleep(800);
await click('#nav a', 'Cards');
await until("document.querySelector('input[type=search]')");
await sleep(1600);
await click('input[type=search]');
await type('zhong');
await park(900, 330);
await sleep(2600);

await caption('Add any phrase, and its pinyin and meaning are filled in');
await scroll(0);
await sleep(800);
await click('#nav a', 'Add');
await until("document.querySelector('.entry')");
await click('.entry');
await type('没关系');
await until("document.querySelector('.tree')");
await sleep(2000);
await caption('Click a character to see what it’s built from');
await click('.node.char', '没');
await until("document.querySelector('#panel .glyph')");
await park(430, 330);
await sleep(3200);
await click('#panel button', 'Close');
await caption('Save it, and it becomes a card');
await click('button', 'Save card');
await sleep(1200);

await caption('Texts: learn a poem, song or dialogue by heart, line by line');
await scroll(0);
await sleep(800);
await click('#nav a', 'Texts');
await until("document.querySelector('.list .item')");
await sleep(900);
await click('.list .item', '静夜思');
await until("document.querySelector('.passage-lines')");
await park(900, 330);
await sleep(3200);

await caption('Tones: train your ear, one pair of tones at a time');
await scroll(0);
await sleep(800);
await click('#nav a', 'Tones');
await until("document.querySelector('.tone-pair')");
await scroll(0);
// the card names the pair it is about to ask ("2 + 4"): those are the two tones to press
const pair = (await run("document.querySelector('.tone-pair').textContent")).match(/\d/g);
await park(900, 330);
await sleep(2400);
await click('.tone-card .btn.primary', 'Start');
await until("document.querySelector('.tone-rows')");
await caption('Hear a word, then pick the tone of each syllable');
await sleep(1600);
await click('.tone-row:nth-child(1) .tone-btn', pair[0] + ' ');
await sleep(500);
await click('.tone-row:nth-child(2) .tone-btn', pair[1] + ' ');
await until("document.querySelector('.tone-verdict')");
console.log('Tones answer: ' + await run("document.querySelector('.tone-verdict').textContent"));
await park(900, 330);
await sleep(3200);

await caption('Discover: start with a word list, from HSK 1 up');
await scroll(0);
await sleep(800);
await click('#nav a', 'Discover');
await until("document.querySelector('.listlink')");
await scroll("document.querySelector('.wordlists').getBoundingClientRect().top + scrollY - 110");
await sleep(1400);
await click('.wordlist .btn.primary', 'Add');
await until("document.querySelector('.wordlist').textContent.includes('More now')", 600);
await caption('You’ll get a few of its words each day');
await park(900, 420);
await sleep(3000);
await caption('Or add your own list, from a Google Sheet or a CSV file');
await scroll("document.querySelector('.listlink').getBoundingClientRect().top + scrollY - 90");
await sleep(900);
await click('.listlink input');
await send('Input.insertText', { text: SHEET });
await sleep(600);
await click('.listlink button', 'Preview');
await until("document.querySelector('.listlink table')");
await park(900, 330);
await sleep(3200);
await caption('Ask any AI chatbot for ideas that fit your interests');
await click('summary', 'What are you interested in?');
await click('#interests');
await type('food and internet slang');
await park(900, 330);
await sleep(2200);
await caption('Or find new words made from characters you already know');
await scroll("document.querySelector('.sugg').getBoundingClientRect().top + scrollY - 110");
await sleep(3200);

await caption('Stats: your progress, and what your characters are made of');
await scroll(0);
await sleep(800);
await click('#nav a', 'Stats');
await until("[...document.querySelectorAll('h2')].some((e) => e.textContent.includes('What your characters'))");
await park(900, 330);
await sleep(2000);
await scroll("[...document.querySelectorAll('h2')].find((e) => e.textContent.includes('What your characters')).getBoundingClientRect().top + scrollY - 80");
await sleep(3000);

await caption('Make it yours: light or dark, in any colours');
await scroll(0);
await sleep(800);
await click('#nav a', 'Settings');
await until("document.querySelector('.settings .side')");
await sleep(1200);
await click('.settings .side a', 'Look');
await until("document.querySelector('.look')");
await sleep(900);
await click('.look .btn', 'Dark');
await sleep(1100);
await click('.look .swatch', 'Ocean');
await sleep(1000);
await click('.look .swatch', 'Forest');
await park(900, 330);
await sleep(1500);
await caption('');
await title('Free, and runs on your own computer');
await sleep(2600);

filming = false;
await camera;

// ---------- the video ----------
const end = shots.at(-1).at;
const list = shots.map((s, i) => `file '${s.file}'\nduration ${(((shots[i + 1]?.at ?? s.at + 100) - s.at) / 1000).toFixed(4)}`).join('\n');
writeFileSync(path.join(tmp, 'list.txt'), list + `\nfile '${shots.at(-1).file}'\n`);
const made = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', path.join(tmp, 'list.txt'),
  '-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '21', '-preset', 'medium', '-movflags', '+faststart', OUT], { stdio: 'inherit' });
if (made.status !== 0) { console.error('ffmpeg could not make the video.'); process.exit(1); }
const GIF = OUT.replace(/(\.\w+)?$/, '.gif');
const gif = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', OUT, '-vf',
  `fps=10,scale=${WIDTH}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, GIF], { stdio: 'inherit' });
if (gif.status !== 0) { console.error('ffmpeg could not make the GIF.'); process.exit(1); }
console.log(`${OUT} and ${path.basename(GIF)}: ${((end - shots[0].at) / 1000).toFixed(0)} s`);
process.exit(0);
