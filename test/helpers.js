// Shared set-up for the tests. Every test file imports this FIRST.
//
// It points the app at a brand-new temporary data folder (with a copy of the dictionary), so tests
// never touch your real cards. This has to happen before any file from lib/ is loaded, because
// lib/db.js reads MANDARIN_DATA_DIR once, when it is first imported. That is also why this file
// loads lib/ only inside its functions, never at the top. Import nothing of the app or its scripts here: a file that
// waits for something while loading (a top-level await) lets the others load first, before the lines below have run.
// In the sibling app that once emptied a real deck. lib/throwaway.js now stops a test that would use one, and so does
// the check in afterEach().
//
// `node --test` runs each test file as a separate program, so each file gets its own empty deck.
import { afterEach } from 'node:test';
import { mkdtempSync, copyFileSync, existsSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';

// The tests use the real dictionary (data/reference.db), not a small made-up one: what they check
// is the app's behaviour with the data it really runs on. So the dictionary must be built first,
// and a test that names a pinyin or a meaning depends on what the three datasets say today.
const dictionary = new URL('../data/reference.db', import.meta.url);
/** Does it hold words? A set-up that was cut off can leave the file without any. (Looked at here, without the app's own code: see the top.) */
function holdsWords(file) {
  if (!existsSync(file)) return false;
  let db;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    return Boolean(db.prepare('SELECT 1 FROM dict LIMIT 1').get());
  } catch { return false; } finally { db?.close(); }
}
if (!holdsWords(dictionary)) {
  console.error('\nThe tests need the dictionary, which is not built yet. Run "npm run setup" once, then "npm test" again.\n');
  process.exit(1);
}
const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-test-'));
copyFileSync(dictionary, path.join(dir, 'reference.db'));
process.env.MANDARIN_DATA_DIR = dir;
// The dictionary is named outright too, and not left to be found in that folder: a program that a test starts with a
// deck in a folder of its own then still reads this copy, and a value left in the environment from outside cannot win.
process.env.MANDARIN_REF_DB = path.join(dir, 'reference.db');
// The folder holds a 15 MB copy of the dictionary, so it is deleted when this test file's program ends.
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
// Safety net: no test may reach an AI, even through the server and even with a key in .env.
process.env.MANDARIN_NO_AI = '1';
// Nor may the app go and ask the internet whether a word list has changed (server.js, checkListsQuietly).
process.env.MANDARIN_NO_LIST_CHECK = '1';
// A key saved by a test goes here, never into your real .env.
process.env.MANDARIN_ENV_FILE = path.join(dir, '.env');

export const DAY = 86400000, MIN = 60000; // milliseconds

// After every test the deck is emptied: cards, reviews, tags, texts, lists, settings, saved answers.
// So each test starts from an empty deck whatever the one before it did, and a test that fails
// half-way (before its own tidying up) cannot make the tests after it fail too.
// Only your data's tables are emptied; the dictionary (the tables under `ref.`) is left alone.
afterEach(async () => {
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  // Asked of the open deck itself, whatever the settings above say: only this test file's own deck is ever emptied.
  const { file } = db.prepare('PRAGMA database_list').all().find((d) => d.name === 'main');
  if (!file.startsWith(realpathSync(dir) + path.sep)) throw new Error(`Nothing was emptied: ${file} is not the deck of this test.`);
  const tables = db.prepare("SELECT name FROM main.sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  db.exec('PRAGMA foreign_keys = OFF'); // the order of emptying then does not matter
  try { for (const { name } of tables) db.exec(`DELETE FROM main."${name}"`); } finally { db.exec('PRAGMA foreign_keys = ON'); }
});

/** A card that has never been studied, for tests of the memory model. */
export const fresh = { state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last_review: null };

/**
 * Creates the given notes, runs the test body, then deletes them again, so tests do not leave
 * cards behind for each other.   list: [['你好', 'hello'], …]
 * The body receives { ids, db, cardOf(noteId, direction) }.
 */
export async function withNotes(list, fn) {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb();
  const ids = list.map(([hanzi, english]) => createNote({ hanzi, english }));
  const cardOf = (noteId, direction) => db.prepare('SELECT * FROM cards WHERE note_id = ? AND direction = ?').get(noteId, direction);
  try { await fn({ ids, db, cardOf }); } finally { ids.forEach((id) => deleteNote(id)); }
}

/**
 * Runs the body as if this computer were in the time zone `zone` (such as 'Europe/London'), then puts the
 * zone back. Node takes a new TZ at once, so dates made inside the body follow that zone's clock changes.
 */
export async function inZone(zone, fn) {
  const before = process.env.TZ;
  process.env.TZ = zone;
  try { return await fn(); } finally { if (before === undefined) delete process.env.TZ; else process.env.TZ = before; }
}

/** Noon on a day far in the future, a different one each call, so "today" holds no earlier reviews. */
let week = 0;
export function quietDay() {
  const d = new Date(Date.now() + (1000 + 30 * week++) * DAY);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}

/**
 * Starts the app's server on a free port, runs the test body, and stops the server again, also
 * when the body fails. The body receives { base, port }: base is 'http://127.0.0.1:<port>'.
 */
export async function withServer(fn) {
  const { start } = await import('../server.js');
  const server = await start(0); // port 0: the system picks a free one
  const { port } = server.address();
  try { return await fn({ base: `http://127.0.0.1:${port}`, port }); } finally { await new Promise((done) => server.close(done)); }
}

// ---------- a pretend AI ----------
// No test reaches a real AI. The ones that exercise the AI code set a made-up key (withKeys) and
// replace fetch, the function every request to a provider goes through (withFakeAi).
const KEY_NAMES = ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY'];
export const fakeKey = (end = '') => 'test-key-' + 'x'.repeat(30) + end;

/** Runs `work` with only the given keys set, then puts the real environment and the AI settings back. */
export async function withKeys(keys, work) {
  const { getSettings, setSettings } = await import('../lib/db.js');
  const before = Object.fromEntries(KEY_NAMES.map((k) => [k, process.env[k]]));
  const { provider, models, interests, suggestPrompt } = getSettings();
  const put = (values) => KEY_NAMES.forEach((k) => { if (values[k] === undefined) delete process.env[k]; else process.env[k] = values[k]; });
  put(keys);
  try { return await work(); } finally {
    put(before);
    process.env.MANDARIN_NO_AI = '1';
    delete process.env.MANDARIN_SANDBOX;
    rmSync(process.env.MANDARIN_ENV_FILE, { force: true });
    setSettings({ provider, models, interests, suggestPrompt });
  }
}

/**
 * Lets the AI code run against `answer` instead of the internet. `answer(request, n)` gets the n-th
 * request ({ url, headers, body, text }: body is the JSON that was sent, text the same as a string)
 * and returns { status = 200, json }. `work` receives the list of requests sent so far.
 */
export async function withFakeAi(answer, work) {
  const real = globalThis.fetch, sent = [];
  globalThis.fetch = async (url, init) => {
    const request = { url: String(url), headers: Object.fromEntries(new Headers(init.headers)), body: JSON.parse(init.body), text: init.body };
    sent.push(request);
    const { status = 200, json } = answer(request, sent.length);
    return new Response(JSON.stringify(json), { status, headers: { 'content-type': 'application/json' } });
  };
  process.env.MANDARIN_NO_AI = '0';
  try { return await work(sent); } finally { globalThis.fetch = real; process.env.MANDARIN_NO_AI = '1'; }
}

/** How each provider wraps the text of an answer: REPLY.anthropic('{"english": "cat"}') */
export const REPLY = {
  anthropic: (text) => ({ id: 'm', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
  openai: (text) => ({ id: 'r', object: 'response', created_at: 1, status: 'completed', model: 'm', output: [{ id: 'o', type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] }], usage: { input_tokens: 1, output_tokens: 1 } }),
  google: (text) => ({ candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP', index: 0 }], usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } }),
};
