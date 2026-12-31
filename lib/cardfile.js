// Many cards at once, from a file of your own (the "Add many from a file" part of the Add page).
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
import { parseCsv } from './wordlists.js';
import { tidyLine, tidyWord } from '../public/shared/tidy.js';
import { hanChars, cardKey, autoPinyin, autoEnglish, numericToMarks, charTable } from './dictionary.js';
import { plainPinyin } from '../public/shared/pinyin.js';
import { httpError } from './errors.js';

// ASK_ABOVE: above this many new cards the page asks once more. MAX_FILE: a larger file is refused.
import { ASK_ABOVE, MAX_FILE } from '../public/shared/limits.js';
export { ASK_ABOVE, MAX_FILE };
const MAX_HANZI = 200, MAX_MEANING = 500, MAX_NOTES = 2000; // characters; a longer field is not a flashcard field
const SAMPLE = 200, LISTED = 500; // how many rows the preview sends to the page: the first ones, and the ones not added

// The names a column may have in the file's first line, whatever the capitals.
const COLUMNS = {
  word: ['word', 'chinese', 'hanzi', 'characters', 'simplified', 'front', '中文', '汉字', '词', '词语'],
  pinyin: ['pinyin', 'reading', '拼音'],
  meaning: ['meaning', 'english', 'translation', 'definition', 'back', '意思', '英文', '翻译'],
  notes: ['notes', 'note', 'comment', '备注'],
  tags: ['tags', 'tag', '标签'],
};

/**
 * Which character separates the fields. A CSV file uses commas, but a spreadsheet set to a language
 * that writes numbers as "3,5" saves with semicolons, and "tab-separated" files use the tab key's
 * character. The first line decides: whichever of the three it holds most of.
 */
function separatorOf(text) {
  const first = text.slice(0, text.search(/[\r\n]|$/));
  const count = (sep) => first.split(sep).length - 1;
  return [',', ';', '\t'].reduce((best, sep) => (count(sep) > count(best) ? sep : best));
}

/**
 * The pinyin a card gets when the file gives one: { pinyin, fits }.
 * The app keeps pinyin as one syllable per character, with tone marks and spaces ("píng guǒ"). Files
 * write it in several ways, and each is brought to that form:
 *   "píng guǒ", "ping2 guo3"   already one piece per character: numbers become marks
 *   "píngguǒ"                  one piece: cut where each character's known readings say a syllable ends
 *   "pingguo"                  no tones at all: the dictionary's reading is used, since the tones are not there to keep
 * fits is false when the file's pinyin could not be matched to the characters; the dictionary's
 * reading is used then, and the preview says so. It is null when the file gave none.
 */
const TONE = /[1-5āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]/;
export function filePinyin(given, hanzi) {
  const ours = autoPinyin(hanzi), chars = hanChars(hanzi);
  const raw = String(given ?? '').normalize('NFC').trim().toLowerCase().replace(/u:|v/g, 'ü');
  if (!raw) return { pinyin: ours, fits: null };
  if (!TONE.test(raw)) return { pinyin: ours, fits: plainPinyin(raw) === plainPinyin(ours) };
  const pieces = (raw.match(/[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+[1-5]?/g) || []).map((p) => (/[1-5]$/.test(p) ? numericToMarks(p) : p));
  if (pieces.length === chars.length) return { pinyin: pieces.join(' '), fits: true };
  const cut = chars.length <= 40 ? cutByReadings(pieces.join(''), chars) : null;
  return cut ? { pinyin: cut.join(' '), fits: true } : { pinyin: ours, fits: false };
}

/**
 * Cuts pinyin written in one piece into one syllable per character: ("píngguǒ", [苹, 果]) -> ["píng", "guǒ"].
 * Where a syllable ends cannot be read off the letters ("xian" is one syllable or two), but the
 * characters say it: 苹 is read "ping", so the first four letters are its syllable. Only the letters
 * are compared; the tone is taken from the file as written. Tries each known reading of a character
 * and backs up when the rest no longer fits. null when no cut uses up the text exactly.
 */
function cutByReadings(joined, chars) {
  const table = charTable();
  const lettersOf = (ch) => {
    const known = (table.get(ch)?.pinyin ?? '').split(',').map(plainPinyin).filter(Boolean);
    return [...new Set(ch === '儿' ? [...known, 'r'] : known)]; // 儿 at the end of a word is often just "r" (wánr)
  };
  const walk = (at, i) => {
    if (i === chars.length) return at === joined.length ? [] : null;
    for (const letters of lettersOf(chars[i])) {
      const piece = joined.slice(at, at + letters.length); // a marked vowel is one character, so the lengths agree
      if (plainPinyin(piece) !== letters) continue;
      const rest = walk(at + letters.length, i + 1);
      if (rest) return [piece, ...rest];
    }
    return null;
  };
  return walk(0, 0);
}

/**
 * Reads the file into rows, and says of each what would happen to it:
 *   new    becomes a card
 *   have   you already have a card with these characters (noteId): left alone
 *   twice  the same characters as an earlier row of the file: the first one counts
 *   bad    not a card (why says what is wrong)
 * Returns { rows, columns, headerless, separator }. The file is somebody else's text as far as
 * the app can tell, so nothing in it is trusted: every field is checked and limited.
 */
export function readCards(text, db = openDb()) {
  if (typeof text !== 'string') throw httpError(400, 'No file was sent.');
  if (Buffer.byteLength(text) > MAX_FILE) throw httpError(413, `The file is larger than ${MAX_FILE / 1024 / 1024} MB, which no list of words should be. (The limit is MAX_FILE in public/shared/limits.js.)`);
  if (text.includes('\uFFFD')) throw httpError(400, 'The file could not be read as text. In your spreadsheet, save it as "CSV UTF-8".');
  const separator = separatorOf(text.replace(/^\uFEFF/, ''));
  const table = parseCsv(text, separator);
  if (!table.length) throw httpError(400, 'The file is empty.');

  // Which column is which: named in the first line, or, when the first line is already a card, by position.
  const names = table[0].map((cell) => cell.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(COLUMNS).map(([field, aliases]) => [field, names.findIndex((n) => aliases.includes(n))]));
  let headerless = false;
  if (at.word < 0) {
    if (!hanChars(table[0][0] ?? '').length) {
      throw httpError(400, 'The file has no column of Chinese. Its first line should name the columns, for example: Word,Pinyin,Meaning');
    }
    headerless = true;
    const width = Math.max(...table.slice(0, 20).map((row) => row.length));
    Object.assign(at, width >= 3 ? { word: 0, pinyin: 1, meaning: 2, notes: -1, tags: -1 } : { word: 0, pinyin: -1, meaning: width === 2 ? 1 : -1, notes: -1, tags: -1 });
  }
  const cell = (row, i) => (i < 0 ? '' : tidyLine(row[i] ?? '')); // also drops what cannot be seen (shared/tidy.js)
  const have = db.prepare('SELECT id FROM notes WHERE card_key = ?');
  const seen = new Set();
  const rows = (headerless ? table : table.slice(1)).map((row, i) => {
    const hanzi = tidyWord(cell(row, at.word)), english = cell(row, at.meaning), notes = cell(row, at.notes);
    const out = { row: i + (headerless ? 1 : 2), hanzi: hanzi.slice(0, MAX_HANZI), english: english.slice(0, MAX_MEANING) };
    const bad = (why) => ({ ...out, status: 'bad', why });
    const key = cardKey(hanzi);
    if (!key) return bad(hanzi ? 'no Chinese characters' : 'no Chinese');
    if (hanzi.length > MAX_HANZI) return bad(`the Chinese is longer than ${MAX_HANZI} characters`);
    if (english.length > MAX_MEANING) return bad(`the meaning is longer than ${MAX_MEANING} characters`);
    if (notes.length > MAX_NOTES) return bad(`the notes are longer than ${MAX_NOTES} characters`);
    if (seen.has(key)) return { ...out, status: 'twice' };
    seen.add(key);
    const mine = have.get(key);
    if (mine) return { ...out, status: 'have', noteId: mine.id };
    const { pinyin, fits } = filePinyin(cell(row, at.pinyin), hanzi);
    return {
      ...out, status: 'new', pinyin, notes,
      tags: cell(row, at.tags).split(/[;,]/).map((t) => t.trim()).filter(Boolean).slice(0, 10),
      pinyinReplaced: fits === false, // the file's pinyin did not fit the characters: the dictionary's is used
      guessed: !english,              // no meaning in the file: the dictionary's is used, and the card is flagged "check"
    };
  });
  if (!rows.length) throw httpError(400, 'The file names its columns but holds no cards.');
  const named = (i) => (i < 0 ? null : headerless ? `column ${i + 1}` : table[0][i].trim());
  return { rows, separator, headerless, columns: { word: named(at.word), pinyin: named(at.pinyin), meaning: named(at.meaning), notes: named(at.notes), tags: named(at.tags) } };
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
    sample: rows.slice(0, SAMPLE).map((r) => (r.guessed ? { ...r, english: autoEnglish(r.hanzi).english } : r)),
    notAdded: rows.filter((r) => r.status !== 'new').slice(0, LISTED),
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
  if (!fresh.length) throw httpError(409, 'The file holds no card you do not already have.');
  if (fresh.length > ASK_ABOVE && sure !== true) throw httpError(409, `The file would add ${fresh.length} cards. Confirm to add that many.`);
  tx(db, () => {
    for (const r of fresh) createNote({ hanzi: r.hanzi, pinyin: r.pinyin, english: r.english, notes: r.notes, tags: [...tags, ...r.tags], source: 'import' }, db);
  });
  return { ...countOf(rows), added: fresh.length };
}
