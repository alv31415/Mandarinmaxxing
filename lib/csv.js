// Reads a list of words written as a table: a CSV file, one word per line.
//
//   Word,Pinyin,Meaning
//   苹果,píngguǒ,apple
//   打,dǎ,"to hit, to strike"
//
// This is the only place that understands such a table, whoever sent it. It knows nothing about your
// deck: text in, rows out. Two things use it: lib/cardfile.js, for a file of your own (the Add page),
// and lib/wordlists.js, for a word list at a link you gave (the Discover page).
// The text is somebody else's as far as the app can tell, so nothing in it is trusted: every field is
// checked and has a longest length, and a row that cannot be a card is reported with the reason.
// Nothing in a file is ever run: it is read as text, cut into fields, and stored as text.
import { hanChars, cardKey } from '../public/shared/pinyin.js';
import { tidyLine, tidyWord } from '../public/shared/tidy.js';
import { MAX_FILE } from '../public/shared/limits.js';
import { httpError } from './errors.js';

const MAX_HANZI = 200, MAX_MEANING = 500, MAX_NOTES = 2000; // characters; a longer field is not a flashcard field
const MAX_PINYIN = 2000; // room for the longest Chinese allowed, at one syllable per character
const MAX_TAGS = 10; // for one card

// The names a column may have in the file's first line, whatever the capitals.
const COLUMNS = {
  word: ['word', 'words', 'chinese', 'hanzi', 'characters', 'simplified', 'vocabulary', 'front', '中文', '汉字', '汉语', '词', '词语', '词汇', '单词', '生词', '字'],
  pinyin: ['pinyin', 'reading', 'pronunciation', '拼音', '读音'],
  meaning: ['meaning', 'meanings', 'english', 'translation', 'definition', 'gloss', 'back', '意思', '英文', '英语', '翻译', '释义', '解释'],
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
 * A CSV file as rows of fields. CSV is a table written as text: one row per line, fields separated
 * by commas. A field that itself contains a comma is wrapped in double quotes ("to hit, to strike"),
 * and a double quote inside such a field is written twice.
 *   sep  the character between fields: a comma, or what some programs write instead (lib/cardfile.js)
 * A quote wraps a field only when it opens it: in  say "hi"  the quotes are part of the text.
 * A wrapping quote that is never closed is refused (400), naming the line where it opens. Reading
 * on would take the rest of the file, commas and line ends included, as one field: every later
 * row would vanish into a single card without a word of warning.
 */
export function parseCsv(text, sep = ',') {
  const rows = [];
  let row = [], field = '', quoted = false;
  let line = 1, opened = 0; // the line being read (counted from 1), and the line where the open quote began
  const src = String(text).replace(/^\uFEFF/, ''); // some files start with an invisible "byte order mark"
  const endRow = () => {
    row.push(field); field = '';
    if (row.some((f) => f !== '')) rows.push(row);
    row = [];
  };
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const newLine = c === '\n' || (c === '\r' && src[i + 1] !== '\n'); // Windows ends a line with \r\n: counted once, at the \n
    if (newLine) line++;
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && !field.trim()) { quoted = true; opened = line; field = ''; }
    else if (c === sep) { row.push(field); field = ''; }
    else if (newLine) endRow();
    else if (c !== '\r') field += c;
  }
  if (quoted) throw httpError(400, `A double quote opened on line ${opened} is never closed, so the file cannot be read past it. Close it, or remove it, and try again.`, { line: opened });
  endRow();
  return rows;
}

/**
 * The words of a table: { rows, columns, headerless, separator }.
 *   rows     [{ row, key, hanzi, given, english, notes, tags, status }] with status
 *              'ok'     a word ('' for what the file does not give; `given` is its pinyin as the file wrote it)
 *              'twice'  the same characters as an earlier row: the first one counts
 *              'bad'    not a word; `why` says what is wrong
 *   columns  { word, pinyin, meaning, notes, tags }: what each was read from, null when the file has no such column
 */
export function readTable(text) {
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
  const seen = new Set();
  const rows = (headerless ? table : table.slice(1)).map((row, i) => {
    const hanzi = tidyWord(cell(row, at.word)), english = cell(row, at.meaning), notes = cell(row, at.notes), key = cardKey(hanzi);
    // cut to length, so that a row that is refused for being too long can still be shown
    const out = { row: i + (headerless ? 1 : 2), key, hanzi: hanzi.slice(0, MAX_HANZI), english: english.slice(0, MAX_MEANING) };
    const bad = (why) => ({ ...out, status: 'bad', why });
    if (!key) return bad(hanzi ? 'no Chinese characters' : 'no Chinese');
    if (hanzi.length > MAX_HANZI) return bad(`the Chinese is longer than ${MAX_HANZI} characters`);
    if (english.length > MAX_MEANING) return bad(`the meaning is longer than ${MAX_MEANING} characters`);
    if (notes.length > MAX_NOTES) return bad(`the notes are longer than ${MAX_NOTES} characters`);
    const given = cell(row, at.pinyin);
    if (given.length > MAX_PINYIN) return bad(`the pinyin is longer than ${MAX_PINYIN} characters`);
    if (seen.has(key)) return { ...out, status: 'twice' };
    seen.add(key);
    const tags = cell(row, at.tags).split(/[;,]/).map((t) => t.trim()).filter(Boolean).slice(0, MAX_TAGS);
    return { ...out, status: 'ok', given, notes, tags };
  });
  if (!rows.length) throw httpError(400, 'The file names its columns but holds no cards.');
  const named = (i) => (i < 0 ? null : headerless ? `column ${i + 1}` : table[0][i].trim());
  return { rows, separator, headerless, columns: { word: named(at.word), pinyin: named(at.pinyin), meaning: named(at.meaning), notes: named(at.notes), tags: named(at.tags) } };
}
