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
import { hanChars, cardKey, autoPinyin, autoEnglish, numericToMarks, charTable, wordReadings } from './dictionary.js';
import { plainPinyin } from '../public/shared/pinyin.js';
import { httpError } from './errors.js';

// ASK_ABOVE: above this many new cards the page asks once more. MAX_FILE: a larger file is refused.
import { ASK_ABOVE, MAX_FILE } from '../public/shared/limits.js';
export { ASK_ABOVE, MAX_FILE };
const SAMPLE = 200, LISTED = 500; // how many rows the preview sends to the page: the first ones, and the ones not added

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
// the marked vowels, and the few marked consonants of sounds that have no vowel (嗯 is "ǹg")
const MARKED = 'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ';
const TONE = new RegExp(`[1-5${MARKED}]`), PIECE = new RegExp(`[a-zü${MARKED}]+[1-5]?`, 'g');
export function filePinyin(given, hanzi) {
  const chars = hanChars(hanzi);
  // "shéi/shuí": a list that gives two ways of saying a word; a card has room for one, so the first is taken
  const raw = String(given ?? '').normalize('NFC').trim().toLowerCase().replace(/u:|v/g, 'ü').split('/')[0];
  // The app's own reading is worked out only where it is needed: it is the slow part of reading a
  // long file (a dictionary lookup per word), and a file that brings its pinyin rarely needs it.
  if (!raw) return { pinyin: autoPinyin(hanzi), fits: null };
  if (!TONE.test(raw)) {
    const ours = autoPinyin(hanzi), letters = plainPinyin(raw);
    if (letters === plainPinyin(ours)) return { pinyin: ours, fits: true };
    // other letters than the app's first choice: the dictionary may know the word read that way too (便宜 "pianyi" is pián yi, cheap)
    const other = chars.length > 1 ? wordReadings(hanzi).find((r) => plainPinyin(r) === letters && r.split(' ').length === chars.length) : null;
    return other ? { pinyin: other, fits: true } : { pinyin: ours, fits: false };
  }
  const pieces = (raw.match(PIECE) || []).map((p) => (/[1-5]$/.test(p) ? numericToMarks(p) : p));
  // one piece per character, and each of them short enough to be a syllable (the longest is "zhuang", or "zhuangr")
  if (pieces.length === chars.length && pieces.every((p) => p.length <= 7)) return { pinyin: pieces.join(' '), fits: true };
  const joined = pieces.join('');
  const cut = chars.length <= 40 && joined.length <= 7 * chars.length ? cutByReadings(joined, chars) : null;
  return cut ? { pinyin: cut.join(' '), fits: true } : { pinyin: autoPinyin(hanzi), fits: false };
}

/**
 * Cuts pinyin written in one piece into one syllable per character: ("píngguǒ", [苹, 果]) -> ["píng", "guǒ"].
 * Where a syllable ends cannot be read off the letters ("xian" is one syllable or two), but the
 * characters say it: 苹 is read "ping", so the first four letters are its syllable. Only the letters
 * are compared; the tone is taken from the file as written. Tries each known reading of a character
 * and backs up when the rest no longer fits. null when no cut uses up the text exactly.
 */
let syllables; // every syllable Mandarin has, without tones: the ones the character table uses, about 400
function everySyllable() {
  if (syllables) return syllables;
  syllables = new Set(['r', 'ng', 'n', 'm', 'hm', 'hng', 'dei', 'zhei', 'shei', 'nei', 'lo', 'yo', 'o', 'ei']); // the few with no vowel, and a few spoken forms a table of characters may lack
  for (const row of charTable().values()) for (const reading of (row.pinyin ?? '').split(',')) { const plain = plainPinyin(reading); if (plain) syllables.add(plain); }
  return syllables;
}

/**
 * The same cut for a word with a reading the character table does not list. The table gives most
 * characters one reading (便 is "biàn" there), but words use others: 便宜 is "piányi", 大夫 "dàifu".
 * The file is right and the table is short, so here any real syllable is accepted for a character.
 * Letters alone can then be cut in more than one way ("fangan": fang-an or fan-gan), so the cut that
 * agrees with the table for the most characters wins, and if two cuts are equally good none is taken.
 * And the table must still agree for half of the characters, or this would accept anything.
 */
function cutBySyllables(joined, chars, lettersOf) {
  const real = everySyllable(), seen = new Map();
  // the best way to cut the text from `at` on for the characters from `i` on: { agree, cut, ways }, or null if there is none
  const best = (at, i) => {
    if (i === chars.length) return at === joined.length ? { agree: 0, cut: [], ways: 1 } : null;
    const key = at * 64 + i;
    if (seen.has(key)) return seen.get(key);
    const known = lettersOf(chars[i]);
    let top = null;
    for (let length = 1; length <= 6 && at + length <= joined.length; length++) { // no syllable is longer than "zhuang"
      const piece = joined.slice(at, at + length), letters = plainPinyin(piece);
      if (letters.length !== length || !real.has(letters)) continue;
      const rest = best(at + length, i + 1);
      if (!rest) continue;
      const agree = rest.agree + (known.includes(letters) ? 1 : 0);
      if (!top || agree > top.agree) top = { agree, cut: [piece, ...rest.cut], ways: rest.ways };
      else if (agree === top.agree) top.ways += rest.ways;
    }
    seen.set(key, top);
    return top;
  };
  const found = best(0, 0);
  // At least half of the characters must be read as the table reads them. Without that, any pinyin with
  // the right number of syllables would "fit" any word, and a file whose columns are shifted would go unnoticed.
  return found && found.ways === 1 && found.agree * 2 >= chars.length ? found.cut : null;
}

function cutByReadings(joined, chars) {
  const table = charTable();
  const lettersOf = (ch) => {
    // the character table's readings, and the dictionary's for the character standing alone (的 is "de" in the table; the dictionary also has dí and dì)
    const known = [...(table.get(ch)?.pinyin ?? '').split(','), ...wordReadings(ch)].map(plainPinyin).filter(Boolean);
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
  return walk(0, 0) ?? cutBySyllables(joined, chars, lettersOf);
}

/**
 * Reads the file into rows (readTable in lib/csv.js), and says of each what would happen to it:
 *   new    becomes a card
 *   have   you already have a card with these characters (noteId): left alone
 *   twice  the same characters as an earlier row of the file: the first one counts
 *   bad    not a card (why says what is wrong)
 * Returns { rows, columns, headerless, separator }.
 */
export function readCards(text, db = openDb()) {
  const { rows, ...file } = readTable(text);
  const have = db.prepare('SELECT id FROM notes WHERE card_key = ?');
  return { ...file, rows: rows.map(({ key, given, ...row }) => {
    if (row.status !== 'ok') return row;
    const mine = have.get(key);
    if (mine) return { row: row.row, hanzi: row.hanzi, english: row.english, status: 'have', noteId: mine.id };
    // half a card: asked "what does … mean?" with nothing to answer. Said with the same words as for a list from a link.
    if (!row.english && !autoEnglish(row.hanzi).english) return { row: row.row, hanzi: row.hanzi, english: '', status: 'bad', why: 'no meaning, and the dictionary does not know it' };
    const { pinyin, fits } = filePinyin(given, row.hanzi);
    return {
      ...row, status: 'new', pinyin,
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
  if (!fresh.length) throw httpError(409, 'You already have every card in this file.');
  if (fresh.length > ASK_ABOVE && sure !== true) throw httpError(409, `The file would add ${fresh.length} cards. Confirm to add that many.`);
  tx(db, () => {
    for (const r of fresh) createNote({ hanzi: r.hanzi, pinyin: r.pinyin, english: r.english, notes: r.notes, tags: [...tags, ...r.tags], source: 'import' }, db);
  });
  return { ...countOf(rows), added: fresh.length };
}
