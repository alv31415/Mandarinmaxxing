// Looking Chinese text up in the reference data (data/reference.db): how it is read, what it
// means, and where one word ends and the next begins. Nothing here knows about your cards.
// What a character is made of, and the breakdown tree, are in lib/breakdown.js.
import { openDb } from './db.js';

// The pure pinyin helpers live in public/shared/pinyin.js so the page can use the same code.
import { HAN, hanChars, cardKey, pinyinFits, MARKS } from '../public/shared/pinyin.js';
export { HAN, hanChars, cardKey, pinyinFits };
/** The different Chinese characters in a text, each once. */
export const uniqueHan = (s) => [...new Set(hanChars(s))];

/** The first listed reading of a row from the character table, or ''. */
export const firstReading = (row) => row?.pinyin?.split(',')[0] || '';
/** The first meaning of a definition: 'good; well, fine' -> 'good'. */
export const firstSense = (def) => (def || '').split(/[;,]/)[0].trim();

// ---------- pinyin ----------
/** "lu:4" / "hao3" / "r5" -> "lǜ" / "hǎo" / "r" */
export function numericToMarks(syl) {
  const m = /^([A-Za-zü:]+)([1-5])$/.exec(syl.replace(/u:/g, 'ü').replace(/U:/g, 'Ü').replace(/v/g, 'ü'));
  if (!m) return syl;
  const body = m[1], tone = Number(m[2]);
  if (tone === 5) return body;
  const lower = body.toLowerCase();
  let idx = lower.indexOf('a');
  if (idx < 0) idx = lower.indexOf('e');
  if (idx < 0) idx = lower.indexOf('ou');
  if (idx < 0) idx = Math.max(...[...'iouü'].map((v) => lower.lastIndexOf(v))); // otherwise the last vowel
  if (idx < 0) return body;
  const marked = MARKS[lower[idx]][tone - 1];
  const out = body[idx] === lower[idx] ? marked : marked.toUpperCase();
  return body.slice(0, idx) + out + body.slice(idx + 1);
}

// ---------- reference lookups ----------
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
// listed first (还 huán "to return" before hái "still").
const PREFERRED_READING = { 的: 'de', 了: 'le', 吗: 'ma', 吧: 'ba', 呢: 'ne', 着: 'zhe', 得: 'de', 们: 'men', 么: 'me', 啊: 'a', 嘛: 'ma', 呀: 'ya', 啦: 'la', 个: 'gè', 还: 'hái', 都: 'dōu', 说: 'shuō' };

const BORING = /^(variant of|old variant of|surname |see |used in |abbr\. for|\(bound form\)$|CL:|erhua variant)/i;
function shortGloss(defs, max = 48) {
  const parts = defs.split('/').map((d) => d.trim()).filter(Boolean);
  const pick = parts.find((d) => !BORING.test(d)) || parts[0] || '';
  const clean = pick.replace(/^\(bound form\)\s*/i, '').replace(/\s*\(.*?\)\s*$/g, '').trim() || pick;
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean;
}

/** Best dictionary reading for a word: { pinyin: [syllables with marks], gloss, defs } or null */
export function lookupWord(word) {
  const db = openDb();
  const chars = [...word];
  if (chars.length === 1) {
    const c = charTable().get(word);
    const d = db.prepare('SELECT pinyin, defs FROM ref.dict WHERE simp = ? ORDER BY id').all(word);
    const hsk = db.prepare('SELECT pinyin, meaning FROM ref.hsk WHERE simp = ?').get(word);
    // which reading to show, in order of trust: our own table, the character table, the HSK list, the dictionary
    const fromDict = d[0] ? numericToMarks(d[0].pinyin) : '';
    const py = (PREFERRED_READING[word] || firstReading(c) || hsk?.pinyin || fromDict).toLowerCase();
    if (!py && !c && !d.length) return null;
    let gloss = '';
    if (c?.definition) gloss = shorten(c.definition);
    else if (d[0]) gloss = shortGloss(d[0].defs);
    return { pinyin: [py], gloss, defs: d.map(fmtEntry) };
  }
  const rows = db.prepare('SELECT pinyin, defs FROM ref.dict WHERE simp = ? ORDER BY id').all(word);
  if (!rows.length) return null;
  const hsk = db.prepare('SELECT pinyin, meaning FROM ref.hsk WHERE simp = ?').get(word);
  const best = rows.find((r) => !/^[A-Z]/.test(r.pinyin) && !BORING.test(r.defs.split('/')[0])) || rows[0];
  let syl = best.pinyin.split(' ').map(numericToMarks);
  if (hsk?.pinyin && hsk.pinyin.split(' ').length === chars.length) syl = hsk.pinyin.split(' ');
  return { pinyin: syl, gloss: shortGloss(best.defs), defs: rows.map(fmtEntry) };
}
const fmtPinyin = (numeric) => numeric.split(' ').map(numericToMarks).join(' ');
/** One dictionary row as readable text: "hǎo: good; well; proper" */
const fmtEntry = (row) => `${fmtPinyin(row.pinyin)}: ${row.defs.replaceAll('/', '; ')}`;
/** Cuts text to `max` characters, ending in … when something was cut. */
export const shorten = (s, max = 48) => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

/** Greedy longest-match segmentation into dictionary words. Non-Han runs are kept as-is. */
export function segment(text) {
  const db = openDb();
  const has = db.prepare('SELECT 1 AS x FROM ref.dict WHERE simp = ? LIMIT 1');
  const common = db.prepare('SELECT 1 AS x FROM ref.hsk WHERE simp = ?');
  const chars = [...text];
  const out = [];
  let i = 0;
  while (i < chars.length) {
    if (!HAN.test(chars[i])) {
      let j = i;
      while (j < chars.length && !HAN.test(chars[j])) j++;
      out.push({ text: chars.slice(i, j).join(''), han: false });
      i = j;
      continue;
    }
    // try the longest candidate first (at most 6 characters), down to 2; `found` stays 1 if none is a word
    let found = 1;
    for (let len = Math.min(6, chars.length - i); len > 1; len--) {
      const cand = chars.slice(i, i + len).join('');
      if (![...cand].every((c) => HAN.test(c)) || !has.get(cand)) continue;
      // Greedy matching can steal a character from the next word: 说中文 would split as 说中|文
      // ("hit the nail" + "culture"). If a rare two-character match is followed by a common word
      // starting at its second character (中文), keep the first character on its own instead.
      if (len === 2 && i + 2 < chars.length && !common.get(cand) && common.get(chars[i + 1] + chars[i + 2])) continue;
      found = len;
      break;
    }
    out.push({ text: chars.slice(i, i + found).join(''), han: true });
    i += found;
  }
  return out;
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

/** Offline English guess: exact dictionary entry, else word-by-word glosses. */
export function autoEnglish(text) {
  const han = hanChars(text).join('');
  const exact = han && lookupWord(han);
  if (exact) return { english: exact.gloss, exact: true };
  const words = segment(text).filter((s) => s.han);
  const parts = words.map((s) => firstSense(lookupWord(s.text)?.gloss)).filter(Boolean);
  return { english: parts.join(' · '), exact: false };
}
