// Words that are easy to mix up. Two sources:
//   - likeness, compared only with words already in your deck (a look-alike you have never met
//     cannot confuse you, and showing it would create the problem). Three kinds:
//       shape  one character differs, and the two characters look alike      请 / 清, 大 / 太
//       sound  the same syllables, with the same tones or with other tones   他 / 她, 买 / 卖
//       order  the same characters the other way round                       蜜蜂 / 蜂蜜
//   - your own mistakes: when a typed answer turns out to be another word, the pair is remembered
//     in the mixups table and shown from then on, whether or not the two are alike.
// Only short cards are compared (up to four characters): sentences are not mixed up this way.
import { openDb, getSettings } from './db.js';
import { charTable, lookupWord, autoPinyin, cardKey, pinyinFits } from './dictionary.js';
import { checkTyped, plainPinyin, hanChars, toneOf, MARKS } from '../public/shared/pinyin.js';
import { smallWordReadings } from './small-words.js';

export const LONGEST = 4; // characters

// ---------- shape: do two characters look alike? ----------
// Characters that differ by a stroke or two. The character data cannot tell us this (it lists
// parts, not strokes, and most of these have no parts), so the well-known ones are written down.
const LOOKALIKE_SETS = [
  '人入八', '己已巳', '土士', '干千于', '牛午', '贝见', '儿几', '几九', '刀力', '办为', '田由甲申', '日曰', '日目', '白百自',
  '天夫', '天无', '无元', '王玉主', '今令', '买卖', '未末', '乌鸟', '兔免', '大太犬', '木本术', '石右', '左右', '手毛', '开井',
  '师帅', '历厉', '住往', '我找', '外处', '爱受', '要耍', '夏复', '带常', '既即', '候侯', '第弟', '了子', '厂广', '万方',
  '酒洒', '拔拨', '辨辩辫', '栽裁载', '析折拆', '东车', '东乐', '爪瓜', '西四', '户尸', '勺句', '问间闻', '直真', '那哪',
  '休体', '便使', '坐座', '象像', '贷货', '因困', '才寸', '比北',
];
const inSet = new Map(); // character -> every character written down beside it
for (const set of LOOKALIKE_SETS) for (const c of set) inSet.set(c, new Set([...(inSet.get(c) ?? []), ...set]));

const IDS_OPS = new Set([...'⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺⿻']); // "left and right", "top and bottom", …: how parts are arranged
/**
 * The first level of a character's make-up: 请 "⿰讠青" -> { op: '⿰', parts: ['讠', '青'] }.
 * A part that is itself built of parts stays whole: 得 "⿰彳⿱旦寸" -> ['彳', '⿱旦寸']. null if nothing is on record.
 */
function topParts(ch) {
  const all = [...(charTable().get(ch)?.decomposition ?? '')];
  if (!IDS_OPS.has(all[0])) return null;
  let i = 1;
  const arity = (op) => (op === '⿲' || op === '⿳' ? 3 : 2);
  const read = () => {
    const c = all[i++] ?? '？';
    if (!IDS_OPS.has(c)) return c;
    let whole = c;
    for (let k = 0; k < arity(c); k++) whole += read();
    return whole;
  };
  const parts = [];
  for (let k = 0; k < arity(all[0]); k++) parts.push(read());
  return { op: all[0], parts };
}
/** Every smallest part, in a fixed order, as one string: equal for two characters built of the same parts. */
const leaves = (ch) => [...(charTable().get(ch)?.decomposition ?? '')].filter((c) => !IDS_OPS.has(c)).sort().join('');

// How many characters use each part. A part used by hundreds (亻, 口, 又) makes nothing look alike;
// one used by a few (青, 艮) does. Counted once, over the whole character table.
const RARE_ENOUGH = 30;
let _usage;
function usage() {
  if (_usage) return _usage;
  _usage = new Map();
  for (const ch of charTable().keys()) {
    for (const part of new Set(topParts(ch)?.parts ?? [])) _usage.set(part, (_usage.get(part) ?? 0) + 1);
  }
  return _usage;
}

// Answers already worked out, kept for the next time the same question comes: the scheduler asks
// about the same words on every card of a review (lib/scheduler.js, look-alikes a day apart).
// The dictionary does not change while the app runs, so an answer stays right; a map that has grown
// very large is simply emptied and fills again.
function remembered(work) {
  const answers = new Map();
  return (key) => {
    if (answers.has(key)) return answers.get(key);
    if (answers.size > 50_000) answers.clear();
    const answer = work(key);
    answers.set(key, answer);
    return answer;
  };
}

/** Do these two characters look alike? A short reason, or null. */
export const shapeAlike = (x, y) => shapeOf(x + '\n' + y);
const shapeOf = remembered((pair) => workOutShape(...pair.split('\n')));
function workOutShape(x, y) {
  if (x === y) return null;
  if (inSet.get(x)?.has(y)) return 'similar shape';
  const p = topParts(x), q = topParts(y);
  if (!p || !q) return null;
  const lx = leaves(x);
  if ([...lx].length >= 2 && lx === leaves(y) && !lx.includes('？')) return 'built from the same parts';
  // The same character with another radical: 请 清 情 晴 are all 青 with something beside it.
  if (p.op !== q.op || p.parts.length !== q.parts.length) return null;
  const differs = p.parts.map((part, i) => part !== q.parts[i]);
  if (differs.filter(Boolean).length !== 1) return null;
  const at = differs.indexOf(true);
  const row = (ch) => charTable().get(ch);
  if (p.parts[at] !== row(x).radical || q.parts[at] !== row(y).radical) return null;
  const shared = p.parts.filter((_, i) => !differs[i]);
  if (!shared.every((part) => [...part].length === 1 && part !== '？' && (usage().get(part) ?? 0) <= RARE_ENOUGH)) return null;
  return `similar shape: both contain ${shared.join('')}`;
}

// ---------- comparing two words ----------
/** Pinyin as one bare syllable per character ("nǐ hǎo" -> ["ni", "hao"]), or null when it does not fit the characters. */
const syllablesOf = remembered((both) => {
  const [pinyin, key] = both.split('\n');
  if (!pinyinFits(pinyin, key)) return null;
  const said = pinyin.trim().toLowerCase().split(/\s+/);
  return { said: said.join(' '), bare: said.map(plainPinyin).join(' ') }; // with the tones, and without
});
const syllables = (pinyin, key) => syllablesOf(pinyin + '\n' + key);

/**
 * How two words can be confused: { kind, why } or null. kind is 'shape', 'sound' or 'order'
 * (the first that applies); why names every way they are alike.
 * a, b: { key, pinyin }  key is the characters only (cardKey)
 */
export function compare(a, b) {
  const A = [...a.key], B = [...b.key];
  if (!A.length || A.length !== B.length || A.length > LONGEST || a.key === b.key) return null;
  const found = []; // [kind, why]
  const differ = A.flatMap((c, i) => (c === B[i] ? [] : [i]));
  if (differ.length === 1) {
    const shape = shapeAlike(A[differ[0]], B[differ[0]]);
    if (shape) found.push(['shape', shape]);
  }
  const sa = syllables(a.pinyin, a.key), sb = syllables(b.pinyin, b.key);
  if (sa && sb && sa.bare === sb.bare) {
    found.push(['sound', sa.said === sb.said ? 'same sound' : 'same sound, different tone' + (A.length > 1 ? 's' : '')]);
  }
  if (A.length > 1 && [...A].sort().join('') === [...B].sort().join('')) found.push(['order', 'same characters, different order']);
  return found.length ? { kind: found[0][0], why: found.map((f) => f[1]).join('; ') } : null;
}

/**
 * The words to show next to `text`, worst offenders first:
 * [{ word, pinyin, english, noteId, kind, why, times }] where times counts your actual mix-ups.
 *   noteId       the card this text belongs to, if it is one
 *   pinyin       how the text is read (a card's own pinyin); worked out from the dictionary if not given
 *   studiedOnly  only words you have already studied (what a review shows)
 * Empty when the "Easy to mix up" setting is off.
 */
export function lookalikes(text, { noteId = null, pinyin = '', studiedOnly = false } = {}, db = openDb()) {
  if (!getSettings(db).mixUps) return [];
  const key = cardKey(text);
  if (!key) return [];
  const mine = { key, pinyin: pinyin || autoPinyin(key) };
  const out = new Map(); // characters -> row
  const row = (n, found) => ({ word: n.hanzi, pinyin: n.pinyin, english: n.english, noteId: n.id, ...found, times: 0 });
  if ([...key].length <= LONGEST) {
    // the length test is done by SQLite, so that only the few cards that could match are compared
    const notes = db.prepare(`SELECT n.id, n.hanzi, n.card_key, n.pinyin, n.english FROM notes n
                              WHERE length(n.card_key) = ? AND n.id IS NOT ?
                                AND (? = 0 OR EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0))`)
      .all([...key].length, noteId, studiedOnly ? 1 : 0);
    for (const n of notes) {
      const found = compare(mine, { key: n.card_key, pinyin: n.pinyin });
      if (found) out.set(n.card_key, row(n, found));
    }
  }
  if (noteId != null) {
    // mistakes made on this card, and mistakes on other cards where this was the wrong answer given
    const given = db.prepare('SELECT word, count FROM mixups WHERE note_id = ?').all(noteId);
    const taken = db.prepare('SELECT n.card_key AS word, m.count FROM mixups m JOIN notes n ON n.id = m.note_id WHERE m.word = ? AND n.id != ?').all(key, noteId);
    for (const m of [...given, ...taken]) {
      if (!out.has(m.word)) {
        const n = db.prepare('SELECT id, hanzi, card_key, pinyin, english FROM notes WHERE card_key = ?').get(m.word);
        const known = n ? null : lookupWord(m.word); // typed, but not one of your cards: the dictionary describes it
        const other = n ?? { id: null, hanzi: m.word, card_key: m.word, pinyin: known?.pinyin.join(' ') ?? '', english: known?.gloss ?? '' };
        out.set(m.word, row(other, compare(mine, { key: m.word, pinyin: other.pinyin }) ?? { kind: 'mixup', why: 'you have given one for the other' }));
      }
      out.get(m.word).times += m.count;
    }
  }
  // your own mix-ups first; then the pairs alike in more than one way (他 / 她: shape and sound)
  const ways = (r) => r.why.split('; ').length;
  return [...out.values()].sort((a, b) => b.times - a.times || ways(b) - ways(a)).slice(0, 4);
}

/**
 * Called when a typed answer was wrong: was it another word? If so, the pair is remembered.
 * `typed` is what was typed in Review: characters or pinyin.
 * Returns { word, pinyin, english, noteId } for the word that was given, or null if it was just a slip.
 */
export function recordMixup(noteId, typed, db = openDb()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(noteId);
  typed = String(typed ?? '').trim();
  if (!note || !typed || checkTyped(typed, note) !== 'no') return null; // right, or only the tones were off: not another word
  const others = db.prepare('SELECT id, hanzi, card_key, pinyin, english FROM notes WHERE id != ?').all(noteId);
  const hit = (n) => ({ word: n.hanzi, pinyin: n.pinyin, english: n.english, noteId: n.id });
  const mine = { key: note.card_key, pinyin: note.pinyin };
  let found = null;
  const han = cardKey(typed);
  if (han) {
    const n = others.find((o) => o.card_key === han);
    if (n) found = hit(n);
    else {
      // not one of your cards, but a real word that resembles the answer
      const known = lookupWord(han);
      const pinyin = known?.pinyin.join(' ') ?? '';
      if (known && compare(mine, { key: han, pinyin })) found = { word: han, pinyin, english: known.gloss, noteId: null };
    }
  } else {
    // Pinyin: which card says that? With the tones typed, the one whose tones fit; without, the
    // only one with those sounds. Several cards with the same sounds and no way to choose: no guess.
    const letters = plainPinyin(typed);
    const same = letters ? others.filter((o) => plainPinyin(o.pinyin) === letters) : [];
    const exact = same.filter((o) => checkTyped(typed, o) === 'ok');
    const n = exact.length === 1 ? exact[0] : same.length === 1 ? same[0] : null;
    if (n) found = hit(n);
  }
  if (!found) return null;
  db.prepare(`INSERT INTO mixups(note_id, word, last_at) VALUES(?, ?, ?)
              ON CONFLICT(note_id, word) DO UPDATE SET count = count + 1, last_at = excluded.last_at`).run(noteId, cardKey(found.word), Date.now());
  return found;
}

/** Every pair you have mixed up, most often first, for the Stats page. */
export const allMixups = (db = openDb()) => db.prepare(`
  SELECT m.note_id AS noteId, n.hanzi, n.pinyin, n.english, m.word, m.count,
         o.id AS otherId, o.hanzi AS otherHanzi, o.pinyin AS otherPinyin, o.english AS otherEnglish
  FROM mixups m JOIN notes n ON n.id = m.note_id LEFT JOIN notes o ON o.card_key = m.word
  ORDER BY m.count DESC, m.last_at DESC LIMIT 20`).all().map((m) => {
  if (m.otherId != null) return m;
  const known = lookupWord(m.word); // typed, but not one of your cards
  return { ...m, otherHanzi: m.word, otherPinyin: known?.pinyin.join(' ') ?? '', otherEnglish: known?.gloss ?? '' };
});

// ---------- the same sound, written with other characters ----------
/** A syllable's sound without its tone: "lǜ" -> "lü". ü stays ü: lü and lu are different sounds. */
const soundOf = (syllable) => [...String(syllable).toLowerCase()]
  .map((ch) => Object.keys(MARKS).find((base) => MARKS[base].includes(ch)) ?? ch).join('').replace(/[^a-zü]/g, '');

/** Every reading the app knows for one character: the dictionary's, and the ones of the small words (的 de, 得 děi). */
function readingsOf(ch) {
  const known = (charTable().get(ch)?.pinyin ?? '').split(',');
  return [...known, ...smallWordReadings(ch).map((r) => r.pinyin)].map((r) => r.trim()).filter(Boolean);
}

/**
 * Do the characters you typed sound the same as the card's, though they are other characters
 * (她 for 他, 在见 for 再见)? A listening card cannot tell such a pair apart: by ear they are the
 * same word, so the check of what you typed asks this before calling the answer wrong.
 * Character by character: each is the card's own, or one that can be read as the card's syllable
 * there, tone included. A syllable the card says without a tone (the second 妈 of 妈妈) is matched by
 * any tone, since that is how the character is said in that place.
 */
export function soundsSame(noteId, typed, db = openDb()) {
  const note = db.prepare('SELECT hanzi, pinyin FROM notes WHERE id = ?').get(noteId);
  if (!note) return false;
  const got = hanChars(String(typed ?? '')), want = hanChars(note.hanzi), said = note.pinyin.trim().split(/\s+/).filter(Boolean);
  if (!got.length || got.length !== want.length || said.length !== want.length || got.join('') === want.join('')) return false;
  return got.every((ch, i) => ch === want[i]
    || readingsOf(ch).some((r) => soundOf(r) === soundOf(said[i]) && (toneOf(said[i]) === 5 || toneOf(r) === toneOf(said[i]))));
}
