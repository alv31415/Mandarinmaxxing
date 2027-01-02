// The pinyin a file brings, brought to the form the app keeps: one syllable per character, with tone
// marks and spaces ("píng guǒ"). Two things read files of words: lib/cardfile.js, for a file of your
// own (the Add page), and lib/list-sources.js, for a word list at a link (the Discover page). Both ask
// here, so a word's pinyin is treated the same wherever the word came from.
// It needs the dictionary (which readings a character has), so it cannot live with the plain pinyin
// helpers in public/shared/pinyin.js, which the page loads too.
import { hanChars, autoPinyin, numericToMarks, charTable, wordReadings, dictionaryReadings } from './dictionary.js';
import { plainPinyin } from '../public/shared/pinyin.js';

/**
 * The pinyin a card gets when the file gives one: { pinyin, fits }.
 * The app keeps pinyin as one syllable per character, with tone marks and spaces ("píng guǒ"). Files
 * write it in several ways, and each is brought to that form:
 *   "píng guǒ", "ping2 guo3"   already one piece per character: numbers become marks
 *   "píngguǒ"                  one piece: cut where each character's known readings say a syllable ends
 *   "pingguo"                  no tones at all: the dictionary's reading is used, since the tones are not there to keep
 *   "píngguǒ (fruit)"          more than pinyin: it does not fit, whatever the number of pieces
 * fits is false when the file's pinyin could not be matched to the characters; the dictionary's
 * reading is used then, and the preview says so. It is null when the file gave none.
 */
// the marked vowels, and the few marked consonants of sounds that have no vowel (嗯 is "ǹg")
const MARKED = 'āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜńňǹḿ';
const TONE = new RegExp(`[1-5${MARKED}]`), PIECE = new RegExp(`[a-zü${MARKED}]+[1-5]?`, 'g');
export function filePinyin(given, hanzi) {
  const chars = hanChars(hanzi);
  // "shéi/shuí": a list that gives two ways of saying a word; a card has room for one, so the first is taken
  let raw = String(given ?? '').normalize('NFC').trim().toLowerCase().replace(/u:|v/g, 'ü').split('/')[0];
  // A word with letters or digits of its own (卡拉OK, T恤, 3D打印) is often given pinyin that repeats them
  // ("kǎlā OK"). They are not syllables of any character, so they are taken out before anything is counted.
  for (const own of String(hanzi).normalize('NFKC').toLowerCase().match(/[a-z0-9]+/g) || []) {
    const apart = (part) => new RegExp(`(^|[^a-z0-9ü${MARKED}])${part}(?=$|[^a-z0-9ü${MARKED}])`);
    const found = [own, ...(own.match(/[a-z]+/g) || [])].find((part) => apart(part).test(raw)); // "3d", or just its "d"
    if (found) raw = raw.replace(apart(found), '$1').trim();
  }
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
  // one piece per character, and each of them a syllable Mandarin has. Without that second check, "píngguǒ (fruit)"
  // would fit 苹果: two pieces for two characters, and the card would be read "píngguǒ fruit".
  if (pieces.length === chars.length && pieces.every(isSyllable)) return { pinyin: pieces.join(' '), fits: true };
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
let syllables; // every syllable Mandarin has, without tones: about 420
function everySyllable() {
  if (syllables) return syllables;
  syllables = new Set(['r', 'ng', 'n', 'm', 'hm', 'hng', 'dei', 'zhei', 'shei', 'nei', 'lo', 'yo', 'o', 'ei']); // the few with no vowel, and a few spoken forms the data may lack
  // the ones the character table uses…
  for (const row of charTable().values()) for (const reading of (row.pinyin ?? '').split(',')) { const plain = plainPinyin(reading); if (plain) syllables.add(plain); }
  // …and the ones the dictionary uses, which has readings the table leaves out: 佛 is only "fú" there, and "fó" in every
  // word. A syllable is written with its tone number in the dictionary ("fo2"), which sets it apart from the letters
  // of T恤 ("T xu4"); "xx" is how it writes a reading nobody knows. Read once, the first time a file brings pinyin.
  for (const { pinyin } of dictionaryReadings()) {
    for (const piece of pinyin.split(' ')) if (/^[A-Za-z:]+[1-5]$/.test(piece) && !/^xx/i.test(piece)) syllables.add(plainPinyin(piece));
  }
  return syllables;
}

/** Is this piece a syllable, whatever its tone? A final r may be added to any of them ("wánr", "zhuàngr"). */
function isSyllable(piece) {
  const real = everySyllable(), letters = plainPinyin(piece);
  return real.has(letters) || (letters.endsWith('r') && real.has(letters.slice(0, -1)));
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
