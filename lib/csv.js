// Reads a list of words written as a table: a CSV file, one word per line.
//
//   Word,Pinyin,Meaning
//   苹果,píngguǒ,apple
//   打,dǎ,"to hit, to strike"
//
// This is the only place that understands such a table, whoever sent it. It knows nothing about your
// deck: text in, rows out. (It asks the dictionary one thing: whether a field is the pinyin of the word beside it.) Two things use it: lib/cardfile.js, for a file of your own (the Add page),
// and lib/list-sources.js, for a word list at a link you gave (the Discover page).
// The text is somebody else's as far as the app can tell, so nothing in it is trusted: every field is
// checked and has a longest length, and a row that cannot be a card is reported with the reason.
// Nothing in a file is ever run: it is read as text, cut into fields, and stored as text.
import { HAN, MARKS, hanChars, cardKey, plainPinyin } from '../public/shared/pinyin.js';
import { tidyLine, tidyWord } from '../public/shared/tidy.js';
import { MAX_FILE } from '../public/shared/limits.js';
import { httpError } from './errors.js';
import { filePinyin } from './file-pinyin.js';

const MAX_HANZI = 200, MAX_MEANING = 500, MAX_NOTES = 2000; // characters; a longer field is not a flashcard field
const MAX_PINYIN = 2000; // room for the longest Chinese allowed, at one syllable per character
const MAX_TAGS = 10; // for one card
const EXTRA_LISTED = 5; // how many of the rows with too many fields are named by their number

// The names a column may have in the file's first line, whatever the capitals, with or without tone marks
// ("Pīnyīn"), and written in one word or several ("Pin yin", "Simplified Chinese": compared as "pinyin", "simplifiedchinese").
const COLUMNS = {
  word: ['word', 'words', 'chinese', 'mandarin', 'hanzi', 'character', 'characters', 'simplified', 'simplifiedchinese', 'term', 'vocabulary', 'front',
    '中文', '汉字', '汉语', '简体', '简体字', '简体中文', '词', '词语', '词汇', '单词', '生词', '字'],
  pinyin: ['pinyin', 'reading', 'pronunciation', 'romanization', '拼音', '读音'],
  meaning: ['meaning', 'meanings', 'english', 'englishmeaning', 'translation', 'englishtranslation', 'definition', 'definitions', 'gloss', 'back', '意思', '英文', '英语', '翻译', '释义', '解释'],
  notes: ['notes', 'note', 'comment', '备注'],
  tags: ['tags', 'tag', '标签'],
};

/**
 * A column name as the list above writes it: small letters, no tone marks, and nothing between its words.
 * tidyLine() drops characters that cannot be seen, which some programs put beside a name. normalize('NFD')
 * splits "ī" into an "i" and a separate accent character, and \p{M} is every such accent, so "Pīnyīn"
 * becomes "pinyin". Chinese names pass through unchanged.
 */
const plainName = (name) => tidyLine(name).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').normalize('NFC').replace(/[\s_.-]+/g, '');
/** Which field a column name stands for ('word', 'pinyin', …), or undefined when it is not a column name. */
const fieldOf = (name) => Object.keys(COLUMNS).find((field) => COLUMNS[field].includes(plainName(name)));
const TONE_MARK = new RegExp(`[${Object.values(MARKS).map((vowel) => vowel.slice(0, 4)).join('')}]`); // ā á ǎ à and the like
/** Does this cell write tones, as marks or as numbers: "zì", "sheng1"? */
const hasTones = (cell) => TONE_MARK.test(cell) || /[aeiouü][a-zü]*[1-5]/.test(cell);
/** Is this cell pinyin with its tones and nothing else: "zì", "sheng1 ci2"? (Not the word Pinyin itself, even written "Pīnyīn".) */
const isPinyin = (cell) => /^[\p{Script=Latin}' \d]+$/u.test(cell) && hasTones(cell) && !fieldOf(plainPinyin(cell).replace(/\s/g, ''));
/**
 * What the second field of a row is, beside its word. One of three answers:
 *   'pinyin'  it has tones, whatever else is written with them ("nǐ hǎo", "Wǒ shì xuésheng.", "/nǐ hǎo/",
 *             "nǐ hǎo (v.)"), or its letters are how the dictionary reads the word ("ni hao", "/ni hao/",
 *             "(ni hao)", and "ni hao (v.)": a note in brackets is set aside)
 *   'name'    how the word is read, with a capital and no tones: "Beijing" beside 北京 is its pinyin and its
 *             English, so it says nothing either way
 *   'text'    anything else: a meaning
 * Letters alone say little ("long" and "he" are English words and pinyin syllables), which is why the
 * dictionary is asked (filePinyin) whether the word is read that way.
 */
function secondField(cell, word) {
  if (hasTones(cell)) return 'pinyin';
  const letters = (text) => text.replace(/[^\p{L}' ]/gu, ' '); // nothing but its letters
  const read = [cell.replace(/[(（].*?[)）]/g, ' '), cell].some((text) => filePinyin(letters(text), word).fits === true);
  if (!read) return 'text';
  return /^\p{Lu}/u.test(cell) ? 'name' : 'pinyin';
}

/**
 * Is this first line, in which a column name was found, really a card? 字, 中文 and 单词 are names a column
 * may have, and they are also words people learn. Two things give a card away:
 *   - its pinyin stands beside it ("字,zì,character"): nobody names a column "zì";
 *   - the only column named is named twice, once in Chinese and once not ("单词,word"): that is a word and its
 *     translation. Column names say what each column is, so two of them name two different columns ("中文,English").
 * And when the line names two different columns it is column names, whatever else stands on it: in
 * "汉字,拼音,意思,Lesson2" the last name only looks like pinyin with a tone number.
 * A file without column names is read by position, Chinese first, so the line must start with the Chinese.
 */
function isCardAboutWords(names) {
  if (!HAN.test(names[0] ?? '') || !fieldOf(names[0])) return false;
  const known = names.filter(fieldOf), fields = new Set(known.map(fieldOf));
  if (fields.size > 1) return false;
  if (names.slice(1).some(isPinyin)) return true;
  return known.length > 1 && known.some((name) => !HAN.test(name));
}

/**
 * Which character separates the fields. A CSV file uses commas, but a spreadsheet set to a language
 * that writes numbers as "3,5" saves with semicolons, and "tab-separated" files use the tab key's
 * character. Meanings hold commas and semicolons too ("打;to hit, to strike"), so how
 * many there are says little. What sets the separator apart is that every line has it. So, looking at the first
 * lines and not inside quotes, the best of the three is, in this order:
 *   1. the one on the most lines
 *   2. a tab, which nobody writes inside a meaning
 *   3. the one whose number differs least from line to line
 *   4. the one that comes first in the first line: a meaning only starts after the separator
 */
function separatorOf(text) {
  const lines = text.slice(0, 50_000).split(/[\r\n]+/).filter((line) => line.trim()).slice(0, 20).map((line) => line.replace(/"[^"]*"/g, ''));
  const score = (sep) => {
    const counts = lines.map((line) => line.split(sep).length - 1).filter(Boolean);
    const place = (lines[0] ?? '').indexOf(sep);
    return { sep, on: counts.length, tab: sep === '\t' ? 1 : 0, spread: Math.max(0, ...counts) - Math.min(...counts), place: place < 0 ? Infinity : place };
  };
  const [best] = [',', ';', '\t'].map(score).filter((s) => s.on)
    .sort((a, b) => b.on - a.on || b.tab - a.tab || a.spread - b.spread || a.place - b.place);
  return best?.sep ?? ','; // none at all: a single column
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
  if (quoted) throw httpError(400, `There’s an unclosed double quote on line ${opened}. Fix it and try again.`, { line: opened });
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
 *   extra    { count, rows, separator }: the rows with more fields than the file has columns, by their number in
 *            the preview (the first few). That is nearly always a comma inside a meaning without quotes around it
 *            ("打,to hit, to play"): the row is still read, but what comes after the comma is not where it belongs.
 */
export function readTable(text) {
  if (typeof text !== 'string') throw httpError(400, 'No file was sent.');
  if (Buffer.byteLength(text) > MAX_FILE) throw httpError(413, `The file is too large. The limit is ${MAX_FILE / 1024 / 1024} MB.`);
  if (text.includes('\uFFFD')) throw httpError(400, 'This file couldn’t be read. Try saving it from your spreadsheet as “CSV UTF-8”.');
  const separator = separatorOf(text.replace(/^\uFEFF/, ''));
  const table = parseCsv(text, separator);
  if (!table.length) throw httpError(400, 'The file is empty.');

  // Which column is which: named in the first line, or, when the first line is already a card, by position.
  const names = table[0].map((cell) => cell.trim().toLowerCase());
  const at = Object.fromEntries(Object.keys(COLUMNS).map((field) => [field, names.findIndex((n) => fieldOf(n) === field)]));
  let headerless = false;
  // How many fields a row should have. With column names: as many as there are names. Without: see below.
  // Empty fields at the end of a row do not count.
  let columns;
  const filled = (row) => row.findLastIndex((c) => c.trim()) + 1; // how many fields a row has, not counting empty ones at its end
  // The Chinese column under a name the app does not know ("简体字表,拼音,英文"): when the line names two other
  // columns and leaves exactly one without a known name, that one is the Chinese. Without this the line would be
  // taken for a card, and the columns read by position.
  const unnamed = names.map((n, i) => (fieldOf(n) ? -1 : i)).filter((i) => i >= 0);
  if (at.word < 0 && unnamed.length === 1 && Object.values(at).filter((i) => i >= 0).length >= 2) at.word = unnamed[0];
  if (at.word < 0 || isCardAboutWords(names)) {
    if (!hanChars(table[0][0] ?? '').length) {
      throw httpError(400, 'The file has no column of Chinese. Its first line should name the columns, for example: Word,Pinyin,Meaning');
    }
    headerless = true;
    // Which columns the file has is read off its rows, and most of them decide. One row with a comma too many
    // ("打,to hit, to play") or an empty field at its end ("你好,hello,") must not change how the others are read.
    // `width` is how many fields most rows have, and the second fields of the first 20 rows are sorted into
    // pinyin, text and names (see secondField()).
    //   - Most rows have three fields or more: a word, its pinyin and its meaning, however the pinyin is written
    //     ("/ni hao/", "n/a"). The one exception is a file of words and meanings whose meanings are full of commas
    //     ("打,to hit, to play"). It shows in three things together: no second field is pinyin, the ones that
    //     are text differ from row to row (one text on every row, "n/a" or "-", is a column that was left unfilled), and
    //     some row has just two fields ("好,good").
    //   - Otherwise the second field is the pinyin when more rows have pinyin there than text ("你好,ni hao"),
    //     and the meaning when not ("你好,hello").
    // After a pinyin column, a third field is the meaning.
    const seconds = table.slice(0, 20).map((row) => row.map((c) => tidyLine(c))).filter((row) => row[1])
      .map((row) => ({ cell: row[1], kind: secondField(row[1], row[0]) }));
    const count = (kind) => seconds.filter((s) => s.kind === kind).length;
    const texts = new Set(seconds.filter((s) => s.kind === 'text').map((s) => s.cell)); // the different texts
    const howOften = new Map(); // a number of fields -> how many rows have that many
    for (const row of table) if (filled(row) > 1) howOften.set(filled(row), (howOften.get(filled(row)) ?? 0) + 1);
    const [[width] = [1]] = [...howOften].sort((a, b) => b[1] - a[1] || b[0] - a[0]); // of two numbers that are as common, the larger
    const commasInMeanings = count('pinyin') === 0 && texts.size > 1 && table.some((row) => filled(row) === 2);
    const pinyinSecond = width >= 3 ? !commasInMeanings : count('pinyin') > count('text');
    Object.assign(at, { word: 0, notes: -1, tags: -1 },
      pinyinSecond ? { pinyin: 1, meaning: table.some((row) => filled(row) > 2) ? 2 : -1 } : { pinyin: -1, meaning: width >= 2 ? 1 : -1 });
    // How many fields a row of this file should have: the columns read, or more when most rows have more and the
    // second field is pinyin (a fourth column of notes is not a comma gone astray).
    columns = Math.max(at.word, at.pinyin, at.meaning) + 1;
    if (at.pinyin === 1) columns = Math.max(columns, width);
  }
  columns ??= filled(table[0]);
  const numberOf = (i) => i + (headerless ? 1 : 2); // a row's number as the preview shows it: the column names are row 1
  const tooLong = (headerless ? table : table.slice(1)).map((row, i) => (filled(row) > columns ? numberOf(i) : 0)).filter(Boolean);

  const cell = (row, i) => (i < 0 ? '' : tidyLine(row[i] ?? '')); // also drops what cannot be seen (shared/tidy.js)
  const seen = new Set();
  const rows = (headerless ? table : table.slice(1)).map((row, i) => {
    const hanzi = tidyWord(cell(row, at.word)), english = cell(row, at.meaning), notes = cell(row, at.notes), key = cardKey(hanzi);
    // cut to length, so that a row that is refused for being too long can still be shown
    const out = { row: numberOf(i), key, hanzi: hanzi.slice(0, MAX_HANZI), english: english.slice(0, MAX_MEANING) };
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
  if (!rows.length) throw httpError(400, 'The file has column names but no cards.');
  const named = (i) => (i < 0 ? null : headerless ? `column ${i + 1}` : tidyLine(table[0][i]).trim());
  return {
    rows, separator, headerless, columns: { word: named(at.word), pinyin: named(at.pinyin), meaning: named(at.meaning), notes: named(at.notes), tags: named(at.tags) },
    extra: { count: tooLong.length, rows: tooLong.slice(0, EXTRA_LISTED), separator },
  };
}
