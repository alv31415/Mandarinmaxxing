// Looking Chinese text up in the reference data (data/reference.db): how it is read, what it
// means, and where one word ends and the next begins. Nothing here knows about your cards.
// What a character is made of, and the breakdown tree, are in lib/breakdown.js.
import { openDb } from './db.js';
import { smallWord } from './small-words.js';

// The pure pinyin helpers live in public/shared/pinyin.js so the page can use the same code.
import { HAN, hanChars, cardKey, pinyinFits, numericToMarks, numbersToMarks, plainPinyin, toneOf } from '../public/shared/pinyin.js';
export { HAN, hanChars, cardKey, pinyinFits };
/** The different Chinese characters in a text, each once. */
export const uniqueHan = (s) => [...new Set(hanChars(s))];

/** The first listed reading of a row from the character table, or ''. */
export const firstReading = (row) => row?.pinyin?.split(',')[0] || '';
/** The first meaning of a definition: 'good; well, fine' -> 'good'. */
export const firstSense = (def) => (def || '').split(/[;,]/)[0].trim();

// ---------- pinyin ----------
// numericToMarks ("hao3" -> "hǎo") lives with the other pinyin helpers; it is passed on from here because the dictionary's own pinyin is written with numbers.
export { numericToMarks };

// ---------- reference lookups ----------
/**
 * A question to the database, got ready once and kept. Getting a question ready ("preparing" it:
 * SQLite reads the text and plans how to answer) costs more than answering it, and the lookups
 * below are asked thousands of times when a long list is read. Kept per database, so a database
 * opened afresh (the tests do) gets its own.
 */
const ready = new WeakMap();
function ask(sql) {
  const db = openDb();
  let mine = ready.get(db);
  if (!mine) ready.set(db, mine = new Map());
  if (!mine.has(sql)) mine.set(sql, db.prepare(sql));
  return mine.get(sql);
}
let _chars; // Map<char, row> — 9.5k rows, loaded once
export function charTable() {
  if (_chars) return _chars;
  _chars = new Map();
  for (const r of openDb().prepare('SELECT * FROM ref.chars').all()) _chars.set(r.ch, r);
  return _chars;
}

// Preferred reading for a character standing alone, where the dictionary's first reading is not
// the everyday one. Mostly grammar particles, which are neutral-tone in speech although
// dictionaries list a full tone first (吧 bā); plus a few common characters with a rarer reading
// listed first (还 huán "to return" before hái "still", 长 zhǎng "to grow" before cháng "long").
const PREFERRED_READING = { 长: 'cháng', 的: 'de', 了: 'le', 吗: 'ma', 吧: 'ba', 呢: 'ne', 着: 'zhe', 得: 'de', 们: 'men', 么: 'me', 啊: 'a', 嘛: 'ma', 呀: 'ya', 啦: 'la', 个: 'gè', 还: 'hái', 都: 'dōu', 说: 'shuō' };

const BORING = /^(variant of|old variant of|surname |see |used in |abbr\. for|\(bound form\)$|CL:|erhua variant)/i;
function shortGloss(defs, max = 48) {
  const parts = defs.split('/').map((d) => d.trim()).filter(Boolean);
  const pick = parts.find((d) => !BORING.test(d)) || parts[0] || '';
  const clean = pick.replace(/^\((bound form|loanword)\)\s*/i, '').replace(/\s*\(.*?\)\s*$/g, '').trim() || pick; // "(loanword) T-shirt" -> "T-shirt"
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
}

/**
 * Best dictionary reading for a word: { pinyin: [syllables with marks], gloss, defs } or null.
 * `gloss` is the one short meaning the app shows for the word standing by itself; for the small
 * words of grammar it comes from our own table (lib/small-words.js), not from the reference data.
 */
export function lookupWord(word) {
  const db = openDb();
  const chars = [...word];
  if (chars.length === 1) {
    const c = charTable().get(word);
    const d = ask('SELECT pinyin, defs FROM ref.dict WHERE simp = ? ORDER BY id').all(word);
    const hsk = ask('SELECT pinyin, meaning FROM ref.hsk WHERE simp = ?').get(word);
    // which reading to show, in order of trust: our own table, the character table, the HSK list, the dictionary
    const fromDict = d[0] ? numericToMarks(d[0].pinyin) : '';
    const py = (PREFERRED_READING[word] || firstReading(c) || umlaut(hsk?.pinyin) || fromDict).toLowerCase();
    if (!py && !c && !d.length) return null;
    // what it means standing alone: our own table of small words first (see lib/small-words.js), then the reference data
    let gloss = smallWord(word, py) ?? '';
    if (gloss) return { pinyin: [py], gloss, defs: d.map(fmtEntry) };
    if (c?.definition) gloss = shorten(c.definition);
    else if (d[0]) gloss = shortGloss(d[0].defs);
    return { pinyin: [py], gloss, defs: d.map(fmtEntry) };
  }
  const rows = ask('SELECT pinyin, defs FROM ref.dict WHERE simp = ? ORDER BY id').all(word);
  if (!rows.length) return null;
  const hsk = ask('SELECT pinyin, meaning FROM ref.hsk WHERE simp = ?').get(word);
  const best = rows.find((r) => !/^[A-Z]/.test(r.pinyin) && !BORING.test(r.defs.split('/')[0])) || rows[0];
  let syl = best.pinyin.split(' ').map(numericToMarks);
  if (hsk?.pinyin && hsk.pinyin.split(' ').length === chars.length) syl = umlaut(hsk.pinyin).split(' ');
  return { pinyin: syl, gloss: smallWord(word) ?? shortGloss(best.defs), defs: rows.map(fmtEntry) };
}
/**
 * The reference data's readings, tidied: it writes ü as "u:" in a few ("lu:è"), marks a toneless
 * syllable with a dot in one ("guī ˙nu:"), and leaves a tone number on a final r in some ("wánr5").
 * Nobody should have to read that.
 */
const umlaut = (pinyin) => (pinyin ?? '').replace(/u:/g, 'ü').replace(/U:/g, 'Ü').replace(/[˙·]/g, '').replace(/r5\b/g, 'r');
/** Every way the dictionary reads a word of two characters or more, each as "pián yi": 便宜 has two, and they mean different things. */
export const wordReadings = (word) => ask('SELECT pinyin FROM ref.dict WHERE simp = ? ORDER BY id').all(word)
  .filter((r) => !/^[A-Z]/.test(r.pinyin)).map((r) => fmtPinyin(r.pinyin).toLowerCase());
/** Every reading the dictionary writes, each once, as it writes them: [{ pinyin: "fo2 jiao4" }, …]. About 100,000 short texts. */
export const dictionaryReadings = () => openDb().prepare('SELECT DISTINCT pinyin FROM ref.dict').all();
const fmtPinyin = (numeric) => numeric.split(' ').map(numericToMarks).join(' ');
/** One dictionary row as readable text: "hǎo: good; well; proper" */
const fmtEntry = (row) => `${fmtPinyin(row.pinyin)}: ${row.defs.replaceAll('/', '; ')}`;
/** Cuts text to `max` characters, ending in … when something was cut. */
export const shorten = (s, max = 48) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

/**
 * Splits text into dictionary words. Non-Han runs (Latin letters, digits, punctuation) are kept as-is.
 *
 * Chinese has no spaces, so the same characters can often be cut in several ways:
 * 把手机 is either 把手|机 ("handle" + "machine") or 把|手机 ("把" + "phone").
 * Two rules choose between them:
 *   1. Use as few words as possible, which keeps known words such as 没关系 or 有点 in one piece.
 *   2. Among the splits with equally few words, take the one whose words are the most common
 *      (the frequency rank in ref.hsk: 手机 is far more common than 把手).
 * These rules cannot read the sentence, so they are sometimes wrong. When the AI has explained a
 * sentence, its cut is remembered in the `splits` table (saveSplit below) and used here instead.
 */
export function segment(text) {
  const saved = ask('SELECT words FROM splits WHERE text = ?');
  return hanRuns(text).flatMap((run) => {
    if (!run.han) return [run];
    const row = saved.get(run.text);
    const words = row ? JSON.parse(row.words) : splitRun([...run.text]);
    return words.map((word) => ({ text: word, han: true }));
  });
}

/** Text as alternating stretches of Chinese characters and of everything else: [{ text, han }] */
function hanRuns(text) {
  const chars = [...text];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    const han = HAN.test(chars[i]);
    let j = i;
    while (j < chars.length && HAN.test(chars[j]) === han) j++;
    out.push({ text: chars.slice(i, j).join(''), han });
    i = j;
  }
  return out;
}

/**
 * Remembers how the AI cut `text` into words, so that segment() cuts it that way from now on.
 * `words` is the AI's list, in order. It is trusted only as far as it can be checked:
 *   - Together the words must be exactly the Chinese characters of the text, and no word may
 *     reach across punctuation. If not, nothing is saved and the answer is null.
 *   - A word of several characters must be in the dictionary. One that is not (会说, or a name)
 *     is cut by the dictionary rules instead, so the tree never shows a word it cannot look up.
 * So the AI decides between cuts the dictionary allows; it cannot invent words.
 * Returns, for each word given, the list of words it became (usually just itself).
 * Only a cut that differs from the dictionary rules is stored; the table holds corrections only.
 */
export function saveSplit(text, words) {
  const db = openDb();
  const inDict = ask('SELECT 1 AS x FROM ref.dict WHERE simp = ? LIMIT 1');
  const runs = hanRuns(text).filter((r) => r.han).map((r) => r.text);
  const given = words.map((w) => String(w ?? '').trim());
  if (given.some((w) => !w) || given.join('') !== runs.join('')) return null;
  // hand each run its words: the words are taken in order until they are as long as the run
  const perRun = [];
  let next = 0;
  for (const run of runs) {
    const mine = [];
    for (let length = 0; length < run.length; length += given[next++].length) mine.push(next);
    if (mine.map((k) => given[k]).join('') !== run) return null; // a word reached past the end of the run
    perRun.push(mine);
  }
  const pieces = given.map((w) => ([...w].length === 1 || inDict.get(w) ? [w] : splitRun([...w])));
  runs.forEach((run, r) => {
    const cut = perRun[r].flatMap((k) => pieces[k]);
    if (cut.join('|') === splitRun([...run]).join('|')) db.prepare('DELETE FROM splits WHERE text = ?').run(run);
    else db.prepare('INSERT OR REPLACE INTO splits (text, words) VALUES (?, ?)').run(run, JSON.stringify(cut));
  });
  return pieces;
}

const MAX_WORD = 6;      // the longest word tried, in characters
const NO_RANK = 1000000; // ref.hsk stores this as the rank of a word it has no real frequency for

/**
 * The best split of one unbroken run of Han characters, as a list of words.
 * Works left to right: for every position `end` it remembers the best way to split the first
 * `end` characters, and builds that from the best splits of shorter beginnings. So every possible
 * split is considered without trying them one by one (this method is called dynamic programming).
 */
function splitRun(chars) {
  const db = openDb();
  const inDict = ask('SELECT 1 AS x FROM ref.dict WHERE simp = ? LIMIT 1');
  const rankOf = ask('SELECT freq FROM ref.hsk WHERE simp = ?');
  // How unusual a word is: small for common words, large for rare ones.
  const rarity = (word, len) => {
    const rank = rankOf.get(word)?.freq;
    if (rank != null && rank < NO_RANK) return Math.log(rank + 1);
    if (rank != null) return Math.log(8000);          // in the HSK list, but without a real rank
    return Math.log(len === 1 ? 100000 : 50000);      // only in the dictionary, or an unknown character
  };
  const n = chars.length;
  const count = new Array(n + 1).fill(Infinity);  // fewest words that cover the first `end` characters
  const rare = new Array(n + 1).fill(Infinity);   // total rarity of those words
  const from = new Array(n + 1).fill(0);          // where the last of those words starts
  count[0] = 0;
  rare[0] = 0;
  for (let end = 1; end <= n; end++) {
    for (let len = 1; len <= Math.min(MAX_WORD, end); len++) {
      const start = end - len;
      const word = chars.slice(start, end).join('');
      if (len > 1 && !inDict.get(word)) continue;   // a single character always counts as a word
      const c = count[start] + 1;
      const r = rare[start] + rarity(word, len);
      if (c < count[end] || (c === count[end] && r < rare[end] - 1e-9)) {
        count[end] = c;
        rare[end] = r;
        from[end] = start;
      }
    }
  }
  const words = [];
  for (let end = n; end > 0; end = from[end]) words.unshift(chars.slice(from[end], end).join(''));
  return words;
}

/** Offline pinyin for a phrase: one syllable per Han character, space separated. */
export function autoPinyin(text) {
  const syl = [];
  for (const seg of segment(text)) {
    if (!seg.han) continue;
    const w = lookupWord(seg.text);
    const n = [...seg.text].length;
    if (w && w.pinyin.length === n) syl.push(...w.pinyin);
    else for (const ch of seg.text) syl.push(lookupWord(ch)?.pinyin[0] || '?');
  }
  return syl.join(' ').toLowerCase();
}

/** Every row the dictionary has for a word, in its own order: one per way of reading it. */
const entriesOf = (word) => ask('SELECT pinyin, defs FROM ref.dict WHERE simp = ? ORDER BY id').all(word);

/** Is this dictionary entry only a pointer to another one ("used in 上聲", "variant of 乾", "surname Gan")? It says nothing a card can use. */
const onlyPoints = (entry) => entry.defs.split('/').every((part) => !part.trim() || BORING.test(part.trim()));

/** The first meanings of a dictionary entry, as many as fit a card: "chief/head/elder/to grow/…" -> "chief; head; elder; to grow; to develop". */
function someSenses(defs, max = 48) {
  const parts = defs.split('/').map((d) => d.trim()).filter((d) => d && !BORING.test(d))
    .map((d) => d.replace(/^\((bound form|loanword)\)\s*/i, '').replace(/\s*\(.*?\)\s*$/g, '').trim()).filter(Boolean);
  let out = '';
  for (const part of parts) {
    if (out && out.length + 2 + part.length > max) break;
    out = out ? `${out}; ${part}` : part;
  }
  return out ? shorten(out, max) : shortGloss(defs, max);
}

/**
 * What a word means when it is read as `pinyin`, where the meaning lookupWord() gives does not go with that
 * reading. null when it does, so that the usual meaning stands.
 *   - A word read another way than the app reads it: 便宜 is "biàn yí" (convenient) and also "pián yi" (cheap).
 *   - A character read another way than the app reads it: 长 is "cháng" (long) and also "zhǎng" (to grow). Its
 *     meaning is taken from our own table (lib/small-words.js), or from the dictionary's entry read that way.
 * Pinyin that is the usual reading changes nothing: the app's own short meaning is the better one then (for 那
 * read "nà" the dictionary's first entry says "then", and for 当 read "dāng" it is the sound of a bell).
 * A reading the dictionary only points elsewhere for (上 "shǎng": "used in 上声") changes nothing.
 *   pinyin  with tone marks or numbers, joined or spaced; without tones, the letters decide if they can
 *   usual   what lookupWord() gives for the word
 */
function meaningAs(word, pinyin, usual) {
  const said = (p) => numbersToMarks(umlaut(String(p ?? '').replace(/v/g, 'ü'))).normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}]/gu, '');
  const want = said(pinyin);
  if (!want) return null;
  const toned = [...want].some((ch) => toneOf(ch) !== 5);
  const same = (reading) => (toned ? said(reading) === want : plainPinyin(reading) === plainPinyin(want));
  // the entries with a meaning of their own (not "variant of…", which only points at another word, nor "surname Shan")
  const entries = entriesOf(word).filter((r) => !onlyPoints(r)).map((r) => ({ ...r, reading: said(r.pinyin) }));
  const fitting = entries.filter((r) => same(r.reading));
  // none, or letters without tones that fit two readings (干 "gan" is gān and gàn): nothing to choose by
  if (!fitting.length || new Set(fitting.map((r) => r.reading)).size > 1) return null;
  if (same(usual.pinyin.join(' '))) return null;
  const [entry] = fitting;
  return [...word].length === 1 ? smallWord(word, numbersToMarks(umlaut(entry.pinyin)).toLowerCase()) ?? someSenses(entry.defs) : shortGloss(entry.defs);
}

/**
 * Offline English guess: { english, exact }. The dictionary's entry for the text if it has one (exact),
 * else the meanings of its words one after the other.
 *   pinyin  how the text is read, if that is known (a file's pinyin column, what you typed): a word with two
 *           readings gets the meaning that goes with this one
 * A word written with letters or digits of its own is looked up as written: T恤 is "T-shirt" and AA制 "to go
 * Dutch". Its Chinese characters alone are other words (恤 is "to pity", 制 "system").
 */
export function autoEnglish(text, pinyin = '') {
  const written = String(text ?? '').normalize('NFKC').replace(/\s+/g, '');
  const han = hanChars(text).join('');
  if (han && /[A-Za-z0-9]/.test(written)) {
    for (const form of new Set([written, written.toUpperCase()])) {
      const [entry] = entriesOf(form);
      if (entry) return { english: shortGloss(entry.defs), exact: true };
    }
  }
  // (with letters or digits beside them, the characters are not the whole text, so their entry is not an exact one)
  const exact = han && cardKey(text) === han && lookupWord(han);
  if (exact) return { english: meaningAs(han, pinyin, exact) ?? exact.gloss, exact: true };
  const words = segment(text).filter((s) => s.han);
  const parts = words.map((s) => firstSense(lookupWord(s.text)?.gloss)).filter(Boolean);
  return { english: parts.join(' · '), exact: false };
}

/**
 * Pinyin the AI wrote, as the app keeps it: trimmed and in small letters, but only if it has
 * exactly one syllable per character of `hanzi`. Otherwise `fallback()` is used, by default the
 * dictionary's reading. The one rule for everything the AI writes: a card, a line of a text, an
 * example sentence, an explanation, a suggestion.
 */
export function checkedPinyin(aiPinyin, hanzi, fallback = () => autoPinyin(hanzi)) {
  const tidy = String(aiPinyin ?? '').trim().toLowerCase();
  return pinyinFits(tidy, hanzi) ? tidy : fallback();
}
