// The Tones page: hearing which tones a word has.
//
// You hear a two-syllable word and say which tone each syllable has. No characters and no tone
// marks are shown until you have answered, so the ear does the work.
//
// What is scheduled is a TONE PAIR, not a word. "2 + 4" (rising, then falling) is one item with one
// memory, kept with the same FSRS maths as a card (lib/fsrs.js), and each time it comes due it is
// asked with a different word. Mandarin has thousands of two-syllable words but only about twenty
// tone pairs, and a tone is much easier to hear inside a pair than on a syllable alone: that is
// how tones are met in real speech. A pair you mishear comes back soon; one you hear reliably
// comes back after days, then weeks.
//
// The words come from your own cards first, topped up with the most common words of the HSK lists
// (data that is on this computer already), so the page works with an empty deck and without any AI.
//
// A pair is named by what is HEARD, which is not always what is written:
//   - two third tones in a row are never both said: the first becomes a rising tone, so 你好
//     (written nǐ hǎo, 3 + 3) sounds like ní hǎo and belongs to the pair 2 + 3;
//   - 不 (bù, 4) before another fourth tone is said bú: 不要 sounds like 2 + 4.
// Such a word is asked under the pair it sounds like, and the answer explains the difference.
// Words with 一 are left out: its tone changes too, but not in dates and numbers (一月), and
// guessing wrong would teach a mistake.
//
// Two tables (lib/db.js): tone_pairs holds each pair's schedule, tone_answers every answer you
// gave, from which the page shows how often you hear each pair right and what you mistake it for.
import { openDb, tx } from './db.js';
import { schedule } from './fsrs.js';
import { dayStart, dayEnd, isDue, opensAt, reschedule } from './scheduler.js';
import { autoPinyin, pinyinFits, hanChars } from './dictionary.js';
import { toneOf, plainPinyin, toneless, TONE_SOUNDS } from '../public/shared/pinyin.js';
import { httpError } from './errors.js';
import { ANSWERED } from '../public/shared/messages.js';

const NEW_PER_DAY = 3;   // new pairs met in a day; the rest wait, so each gets some attention first
const COMMON_RANK = 3000; // "common" words: the 3,000 most frequent of the HSK lists
const COMMON_EACH = 12;  // how many common words a pair draws on, besides your own cards

// The pairs in the order they are introduced: first the ones that are easiest to tell apart, the
// third tone and the neutral tone later. '3+3' is not among them: it is never heard (see above).
export const PAIRS = ['1+1', '4+4', '2+4', '4+2', '1+4', '4+1', '2+2', '1+2', '2+1', '3+4', '3+1', '3+2', '4+3', '1+3', '2+3',
  '1+5', '2+5', '3+5', '4+5'];
const isPair = (p) => PAIRS.includes(p);
const tonesOf = (pair) => pair.split('+').map(Number);
export const describePair = (pair) => tonesOf(pair).map((t) => TONE_SOUNDS[t]).join(', then ');

/**
 * The tones of a two-character word: { written, spoken, note }, each pair as text ('3+3').
 * `note` explains a difference between the two, and is '' when there is none.
 * null when the word cannot be used: not exactly two characters with two syllables, a first
 * syllable without a tone, a word with 一, or a word ending in the 儿 that is only an "r" (这儿).
 */
export function wordTones(hanzi, pinyin) {
  const chars = [...String(hanzi)], syllables = String(pinyin ?? '').trim().split(/\s+/).filter(Boolean);
  if (chars.length !== 2 || hanChars(hanzi).length !== 2 || syllables.length !== 2 || chars.includes('一')) return null;
  // 这儿 "zhè r" is written as two syllables and said as one ("zhèr"): there are no two tones to hear
  if (chars[1] === '儿' && plainPinyin(syllables[1]) === 'r') return null;
  const [first, second] = syllables.map(toneOf);
  if (first === 5) return null;
  let heard = first, note = '';
  if (first === 3 && second === 3) {
    heard = 2;
    note = 'Written with two third tones. Two third tones in a row are never both said: the first one rises, so it sounds like a second tone.';
  } else if (chars[0] === '不' && first === 4 && second === 4) {
    heard = 2;
    note = '不 is bù (fourth tone), but before another fourth tone it is said bú, rising.';
  }
  return { written: `${first}+${second}`, spoken: `${heard}+${second}`, note };
}

// ---------- the words ----------
/** Your own two-character cards that can be used, each with the pair it sounds like. */
function deckWords(db) {
  return db.prepare('SELECT id, card_key AS hanzi, pinyin, english FROM notes WHERE length(card_key) = 2').all()
    .map((n) => ({ hanzi: n.hanzi, pinyin: n.pinyin.trim().toLowerCase(), english: n.english, noteId: n.id, tones: wordTones(n.hanzi, n.pinyin) }))
    .filter((w) => w.tones);
}

// The common words never change while the app runs, so they are read once (per database connection).
const commonKept = new WeakMap();
/** The most common two-character words of the HSK lists, by the pair they sound like, most common first. */
function commonWords(db) {
  if (commonKept.has(db)) return commonKept.get(db);
  const byPair = new Map(PAIRS.map((p) => [p, []]));
  const rows = db.prepare('SELECT simp, pinyin, meaning, level FROM ref.hsk WHERE freq IS NOT NULL AND freq <= ? AND length(simp) = 2 ORDER BY freq').all(COMMON_RANK);
  for (const r of rows) {
    // the list's own pinyin if it has one syllable per character (it marks neutral tones: xǐ huan), else the dictionary's
    const pinyin = pinyinFits(r.pinyin ?? '', r.simp) ? r.pinyin.trim().toLowerCase() : autoPinyin(r.simp);
    const tones = wordTones(r.simp, pinyin);
    if (tones) byPair.get(tones.spoken)?.push({ hanzi: r.simp, pinyin, english: r.meaning || '', noteId: null, level: r.level, tones });
  }
  commonKept.set(db, byPair);
  return byPair;
}

/** The words a pair can be asked with: every card of yours that sounds like it, and its most common words. */
function wordsFor(pair, db) {
  const mine = deckWords(db).filter((w) => w.tones.spoken === pair);
  const have = new Set(mine.map((w) => w.hanzi));
  return [...mine, ...commonWords(db).get(pair).filter((w) => !have.has(w.hanzi)).slice(0, COMMON_EACH)];
}

/** One of them, by chance, and not `avoid` (the word just asked) if there is another. */
function pickWord(pair, db, { avoid = '', random = Math.random } = {}) {
  const all = wordsFor(pair, db), others = all.filter((w) => w.hanzi !== avoid);
  const pool = others.length ? others : all;
  return pool.length ? pool[Math.floor(random() * pool.length)] : null;
}

/** A word as the page gets it. `plain` is the pinyin without tones, shown while you listen. */
const forPage = (w) => w && {
  hanzi: w.hanzi, pinyin: w.pinyin, english: w.english, noteId: w.noteId, level: w.level ?? null,
  plain: toneless(w.pinyin), // ü stays ü: "lü xing", not "lu xing"
  written: w.tones.written, spoken: w.tones.spoken, note: w.tones.note,
};

// ---------- what to ask next ----------
const FRESH = { state: 0, due: 0, stability: 0, difficulty: 0, reps: 0, lapses: 0, last_review: null };
const rowOf = (pair, db) => db.prepare('SELECT * FROM tone_pairs WHERE pair = ?').get(pair);
/** When a pair can next be heard, or null for a pair not met yet. A pair in review opens at 04:00 on its day, as a card does (lib/scheduler.js). */
const opening = (row) => (row ? opensAt(row.state, row.due) : null);

/**
 * How things stand: what is waiting, and every pair with how well you hear it.
 *   due       pairs to hear now. A pair in review is due from 04:00 on its day, as a card is (lib/scheduler.js)
 *   fresh     new pairs that can still be met today
 *   nextDue   when the next pair can be heard, if none is due now
 *   dayEnds   when today ends (04:00 tomorrow): new pairs can be met again then
 *   pairs     one per pair, in teaching order: { pair, describe, met, due, state, asked, right, mistakenFor }
 */
export function toneState(now = Date.now(), db = openDb()) {
  const start = dayStart(now);
  const rows = new Map(db.prepare('SELECT * FROM tone_pairs').all().map((r) => [r.pair, r]));
  const tally = new Map(); // pair -> { asked, right, wrong: Map(heard -> times) }
  for (const a of db.prepare('SELECT pair, heard, right, COUNT(*) AS n FROM tone_answers GROUP BY pair, heard, right').all()) {
    if (!tally.has(a.pair)) tally.set(a.pair, { asked: 0, right: 0, wrong: new Map() });
    const t = tally.get(a.pair);
    t.asked += a.n;
    if (a.right) t.right += a.n; else t.wrong.set(a.heard, (t.wrong.get(a.heard) || 0) + a.n);
  }
  const pairs = PAIRS.map((pair) => {
    const r = rows.get(pair), t = tally.get(pair);
    const worst = t && [...t.wrong].sort((a, b) => b[1] - a[1])[0];
    return {
      pair, describe: describePair(pair), met: Boolean(r), due: opening(r), state: r?.state ?? 0,
      asked: t?.asked ?? 0, right: t?.right ?? 0, mistakenFor: worst ? worst[0] : null,
    };
  });
  const metToday = [...rows.values()].filter((r) => r.met_at >= start).length;
  const waiting = [...rows.values()].filter((r) => !isDue(r, now)).map((r) => opensAt(r.state, r.due));
  return {
    due: [...rows.values()].filter((r) => isDue(r, now)).length,
    fresh: Math.min(Math.max(0, NEW_PER_DAY - metToday), PAIRS.length - rows.size),
    nextDue: waiting.length ? Math.min(...waiting) : null,
    dayEnds: dayEnd(now), // 04:00 tomorrow, when new pairs can come
    doneToday: db.prepare('SELECT COUNT(*) AS n FROM tone_answers WHERE ts >= ? AND practice = 0').get(start).n,
    pairs,
  };
}

/** A question about `pair`, as the page gets it. */
function question(pair, db, { avoid, random, practice = false }) {
  const row = rowOf(pair, db);
  const word = pickWord(pair, db, { avoid, random });
  if (!word) return null; // cannot happen with the dictionary built: every pair has common words
  const isNew = !row && !practice;
  return {
    pair, describe: describePair(pair), reps: row?.reps ?? 0, practice, isNew, word: forPage(word),
    // a pair met for the first time is introduced: what it sounds like, and two words to listen to before the first question
    examples: isNew ? wordsFor(pair, db).filter((w) => w.hanzi !== word.hanzi && !w.tones.note).slice(0, 2).map(forPage) : [],
  };
}

/**
 * The next pair to hear, as { question, ...toneState }. `question` is null when nothing is waiting.
 * Order: a pair that is due; then a new pair, while today's allowance lasts; then a pair still
 * being learned, even if its few minutes are not up (so a sitting can be finished in one go).
 * `avoid`: the word just asked, so the same one does not come twice running.
 */
export function nextTone({ now = Date.now(), avoid = '', random = Math.random } = {}, db = openDb()) {
  const state = toneState(now, db);
  const due = db.prepare('SELECT pair FROM tone_pairs WHERE CASE WHEN state = 2 THEN due < ? ELSE due <= ? END ORDER BY due LIMIT 1').get(dayEnd(now), now);
  const fresh = state.fresh > 0 ? PAIRS.find((p) => !rowOf(p, db)) : null;
  const learning = db.prepare('SELECT pair FROM tone_pairs WHERE state IN (1, 3) ORDER BY due LIMIT 1').get();
  const pair = due?.pair ?? fresh ?? learning?.pair ?? null;
  return { question: pair ? question(pair, db, { avoid, random }) : null, ...state };
}

/**
 * A question outside the schedule, for when you want more: about `pair` if given, otherwise about a
 * pair chosen by chance, the ones you get wrong most being the most likely. Answers to it are
 * counted in your results but do not move any pair's schedule.
 */
export function practiceTone({ pair = null, now = Date.now(), avoid = '', random = Math.random } = {}, db = openDb()) {
  if (pair != null && !isPair(pair)) throw httpError(400, 'No such tone pair.');
  const state = toneState(now, db);
  let chosen = pair;
  if (!chosen) {
    // each pair gets a weight: 1, plus up to 4 more the more often it was heard wrong (a pair never asked counts as half wrong)
    const weights = state.pairs.map((p) => 1 + 4 * (p.asked ? 1 - p.right / p.asked : 0.5));
    let at = random() * weights.reduce((a, b) => a + b, 0);
    chosen = state.pairs[weights.findIndex((w) => (at -= w) < 0)]?.pair ?? PAIRS[0];
  }
  return { question: question(chosen, db, { avoid, random, practice: true }), ...state };
}

/**
 * Your answer to a question: `heard` is the pair you chose ('2+4').
 *   pair      the pair the word sounds like (what was asked)
 *   written   the pair the word is written with, when that differs (你好 is written 3+3): answering
 *             with it is right too, since it means you know the word
 *   word      the word that was asked, for the record
 *   reps      how many times the pair had been answered when the page showed the question; if it
 *             has been answered since (a double press, two tabs), the answer is refused (409)
 *   practice  true for a question outside the schedule: recorded, but the schedule is left alone
 * Returns { right, contrast }: `contrast` is a word of the pair you chose instead, to hear the two side by side.
 */
export function answerTone({ pair, heard, written = '', word = '', reps = null, practice = false } = {}, { now = Date.now(), random = Math.random } = {}, db = openDb()) {
  if (!isPair(pair)) throw httpError(400, 'No such tone pair.');
  if (typeof heard !== 'string' || !/^[1-4]\+[1-5]$/.test(heard)) throw httpError(400, 'An answer is a tone for each syllable, such as 2+4.');
  const right = heard === pair || (heard === written && written === '3+3' && pair === '2+3');
  tx(db, () => {
    if (!practice) {
      const row = rowOf(pair, db);
      if (reps != null && (row?.reps ?? 0) !== reps) throw httpError(409, ANSWERED);
      // Right counts as "good" and wrong as "again": there is nothing in between to grade when you pick from buttons.
      const next = reschedule(row ?? FRESH, right ? 3 : 1, now);
      db.prepare(`INSERT INTO tone_pairs(pair, state, due, stability, difficulty, reps, lapses, last_review, met_at)
        VALUES(:pair, :state, :due, :stability, :difficulty, :reps, :lapses, :last_review, :met_at)
        ON CONFLICT(pair) DO UPDATE SET state = :state, due = :due, stability = :stability, difficulty = :difficulty,
          reps = :reps, lapses = :lapses, last_review = :last_review`)
        .run({ pair, state: next.state, due: Math.round(next.due), stability: next.stability, difficulty: next.difficulty, reps: next.reps, lapses: next.lapses || 0, last_review: next.last_review, met_at: now });
    }
    db.prepare('INSERT INTO tone_answers(ts, pair, heard, right, word, practice) VALUES(?, ?, ?, ?, ?, ?)').run(now, pair, heard, right ? 1 : 0, String(word).slice(0, 20), practice ? 1 : 0);
  });
  // What you chose instead, as a word to listen to. "3+3" has no sound of its own: it is heard as 2+3.
  const other = right ? null : heard === '3+3' ? '2+3' : heard;
  return {
    right,
    contrast: other && other !== pair ? forPage(pickWord(other, db, { random })) : null,
    contrastNote: !right && heard === '3+3' ? 'Two third tones in a row are never both heard: the first one rises. So “3 + 3” always sounds like “2 + 3”.' : '',
    nextDue: practice ? null : opening(rowOf(pair, db)),
  };
}
