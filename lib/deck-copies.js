// Copies of the whole deck, each in a file named after the moment it was made: deck-<time>.db.
//
// The app makes one by itself before it does something to the deck that cannot be taken back:
//   data/earlier/         before a backup replaces the deck  (lib/backup.js)
//   data/before-upgrade/  before a new version of the app changes the deck's tables  (openDb() in lib/db.js)
// Each folder keeps its last five. This file makes the copies, lists them and decides which one goes.
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const KEEP = 5; // how many copies a folder keeps; the oldest goes when there are more

export const copyFile = (folder, at) => path.join(folder, `deck-${at}.db`);

/** The copies in a folder, newest first: [{ at }], where `at` is when the copy was made (from its name). */
export const copiesIn = (folder) => (existsSync(folder) ? readdirSync(folder) : [])
  .map((name) => /^deck-(\d{1,15})\.db$/.exec(name)).filter(Boolean).map((m) => ({ at: Number(m[1]) })).sort((a, b) => b.at - a.at);

/** Puts a copy of the open deck into the folder, and returns its path. If it cannot be made whole, nothing is left of it. */
export function keepCopy(db, folder) {
  mkdirSync(folder, { recursive: true });
  const file = copyFile(folder, Date.now());
  if (existsSync(file)) throw new Error(`${file} exists already`); // asked first, so that the line below never deletes an older copy
  try { db.prepare('VACUUM INTO ?').run(file); } // a complete copy: see backupFile() in lib/db.js
  catch (e) { rmSync(file, { force: true }); throw e; }
  return file;
}

/**
 * Deletes the oldest copies beyond the last five.
 * A copy dated in the future was made while the computer's clock was wrong. Counted with the others it
 * would be "newer" than the one just made, and five of them would push that one out at once. So it is
 * neither counted nor deleted until its date has come.
 */
export function dropOldCopies(folder, now = Date.now()) {
  for (const { at } of copiesIn(folder).filter((c) => c.at <= now).slice(KEEP)) rmSync(copyFile(folder, at), { force: true });
}
