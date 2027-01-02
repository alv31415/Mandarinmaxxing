// Many cards at once, from a file of your own (the "Import cards from a file" part of the Add page).
//
// The file is a table written as text, one card per line (a CSV file, which any spreadsheet can save):
//
//   Word,Pinyin,Meaning
//   苹果,píngguǒ,apple
//   打,dǎ,"to hit, to strike"
//
// Only the column with the Chinese is required. Everything else the app can fill in, as it does when
// you add a card by hand: pinyin from the dictionary, and a meaning from the dictionary too, flagged
// "check" on the card because it is a guess.
//
// Nothing here is stored before you have seen it. previewFile() reads the file and says what would
// happen to every row; importFile() does it, in one transaction (all the cards or none). Both read
// the file the same way (readCards), so the preview is what happens. The cards made are ordinary
// cards of your own (notes.source = 'import'): no list, no pace of their own. They wait as new cards
// and come in under your daily limit for new cards.
import { openDb, tx } from './db.js';
import { createNote } from './notes.js';
import { readTable } from './csv.js';
import { autoEnglish } from './dictionary.js';
import { filePinyin } from './file-pinyin.js';
import { httpError } from './errors.js';

// ASK_ABOVE: above this many new cards the page asks once more. MAX_FILE: a larger file is refused.
import { ASK_ABOVE, MAX_FILE } from '../public/shared/limits.js';
export { ASK_ABOVE, MAX_FILE };
const SAMPLE = 200, LISTED = 500; // how many rows the preview sends to the page: the first ones, and the ones not added

/**
 * Reads the file into rows (readTable in lib/csv.js), and says of each what would happen to it:
 *   new    becomes a card
 *   have   you already have a card with these characters (noteId): left alone
 *   twice  the same characters as an earlier row of the file: the first one counts
 *   bad    not a card (why says what is wrong)
 * Returns { rows, columns, headerless, separator, extra }.
 */
export function readCards(text, db = openDb()) {
  const { rows, ...file } = readTable(text);
  const have = db.prepare('SELECT id FROM notes WHERE card_key = ?');
  return { ...file, rows: rows.map(({ key, given, ...row }) => {
    if (row.status !== 'ok') return row;
    const mine = have.get(key);
    if (mine) return { row: row.row, hanzi: row.hanzi, english: row.english, status: 'have', noteId: mine.id };
    // half a card: asked "what does … mean?" with nothing to answer. Said with the same words as for a list from a link.
    const { pinyin, fits } = filePinyin(given, row.hanzi);
    // No meaning in the file: the dictionary's, for the word as the file's pinyin reads it (便宜 "piányi" is "cheap", not "convenient").
    const guess = row.english ? '' : autoEnglish(row.hanzi, fits ? pinyin : '').english;
    if (!row.english && !guess) return { row: row.row, hanzi: row.hanzi, english: '', status: 'bad', why: 'no meaning, and the dictionary does not know it' };
    return {
      ...row, status: 'new', pinyin, ...(row.english ? {} : { guess }), // guess: shown in the preview; the card gets the same one when it is made
      pinyinReplaced: fits === false, // the file's pinyin did not fit the characters: the dictionary's is used
      guessed: !row.english,          // no meaning in the file: the dictionary's is used, and the card is flagged "check"
    };
  }) };
}

const countOf = (rows) => {
  const n = { rows: rows.length, new: 0, have: 0, twice: 0, bad: 0, guessed: 0, pinyinReplaced: 0 };
  for (const r of rows) { n[r.status]++; if (r.guessed) n.guessed++; if (r.pinyinReplaced) n.pinyinReplaced++; }
  return n;
};

/**
 * What adding this file would do, for the page to show before anything is stored: the numbers, the
 * first rows as the app read them, and the rows that would not be added, each with its reason.
 * (Not every row is sent: a file can have more rows than a page can usefully show.)
 */
export function previewFile(text, db = openDb()) {
  const { rows, ...file } = readCards(text, db);
  return {
    ...file, counts: countOf(rows),
    // a row without a meaning shows the one the dictionary would give it, so the guess can be judged before it is a card
    sample: rows.slice(0, SAMPLE).map(({ guess, ...r }) => (r.guessed ? { ...r, english: guess } : r)),
    notAdded: rows.filter((r) => r.status !== 'new').slice(0, LISTED), // (none of these has a `guess`: only a new row does)
  };
}

/**
 * Adds the file's new cards, all of them or (if anything fails) none. Returns the same numbers as
 * the preview, plus `added`.
 *   tags  given to every card added, besides the row's own
 *   sure  must be true above ASK_ABOVE new cards: the page has asked
 */
export function importFile(text, { tags = [], sure = false } = {}, db = openDb()) {
  if (!Array.isArray(tags) || tags.some((t) => typeof t !== 'string')) throw httpError(400, 'tags must be a list of names.');
  const { rows } = readCards(text, db);
  const fresh = rows.filter((r) => r.status === 'new');
  if (!fresh.length) throw httpError(409, 'You already have every card in this file.');
  if (fresh.length > ASK_ABOVE && sure !== true) throw httpError(409, `The file would add ${fresh.length} cards. Confirm to add that many.`);
  tx(db, () => {
    for (const r of fresh) createNote({ hanzi: r.hanzi, pinyin: r.pinyin, english: r.english, notes: r.notes, tags: [...tags, ...r.tags], source: 'import' }, db);
  });
  return { ...countOf(rows), added: fresh.length };
}
