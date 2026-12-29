// Shared set-up for the tests. Every test file imports this FIRST.
//
// It points the app at a brand-new temporary data folder (with a copy of the dictionary), so tests
// never touch your real cards. This has to happen before any file from lib/ is loaded, because
// lib/db.js reads MANDARIN_DATA_DIR once, when it is first imported. That is also why this file
// loads lib/ only inside its functions, never at the top.
//
// `node --test` runs each test file as a separate program, so each file gets its own empty deck.
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-test-'));
copyFileSync(new URL('../data/reference.db', import.meta.url), path.join(dir, 'reference.db'));
process.env.MANDARIN_DATA_DIR = dir;
// The folder holds a 15 MB copy of the dictionary, so it is deleted when this test file's program ends.
process.on('exit', () => rmSync(dir, { recursive: true, force: true }));
// Safety net: no test may reach an AI, even through the server and even with a key in .env.
process.env.MANDARIN_NO_AI = '1';
// A key saved by a test goes here, never into your real .env.
process.env.MANDARIN_ENV_FILE = path.join(dir, '.env');

export const DAY = 86400000, MIN = 60000; // milliseconds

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

/** Noon on a day far in the future, a different one each call, so "today" holds no earlier reviews. */
let week = 0;
export function quietDay() {
  const d = new Date(Date.now() + (1000 + 30 * week++) * DAY);
  d.setHours(12, 0, 0, 0);
  return d.getTime();
}
