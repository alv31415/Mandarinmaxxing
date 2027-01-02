// The whole backend: a small HTTP server that serves the pages in public/ and a JSON API under /api.
// Run with `npm start`, then open http://localhost:4747
// Reading order: the route table (what the API offers), then handle() (how a request finds its route).
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { openDb, getSettings, setSettings, backupFile, ROOT } from './lib/db.js';
import { previewBackup, uploadBackup, earlierDecks, bringBack } from './lib/backup.js';
import { MAX_BACKUP } from './public/shared/limits.js';
import { createNote, updateNote, deleteNote, getNote, listNotes } from './lib/notes.js';
import { nextCard, answer, undo, counts, nextDue, dayEnd } from './lib/scheduler.js';
import { breakdown, charDetail } from './lib/breakdown.js';
import { describe, draft, why } from './lib/lookup.js';
import { stats } from './lib/stats.js';
import { lookalikes, recordMixup, soundsSame } from './lib/similar.js';
import { offlineSuggestions, storedSuggestions, aiSuggestions, suggestionPrompt, pasteSuggestions, dismissSuggestion } from './lib/suggest.js';
import { aiState, setApiKey, undoRewrite } from './lib/ai.js';
import { SUGGEST_INSTRUCTIONS } from './lib/prompts.js';
import { addStarterDeck, STARTER } from './lib/starter.js';
import { previewFile, importFile, MAX_FILE } from './lib/cardfile.js';
import { listTags, renameTag, deleteTag } from './lib/tags.js';
import { sentenceNotes } from './lib/grammar.js';
import { addOpinion, listOpinions, removeOpinion, opinionOn, opinionsTold } from './lib/opinions.js';
import { examplesFor, generateExamples } from './lib/examples.js';
import { previewText, createText, listTexts, getText, deleteText } from './lib/texts.js';
import { listLists, fetchList, updateList, removeList, moreNow, feedLists, checkWords, judgeWord, previewLink, addLink } from './lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges, repairReadings } from './lib/list-updates.js';
import { forgetSite, allowSite } from './lib/list-sources.js';
import { nextTone, practiceTone, answerTone, toneState } from './lib/tones.js';
import { httpError } from './lib/errors.js';
import { SOMETHING_WRONG, gone } from './public/shared/messages.js';
import { fileURLToPath } from 'node:url';
import { readFileSync, realpathSync } from 'node:fs';

const PUBLIC = path.join(ROOT, 'public');
const db = openDeck();

/** Opens the deck. If it cannot be used and the reason is meant to be read, it is said in a sentence, and the app stops. */
function openDeck() {
  try { return openDb(); } catch (e) {
    if (!e.forUser) throw e;
    if (e.cause) console.error(e.cause); // what went wrong underneath, for whoever reports it
    console.error(`\n${e.message}\n`);
    process.exit(1);
  }
}

/** A number from the URL or the request body that must be a whole number, such as a card id. */
const id = (value) => {
  const ok = typeof value === 'number' ? Number.isSafeInteger(value) && value >= 0 : typeof value === 'string' && /^\d{1,15}$/.test(value);
  if (!ok) throw httpError(400, 'bad id');
  return Number(value);
};

/** Which tag a review request is for (null = all cards, also when the tag is gone), plus the list of tags for the page's menu. */
function reviewScope(query) {
  const tags = listTags();
  // ?name= is the name the page remembers for that tag. A deleted tag's number is given to the next
  // tag created, so the number alone could mean a tag nobody chose: with another name, it is not it.
  const name = query.get('name');
  const found = tags.find((t) => t.id === Number(query.get('tag')));
  const tag = found && (name == null || found.name.toLowerCase() === name.toLowerCase()) ? found.id : null;
  return { tag, tags };
}
/**
 * Today's words from your word lists become cards (feedLists) before the queue is read. It runs
 * inside ordinary page requests, so a failure here must not take every page down with it: the
 * request carries on with the cards there are. The failure is not hidden, though. All you would
 * notice is "no new list words today", so the pages say why (`listProblem`, shown on Discover and
 * on Review's "nothing is due" screen), and the full error is printed in the terminal for debugging.
 */
let listProblem = null; // a sentence for the pages while the last top-up failed, otherwise null
function topUp(now = Date.now()) {
  try {
    feedLists(now);
    listProblem = null;
  } catch (e) {
    console.error('The word lists could not add today\'s words:', e);
    listProblem = `Today's new words from your word lists could not be added, so no new list cards will appear. The cards you have are not affected. Please report this (Help → Feedback) with this detail: ${e.message}`;
  }
}

/**
 * Runs `replace`, which puts another deck in the place of yours (an uploaded backup, or an earlier deck
 * brought back), and then forgets what this file remembered about the deck there was.
 */
function anotherDeck(replace) {
  const result = replace();
  listProblem = null; // it was about the lists of the other deck; the next page tops up again, and says so if that fails
  return result;
}

/**
 * For the addresses that can spend AI credits. The check on where a request comes from (further
 * down) already refuses other websites, but not a plain link: one to /api/why?text=…, clicked in a
 * mail or a chat, reaches the server looking just like an address typed by hand, and would make a
 * paid request with nothing asked of you. The app's own pages mark their requests with a header
 * (public/ui/api.js); a link or a typed address cannot. Every address that asks the AI wants the
 * mark, also the ones a link cannot reach: a second lock costs nothing here.
 */
function onlyFromThePage(fromPage) {
  if (!fromPage) throw httpError(403, SOMETHING_WRONG);
}
/** Wraps a route that always asks the AI, so that it answers only the app's own pages. */
const fromPageOnly = (handler) => (request) => { onlyFromThePage(request.fromPage); return handler(request); };

/**
 * Asks the sources of your word lists whether they have changed (lib/list-updates.js, checkLists).
 * Started whenever a page is opened or reloaded, and not waited for by that page: it gets its
 * answer at once. A list is asked at most once every ten minutes, and the question costs no
 * download while its file is unchanged. A changed list is only put aside for you to look at on
 * Discover; nothing is taken in by itself.
 * MANDARIN_NO_LIST_CHECK=1 switches it off (the tests do: they must not depend on the internet).
 */
let listCheck = null; // the check that is running now, if one is: a promise, which is a value that arrives later
function checkListsQuietly() {
  if (process.env.MANDARIN_NO_LIST_CHECK || listCheck) return;
  listCheck = checkLists()
    .catch((e) => console.error('Word lists could not be checked for changes:', e))
    .finally(() => { listCheck = null; });
}
/**
 * Waits for the check that is running, but not for long: a source that is slow to answer must not
 * hold a page up. Used by the two requests whose answer is about changed lists, so that the page
 * which started the check also shows what it found.
 */
const LIST_CHECK_WAIT = 4000; // milliseconds
const listCheckDone = () => (listCheck ? Promise.race([listCheck, new Promise((r) => setTimeout(r, LIST_CHECK_WAIT).unref())]) : null);
const listUpdates = () => db.prepare("SELECT COUNT(*) n FROM word_lists WHERE pending != ''").get().n;

const reviewNumbers = (now, tag) => {
  // 'whenDone': the numbers that explain why new cards are waiting are only shown on the "done" screen,
  // and are the one part that takes longer on a large deck, so they are worked out only when no card can be shown
  const inScope = counts(now, db, tag, { why: 'whenDone' });
  // When reviewing one tag: how many cards could be studied right now outside it. The page says so
  // when the tag has nothing left, because the tag choice is remembered from one day to the next.
  const showable = (c) => c.learning + c.review + c.new;
  const elsewhere = tag ? Math.max(0, showable(counts(now, db, null, { why: 'never' })) - showable(inScope)) : 0;
  // dayEnds: 04:00 tomorrow, when new cards and the day's list words can come. The "done" screen looks again then.
  return { counts: inScope, nextDue: nextDue(db, tag), dayEnds: dayEnd(now), listProblem, elsewhere };
};

// Two shapes that recur in the table of routes below.
/** An id that may be absent (?tag=3, or no tag at all): the id, or null. */
const optionalId = (value) => (value ? id(value) : null);
/** For a route whose work returns nothing worth sending: does the work, then answers { ok: true }. */
const done = (work) => (request) => { work(request); return { ok: true }; };

// What a bug report needs to say about where the problem was seen. Read once, at start-up.
const ABOUT = {
  version: JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version,
  node: process.versions.node,
  platform: { darwin: 'macOS', win32: 'Windows', linux: 'Linux' }[process.platform] ?? process.platform,
};

// Each route: [METHOD, /path/with/:params, handler({ params, query, body, fromPage }) -> JSON-able value, { maxBody }?]
// maxBody: how large a request this route accepts, in bytes, when it is more than the usual (MAX_BODY below)
// fromPage: the request was made by one of the app's own pages (see onlyFromThePage above)
const routes = [
  // asked on every page change, so it holds only what every page needs and nothing that costs a count of the deck's cards
  ['GET', '/api/state', () => (checkListsQuietly(), {
    app: 'mandarinmaxxing',      // who is answering: the launcher asks before it opens a busy port in the browser (scripts/launch.js)
    settings: getSettings(),
    ...aiState(),                // which AI is chosen, and of each key only its last four characters
    notes: db.prepare('SELECT COUNT(*) n FROM notes').get().n,
    starterCount: STARTER.length,
    sandbox: Boolean(process.env.MANDARIN_SANDBOX),
    about: ABOUT,                // which versions are running, for the feedback links on the Help page
    listUpdates: listUpdates(),  // lists whose source has changed: Discover says which
  })],
  ['PUT', '/api/settings', ({ body }) => setSettings(body)],
  ['GET', '/api/ai', () => aiState()],
  // An API key is written to .env and never sent back: the page only learns whether there is one and how it ends.
  ['PUT', '/api/key', ({ body }) => { setApiKey(body.provider, body.key); return aiState(); }],

  // ?tag=<id> narrows the review to one tag; an unknown tag falls back to all cards
  ['GET', '/api/review/next', ({ query }) => {
    const now = Date.now();
    topUp(now);
    const { tag, tags } = reviewScope(query);
    // the numbers first: choosing the card needs the count of new cards, which is then not worked out twice
    const numbers = reviewNumbers(now, tag);
    return { card: nextCard(now, db, tag, numbers.counts), ...numbers, tag, tags };
  }],
  // The numbers around the card without the card: for refreshing the page while a card is on screen.
  ['GET', '/api/review/counts', ({ query }) => {
    topUp();
    const { tag, tags } = reviewScope(query);
    return { ...reviewNumbers(Date.now(), tag), tag, tags };
  }],
  ['POST', '/api/review/answer', done(({ body }) => answer(id(body.cardId), body.rating, {
    mode: body.mode === 'type' ? 'type' : 'flip',
    durationMs: Number(body.durationMs) || null,
    expectReps: Number.isInteger(body.reps) ? body.reps : null,
  }))],
  ['POST', '/api/review/undo', () => ({ cardId: undo() })],
  // a wrong typed answer: was it another word? Then the pair is remembered (lib/similar.js)
  ['POST', '/api/review/mixup', ({ body }) => ({ mixup: recordMixup(id(body.noteId), body.typed) })],
  // a listening card: are the characters typed read the same as the card's (她 for 他)? Only the server has the dictionary.
  ['POST', '/api/review/sound', ({ body }) => ({ same: soundsSame(id(body.noteId), body.typed) })],

  ['GET', '/api/notes', ({ query }) => listNotes(query.get('q') || '', optionalId(query.get('tag')))],
  ['POST', '/api/notes', ({ body }) => getNote(createNote(body))],
  // Many cards from a file of your own (lib/cardfile.js). The page reads the file and sends its text: first to
  // see what would happen, then to do it. The limit allows for the file's own (MAX_FILE) plus the wrapping around it.
  ['POST', '/api/notes/file/preview', ({ body }) => previewFile(body.text), { maxBody: 2 * MAX_FILE }],
  ['POST', '/api/notes/file', ({ body }) => importFile(body.text, { tags: body.tags ?? [], sure: body.sure === true }), { maxBody: 2 * MAX_FILE }],
  ['GET', '/api/notes/:id', ({ params }) => {
    const note = getNote(id(params.id));
    if (!note) throw httpError(404, gone('card'));
    return {
      note, tree: breakdown(note.hanzi, undefined, note.pinyin), examples: examplesFor(note.id),
      lookalikes: lookalikes(note.hanzi, { noteId: note.id, pinyin: note.pinyin }),
    };
  }],
  ['PUT', '/api/notes/:id', ({ params, body }) => updateNote(id(params.id), body)],
  ['POST', '/api/notes/:id/examples', fromPageOnly(({ params }) => generateExamples(id(params.id)))],
  ['DELETE', '/api/notes/:id', done(({ params }) => deleteNote(id(params.id)))],
  ['POST', '/api/starter', () => addStarterDeck()],

  ['GET', '/api/tags', () => listTags()],
  ['PUT', '/api/tags/:id', ({ params, body }) => renameTag(id(params.id), body.name)],
  ['DELETE', '/api/tags/:id', done(({ params }) => deleteTag(id(params.id)))],

  ['GET', '/api/texts', () => listTexts()],
  ['POST', '/api/texts/preview', ({ body, fromPage }) => {
    const ai = body.ai === true; // "Translate with AI"; without it the dictionary answers
    if (ai) onlyFromThePage(fromPage);
    return previewText({ title: body.title, text: body.text, ai, typed: body.typed });
  }],
  ['POST', '/api/texts', ({ body }) => createText(body)],
  ['GET', '/api/texts/:id', ({ params }) => {
    const text = getText(id(params.id));
    if (!text) throw httpError(404, gone('text'));
    return text;
  }],
  // ?cards=1 also deletes the line cards this text created
  ['DELETE', '/api/texts/:id', done(({ params, query }) => deleteText(id(params.id), { cards: query.get('cards') === '1' }))],

  ['GET', '/api/breakdown', ({ query }) => describe(query.get('text'), query.get('pinyin') ?? '')], // pinyin: what you typed in the form's pinyin box
  ['GET', '/api/char/:ch', ({ params }) => charDetail(params.ch)],
  // ?ai=saved gives the AI's sentence only if one is saved, else the dictionary's: it never sends a request
  ['GET', '/api/why', ({ query, fromPage }) => {
    const saved = query.get('ai') === 'saved';
    if (!saved) onlyFromThePage(fromPage);
    return why(query.get('text'), { saved });
  }],
  // ?ai=saved gives the AI's explanation only if there is a saved one, else the built-in notes: what the
  // page asks first. ?ai=1 asks the AI (the page's button). ?ai=0 is the built-in notes only.
  ['GET', '/api/grammar', ({ query, fromPage }) => {
    const ai = query.get('ai') === '0' ? false : query.get('ai') === 'saved' ? 'saved' : true;
    if (ai === true) onlyFromThePage(fromPage); // the other two never send a request
    return sentenceNotes(query.get('text'), { ai });
  }],
  ['POST', '/api/draft', ({ body, fromPage }) => {
    const ai = body.ai !== false;
    if (ai) onlyFromThePage(fromPage);
    return draft(body.hanzi, { ai });
  }],

  // What you think of what the AI wrote (lib/opinions.js). With ?text= it answers for that one text.
  ['GET', '/api/opinions', ({ query }) => (query.get('text')
    ? { mine: opinionOn(query.get('kind'), query.get('text')) }
    : { opinions: listOpinions(), told: opinionsTold() })],
  ['POST', '/api/opinions', ({ body }) => addOpinion(body)],
  ['DELETE', '/api/opinions/:id', ({ params }) => removeOpinion(id(params.id))],
  // "Write it again": `current` is the answer on screen; the new one replaces the saved one, and
  // comes with `undo`, the key that puts the replaced one back. `again`: another try at the same rewrite.
  ['POST', '/api/answers/undo', ({ body }) => ({ ok: undoRewrite(String(body.key ?? '')) })],
  ['POST', '/api/why/rewrite', fromPageOnly(({ body }) => why(body.text, { rewrite: String(body.current ?? ''), again: body.again === true }))],
  ['POST', '/api/grammar/rewrite', fromPageOnly(({ body }) => sentenceNotes(body.text, { rewrite: String(body.current ?? ''), again: body.again === true }))],

  ['GET', '/api/stats', () => stats()],

  // Ready-made word lists (lib/wordlists.js). Fetching one downloads its words; they become cards a few a day.
  // the whole deck as one file, saved by the browser like any download (the button is in Settings)
  ['GET', '/api/backup', () => ({ download: `mandarinmaxxing-backup-${new Date().toLocaleDateString('sv')}.db`, data: backupFile() })],
  // Putting one back (lib/backup.js): the file is sent as it is (`raw`), first to see what it holds, then to use it.
  ['POST', '/api/backup/preview', ({ body }) => previewBackup(body), { maxBody: MAX_BACKUP, raw: true }],
  ['POST', '/api/backup', ({ body }) => anotherDeck(() => uploadBackup(body)), { maxBody: MAX_BACKUP, raw: true }],
  ['GET', '/api/backup/earlier', () => ({ decks: earlierDecks() })],
  ['POST', '/api/backup/earlier/:at', ({ params }) => anotherDeck(() => bringBack(id(params.at)))],
  // the top-up first, so a list just fetched or un-paused shows today's words; and a check of the sources that is under way is waited for
  ['GET', '/api/lists', async () => { await listCheckDone(); topUp(); return { ...listLists(), problem: listProblem }; }],
  // how many lists have a change waiting, once the check that is under way has answered: the page asks this once when it is opened, for the dot on "Discover"
  ['GET', '/api/lists/waiting', async () => { await listCheckDone(); return { listUpdates: listUpdates() }; }],
  // A word list from a link of your own: look first (nothing is stored), then add.
  ['POST', '/api/lists/link/preview', async ({ body }) => previewLink(body.url, { trust: body.trust })],
  ['POST', '/api/lists/link', async ({ body }) => addLink(body.url, { name: body.name, placement: body.placement === true, trust: body.trust, sure: body.sure === true })],
  ['POST', '/api/lists/sites/allow', ({ body }) => allowSite(typeof body.site === 'string' ? body.site : '')], // your yes to the site of a linked list you have
  ['POST', '/api/lists/sites/forget', ({ body }) => forgetSite(typeof body.site === 'string' ? body.site : '')],
  ['POST', '/api/lists/:id/fetch', async ({ params, body }) => fetchList(params.id, { placement: body.placement === true })],
  ['PUT', '/api/lists/:id', ({ params, body }) => updateList(params.id, body)],
  ['DELETE', '/api/lists/:id', done(({ params }) => removeList(params.id))],
  ['POST', '/api/lists/:id/more', ({ params }) => moreNow(params.id)],
  // When a list's source has changed: ask all sources now, see what the change would do, take it in or set it aside, and the record of all of it
  // "Check for updates now". If the background check is running, it is waited for first: only one check runs
  // at a time, and asking while one runs would otherwise do nothing and still report "No changes found".
  ['POST', '/api/lists/check', async () => { await listCheck; await checkLists({ force: true }); return { ...listLists(), problem: listProblem }; }],
  ['GET', '/api/lists/:id/update', ({ params }) => ({ update: listUpdate(params.id) })],
  ['POST', '/api/lists/:id/update', ({ params, body }) => (body.ignore === true ? ignoreListUpdate(params.id) : applyListUpdate(params.id))],
  ['GET', '/api/lists/:id/changes', ({ params }) => ({ changes: listChanges(params.id) })],
  // "Check what I already know": the next words to judge, and your verdict on one of them
  // ?rest=1 is the optional second pass, over the words the check takes to be new
  ['GET', '/api/lists/:id/check', ({ params, query }) => checkWords(params.id, { rest: query.get('rest') === '1' })],
  ['POST', '/api/lists/:id/check', ({ params, body }) => judgeWord(params.id, body.hanzi, body.knew, Date.now(), db, { rest: body.rest === true })],

  // The Tones page: the next tone pair to hear, an extra one outside the schedule, your answer, and how things stand
  ['GET', '/api/tones', () => toneState()],
  ['GET', '/api/tones/next', ({ query }) => nextTone({ avoid: query.get('avoid') || '' })],
  ['GET', '/api/tones/practice', ({ query }) => practiceTone({ pair: query.get('pair'), avoid: query.get('avoid') || '' })],
  ['POST', '/api/tones/answer', ({ body }) => answerTone({
    pair: body.pair, heard: body.heard, written: body.written, word: body.word,
    reps: Number.isInteger(body.reps) ? body.reps : null, practice: body.practice === true,
  })],
  ['GET', '/api/suggestions', () => ({ connected: storedSuggestions(), offline: offlineSuggestions() })],
  ['POST', '/api/suggestions/generate', fromPageOnly(({ body }) => aiSuggestions({
    focusNoteId: optionalId(body.noteId),
    tagId: optionalId(body.tagId),
  }))],
  // without an API key: a prompt to copy into any chatbot, and its answer pasted back
  ['GET', '/api/suggestions/prompt', ({ query }) => ({ prompt: suggestionPrompt({ tagId: optionalId(query.get('tag')) }) })],
  ['GET', '/api/suggestions/instructions', () => ({ standard: SUGGEST_INSTRUCTIONS })],
  ['POST', '/api/suggestions/paste', ({ body }) => pasteSuggestions(body.text, { tagId: optionalId(body.tagId) })],
  ['POST', '/api/suggestions/dismiss', done(({ body }) => dismissSuggestion(body.hanzi))],
];

// '/api/notes/:id' becomes a pattern that captures the id: /^\/api\/notes\/(?<id>[^/]+)$/
const compiled = routes.map(([method, pattern, handler, { maxBody, raw } = {}]) => ({
  method, handler, maxBody, raw,
  regex: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'),
}));

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
};

// The helpers below turn malformed or unwelcome requests into a 400 or 403 ("your request is wrong
// or not allowed") so that they are not logged as a 500 ("the app has a bug"). That keeps the
// terminal log meaningful when debugging.

const MAX_BODY = 1e6; // bytes: far more than any ordinary request; a route that takes a whole file names its own limit
/** What a request carries, as bytes. */
async function readBytes(req, max = MAX_BODY) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > max) throw httpError(413, 'too large');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
/** The JSON body of a request. Always an object, so handlers can read body.x without checking. */
async function readBody(req, max) {
  const bytes = await readBytes(req, max);
  if (!bytes.length) return {};
  let data;
  try { data = JSON.parse(bytes.toString('utf8')); } catch { throw httpError(400, 'invalid JSON'); }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw httpError(400, 'the request body must be a JSON object');
  return data;
}

/** decodeURIComponent throws on a stray % (as in "/api/char/%"); report that as a bad request. */
function decodePath(pathname) {
  try { return decodeURIComponent(pathname); } catch { throw httpError(400, 'malformed URL'); }
}

/**
 * Only pages this server serves may call the API. Without this, any website open in your browser
 * could read your deck or spend your AI credits by sending requests to localhost. Three checks:
 */
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function checkOrigin(req) {
  // 1. The request must be addressed to this computer by a local name. A hostile site can point
  //    its own domain at 127.0.0.1 ("DNS rebinding"); its requests then arrive with that domain here.
  let host = null;
  try { host = new URL('http://' + req.headers.host).hostname; } catch { /* missing or junk */ }
  if (!LOCAL_HOSTS.has(host)) throw httpError(403, 'forbidden');
  // 2. Browsers label each request with where it came from. Only our own pages ("same-origin") and
  //    an address typed by hand ("none") are accepted. Tools such as curl send no label at all.
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') throw httpError(403, 'forbidden');
  // 3. When the page's address is sent (Origin), it must be this server's own address.
  const origin = req.headers.origin;
  if (!origin) return;
  let originHost = null;
  try { originHost = new URL(origin).host; } catch { /* "null" or junk: not one of our pages */ }
  if (originHost !== req.headers.host) throw httpError(403, 'forbidden');
}

async function handle(req, res) {
  const send = (status, body, type = 'application/json; charset=utf-8') => {
    // nosniff: the browser must treat each answer as the type stated here, never guess another from its contents
    res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
  };
  try {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { throw httpError(400, 'malformed URL'); }
    const pathname = decodePath(url.pathname);

    if (pathname.startsWith('/api/')) {
      checkOrigin(req);
      for (const r of compiled) {
        const m = r.method === req.method && r.regex.exec(pathname);
        if (!m) continue;
        const body = req.method === 'GET' ? {} : await (r.raw ? readBytes : readBody)(req, r.maxBody);
        const fromPage = req.headers['x-mandarinmaxxing'] === 'page';
        const result = await r.handler({ params: m.groups || {}, query: url.searchParams, body, fromPage });
        if (result?.download) { // a file for the browser to save, not JSON for the page (the backup)
          res.writeHead(200, { 'content-type': 'application/octet-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
            'content-length': result.data.length, 'content-disposition': `attachment; filename="${result.download}"` });
          return res.end(result.data);
        }
        return send(200, result);
      }
      throw httpError(404, 'not found');
    }

    // Everything else is a file from public/. The startsWith check stops "../" from escaping that folder.
    const file = path.normalize(path.join(PUBLIC, pathname === '/' ? 'index.html' : pathname));
    if (!file.startsWith(PUBLIC + path.sep)) throw httpError(403, 'forbidden');
    const data = await readFile(file).catch(() => null);
    if (!data) throw httpError(404, 'not found');
    return send(200, data, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (e) {
    // An error with a status is an expected refusal; one without is a bug, so print it for debugging.
    // (A browser that gives up half-way through sending is not a bug either: nobody is left to answer.)
    if (e.code === 'ECONNRESET' || e.message === 'aborted') { res.destroy(); return; }
    if (!e.status) console.error(e);
    try {
      send(e.status || 500, { error: e.status ? e.message : SOMETHING_WRONG, noteId: e.noteId, askTrust: e.askTrust, askSure: e.askSure });
    } catch (failure) { console.error(failure); res.destroy(); } // e.g. the answer was already half sent: never let that stop the server
  }
}

/** Starts the server. Port 0 asks the system for any free port (used by the tests). */
export function start(port = Number(process.env.PORT) || 4747) {
  const server = http.createServer(handle);
  // 127.0.0.1 = reachable from this computer only.
  return new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', () => { // error: e.g. the port is taken
    console.log(`Mandarinmaxxing → http://localhost:${server.address().port}`);
    // once: lists fetched by an older version get the pinyin of a few words put right (便宜 is "pián yi"), each noted in the list's record
    try { const repaired = repairReadings(); if (repaired) console.log(`Word lists: the pinyin of ${repaired} word${repaired === 1 ? '' : 's'} was corrected (see each list’s record of changes).`); } catch (e) { console.error(e); }
    // Without the dictionary the app still runs, but cannot fill in pinyin, breakdowns or suggestions.
    if (!db.prepare('SELECT 1 FROM ref.dict LIMIT 1').get()) {
      console.warn('\n⚠  The dictionary is empty. Stop the app (Ctrl+C), run `npm run setup`, then `npm start` again.\n');
    }
    resolve(server);
  }));
}

/**
 * Starts the app for someone at a terminal (`npm start`, `npm run sandbox`). By far the commonest
 * reason for a failed start is that the app is already open, so that is said in a sentence, with
 * the address, and not as a page of error text. (The double-click launcher has its own answer to
 * a busy port: scripts/launch.js.)
 */
export async function startInTerminal() {
  try { return await start(); } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e; // EADDRINUSE: another program is already listening on this port
    console.error(`Port ${e.port} is already in use: the app is probably running already. Open http://localhost:${e.port}, or stop the other copy first.`);
    process.exit(1);
  }
}

// Start straight away when run as `node server.js`, but not when another file imports this one
// (the tests, scripts/launch.js and scripts/sandbox.js do the starting themselves).
// realpathSync: compare real locations, so starting through a shortcut (symlink) still counts.
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await startInTerminal();
