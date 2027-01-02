// Decides which card to show next, and records answers. The memory maths lives in fsrs.js;
// this file is the "queue" around it.
import { openDb, tx, getSettings } from './db.js';
import { schedule, preview, humanInterval, DAY, MEMORY_FIELDS } from './fsrs.js';
import { httpError } from './errors.js';
import { ANSWERED, gone } from '../public/shared/messages.js';
import { DIRECTION_ORDER } from './notes.js';
import { cueFor } from './texts.js';
import { examplesFor } from './examples.js';
import { REVIEW_SHOWS } from '../public/shared/limits.js';
import { lookalikes, compare, LONGEST } from './similar.js';

const LEARN_AHEAD = 20 * 60 * 1000; // if nothing else is due, show learning cards up to 20 min early

/** Start of the current "study day". The day rolls over at 04:00 so late-night reviews count as today. */
export function dayStart(now = Date.now()) {
  const d = new Date(now);
  if (d.getHours() < 4) d.setDate(d.getDate() - 1);
  d.setHours(4, 0, 0, 0);
  return d.getTime();
}

/**
 * The start of the study day `days` after (or, if negative, before) the one starting at `start`.
 * It moves by calendar days, not by 24 hours: on the two days a year when the clocks change, a
 * day is 23 or 25 hours long, and adding 24 hours would land in the wrong day.
 */
export function shiftDay(start, days) {
  const d = new Date(start);
  d.setDate(d.getDate() + days);
  d.setHours(4, 0, 0, 0);
  return d.getTime();
}

// ---------- when a card opens ----------
// A card you are still learning comes back after minutes, and is due at the minute its step ends. A card in
// review comes back after days, and for those the hour says nothing: answered at 21:00 and due tomorrow, it
// should be there tomorrow morning, not only from 21:00 on. So a review is due for the whole of its study
// day, from 04:00. The date saved with the card stays as exact as it was: only the question "is it due yet?"
// looks at the day and not at the hour. The Stats page counts its "due" bars by day in the same way.
const REVIEW = 2; // cards.state of a card in review (State.Review in lib/fsrs.js)

/** The moment from which a card can be studied: for a review the start of the study day it is due on, else the time it is due. */
export const opensAt = (state, due) => (state === REVIEW ? dayStart(due) : due);
/** Is this card (or grammar pattern: anything with a state and a due date) due now? */
export const isDue = (row, now) => opensAt(row.state, row.due) <= now;
/** The end of the study day that `now` is in. A review is due today exactly when its date is before this, which is how the queries below ask. */
export const dayEnd = (now) => shiftDay(dayStart(now), 1);
/** "Is it due?" as SQL, for the card called `card` in a query. Needs the values :now and :dayEnd (see dueAt). */
const DUE = (card) => `(CASE WHEN ${card}.state = ${REVIEW} THEN ${card}.due < :dayEnd ELSE ${card}.due <= :now END)`;
const dueAt = (now) => ({ now, dayEnd: dayEnd(now) });

/**
 * The memory of a card (or of anything else with a state and a due date) after an answer: the maths of
 * lib/fsrs.js, with one thing added. A review is due for the whole of its day, so one answered today must not
 * be due again before tomorrow. Its next date is at least a day away, and that is tomorrow on every day of the
 * year but one: the day the clocks go back has 25 hours, so a card answered in its first hour and due "a day
 * later" would still fall inside it, and come straight back. Then the date is moved on to the start of
 * tomorrow, which is less than an hour later.
 */
export function reschedule(row, rating, now, retention) {
  const next = schedule(row, rating, now, retention), tomorrow = dayEnd(now);
  return next.state === REVIEW && next.due < tomorrow ? { ...next, due: tomorrow } : next;
}

// ---------- which cards are in scope ----------
// Every queue query ends with SCOPE, which narrows it by three things:
//   :dir     the "directions to study" setting ('both', 'zh2en' or 'en2zh'), for the two reading cards
//   :listen  1 when listening cards are switched on in Settings, otherwise 0
//            ("what comes next" cards of a text are always studied: adding the text asked for them)
//   :tag     a tag id when reviewing one tag, or NULL for all cards
// Reviewing "by tag" only filters which cards are offered. Each card still has a single schedule,
// so a card reviewed under one tag is also done under every other tag it carries.
//
// The values are passed as named parameters (:dir, :tag, …), never pasted into the SQL text.
// SQLite then treats them strictly as data, which is what makes SQL injection impossible.
/** "Is this a kind of card you study?", for the card called `card` in a query (c, or o for another card of the same phrase). */
const studied = (card) => `((${card}.direction IN ('zh2en', 'en2zh') AND (:dir = 'both' OR ${card}.direction = :dir))
       OR (${card}.direction = 'listen' AND :listen = 1)
       OR ${card}.direction = 'next')`;
const SCOPE = ` AND ${studied('c')}
  AND (:tag IS NULL OR EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = c.note_id AND nt.tag_id = :tag))`;

// A new card is "held" for the day if another card of the same phrase was studied today:
// seeing 你好 → Hello and then Hello → ? (or hearing it) minutes later would give the answer away.
// counts() and nextCard() must both use this one rule (and the look-alike rule further down), or the
// page would promise cards that never come.
const NOT_HELD = ` AND NOT EXISTS (SELECT 1 FROM cards o JOIN reviews r ON r.card_id = o.id
                                   WHERE o.note_id = c.note_id AND o.id != c.id AND r.ts >= :start)`;

// A new card that is not held yet, but will be before its turn comes: another card of the same
// phrase is due right now. Cards that are due always come before new ones (see nextCard), so that
// one will be answered first, and from then on NOT_HELD holds this one for the day. Counting it as
// showable would promise a card that cannot come. Only the count needs this; nextCard reaches the
// due card first anyway. (A card being learnt whose step ends later today does not matter: the new one can be shown before it.)
const NOT_ABOUT_TO_BE_HELD = `NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = c.note_id AND o.id != c.id
                                          AND o.state != 0 AND ${DUE('o')} AND ${studied('o')})`;

// "Was this answer the card's first showing as a new card?" Every answer stores what the card was
// like just before it (reviews.prev, kept for undo), so the answer is prev.state = 0. This is how
// "new cards met today" is counted. A word you said you knew in a list's check never counts: its
// cards start in the review state, so their first answer, weeks later, is an ordinary review.
const WAS_NEW = "json_extract(r.prev, '$.state') = 0";

// ---------- look-alikes are met a day apart ----------
// Learning 买 (to buy) and 卖 (to sell) on the same day is what makes people confuse them. So when
// a word is met for the first time, the words it is easily taken for (compare() in lib/similar.js)
// wait until tomorrow, if you have not met them yet either. A word you already study is never held
// by this: only two first meetings are kept apart. The "Easy to mix up" setting switches it off.
//
// Likeness cannot be looked up in the database, it has to be worked out pair by pair. So the order
// matters: first the few words met today (the daily limits keep them few), then only the unmet
// words of the same length are compared with those. Comparing every new card with the whole deck
// would take minutes on a deck with a few word lists in it.

/** The short words met for the first time today, as compare() wants them: [{ id, key, pinyin }]. */
function firstMetToday(db, start) {
  return db.prepare(`
    SELECT DISTINCT n.id, n.card_key AS key, n.pinyin
    FROM reviews r JOIN cards c ON c.id = r.card_id JOIN notes n ON n.id = c.note_id
    WHERE r.ts >= :start AND ${WAS_NEW} AND length(n.card_key) <= ${LONGEST}
      AND NOT EXISTS (SELECT 1 FROM reviews r2 JOIN cards c2 ON c2.id = r2.card_id WHERE c2.note_id = n.id AND r2.ts < :start)`).all({ start });
}
// "Not met yet": none of the phrase's cards has ever been studied.
const UNMET = 'NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = n.id AND o.state != 0)';

/**
 * What today's first meetings hold back: { met, ids }. `met` are the words first met today; `ids`
 * are the notes not met yet that resemble one of them, and so wait until tomorrow.
 */
function heldAlike(db, start, settings) {
  // One request asks twice (the numbers, then the card), so the last answer is kept for as long as
  // the database has not changed: the same test, for the same reasons, as deckIndex() in lib/breakdown.js.
  if (db.isTransaction) return workOutHeld(db, start, settings);
  const stamp = `${db.prepare('SELECT total_changes() AS n').get().n}/${db.prepare('PRAGMA data_version').get().data_version}/${start}/${settings.mixUps}`;
  const last = keptHeld.get(db);
  if (last?.stamp === stamp) return last.held;
  const held = workOutHeld(db, start, settings);
  keptHeld.set(db, { stamp, held });
  return held;
}
const keptHeld = new WeakMap(); // database connection -> { stamp, held }
function workOutHeld(db, start, settings) {
  const met = settings.mixUps ? firstMetToday(db, start) : [];
  if (!met.length) return { met, ids: [] };
  const lengths = [...new Set(met.map((m) => [...m.key].length))]; // whole numbers we worked out ourselves: safe to write into the SQL
  const unmet = db.prepare(`SELECT n.id, n.card_key AS key, n.pinyin FROM notes n WHERE length(n.card_key) IN (${lengths.join(', ')}) AND ${UNMET}`).all();
  return { met, ids: unmet.filter((n) => met.some((m) => compare(m, n))).map((n) => n.id) };
}
/** The piece of SQL that leaves those notes out. The ids are numbers read from the database, never user text. */
const notAlike = (ids) => (ids.length ? ` AND c.note_id NOT IN (${ids.join(', ')})` : '');

// New cards come from three pools, each with its own daily limit, so that a word list or a text
// you are memorising does not eat into the new cards of your own deck (and the other way round):
//   own   cards you made yourself                           limit: newPerDay
//   list  cards a word list made (notes.source 'list')      limit: listNewPerDay, plus today's "More now"
//   text  the lines of a text, and "what comes next" cards  limit: textNewPerDay
// With the setting oneNewLimit on there is one limit, newPerDay, for all three together.
const POOL = "CASE WHEN c.direction = 'next' OR n.source = 'text' THEN 'text' WHEN n.source = 'list' THEN 'list' ELSE 'own' END";
const POOLS = ['own', 'list', 'text'];

/** How many new cards may still be introduced today, from each pool: { own, list, text, shared }. */
export function allowances(now = Date.now(), db = openDb(), s = getSettings(db)) {
  const start = dayStart(now);
  // new cards met today, per pool. Only today's answers are read (the index reviews_ts finds them),
  // so this stays quick however long your review history grows.
  const done = { own: 0, list: 0, text: 0 };
  for (const r of db.prepare(`
    SELECT ${POOL} AS pool, COUNT(*) AS n
    FROM reviews r JOIN cards c ON c.id = r.card_id JOIN notes n ON n.id = c.note_id
    WHERE r.ts >= ? AND ${WAS_NEW} GROUP BY pool`).all(start)) done[r.pool] = r.n;
  const extra = db.prepare('SELECT COALESCE(SUM(extra_cards), 0) AS n FROM word_lists WHERE extra_day = ?').get(start).n;
  if (s.oneNewLimit) {
    const left = Math.max(0, s.newPerDay + extra - done.own - done.list - done.text);
    return { own: left, list: left, text: left, shared: true };
  }
  return {
    own: Math.max(0, s.newPerDay - done.own),
    list: Math.max(0, s.listNewPerDay + extra - done.list),
    text: Math.max(0, s.textNewPerDay - done.text),
    shared: false,
  };
}

/**
 * How many phrases are in line for one of today's remaining new-card slots: they have a new card,
 * and none of their cards was met as a new card today. Phrases, not cards: a phrase gives one new
 * card a day (see NOT_HELD), however many of its cards are still new. lib/wordlists.js uses it to
 * decide how many more list words to turn into cards.
 *
 * A phrase whose new cards are held today only because an ordinary review of it was answered still
 * counts as in line. It cannot be shown today, but if it did not count, the word list would send
 * a fresh word in its place every time that happens, and words would arrive faster than the pace says.
 *
 * `atMost`: the caller only needs to know whether this many are in line (the slots left today), so
 * the count stops there. Without it, every new card in the deck would be read before each review
 * card, to learn a number that is then only compared with a handful. The answer is exact below
 * `atMost` and equal to it from there on.
 */
export function readyNewNotes(now = Date.now(), db = openDb(), { listOnly = false, atMost = Infinity } = {}) {
  if (atMost <= 0) return 0;
  // the phrases that have had their turn today: at most as many as the daily limits, found through the index on the time of an answer
  const metToday = new Set(db.prepare(`SELECT DISTINCT c.note_id AS id FROM reviews r JOIN cards c ON c.id = r.card_id
    WHERE r.ts >= ? AND ${WAS_NEW}`).all(dayStart(now)).map((r) => r.id));
  const inLine = new Set(); // a set, not a counter: a line of a text comes twice, once for its own cards and once for its "what comes next" card
  const streams = newStreams(scopeOf(getSettings(db), null));
  for (const { id } of newCardsInOrder(db, streams, (pool) => !listOnly || pool === 'list')) {
    if (!metToday.has(id)) inLine.add(id);
    if (inLine.size >= atMost) break; // enough to answer the caller's question: the rest of the pile is not read
  }
  return inLine.size;
}

/**
 * The kinds of card you study, going by Settings: the same choice SCOPE makes, as a list of names.
 * For code that counts cards outside the queue (the Stats page), so that it counts the cards
 * Review will actually offer and not the ones of a direction you switched off.
 */
export function studiedDirections(settings) {
  return [...wordDirections(settings), 'next'];
}

/**
 * The same without 'next': the kinds of card every word has and you study. A word of a list has
 * this many cards to get through ('next' cards belong to lines of a text, not to words).
 */
export function wordDirections(settings) {
  return [...(settings.directions === 'both' ? ['zh2en', 'en2zh'] : [settings.directions]), ...(settings.listening ? ['listen'] : [])];
}

/**
 * Direction names as the inside of an SQL list: 'zh2en', 'en2zh'  (for `direction IN (…)`).
 * Only for the names the two functions above return: they come from a fixed list, never from
 * user text, which is what makes it safe to write them into the SQL.
 */
export const directionsSql = (directions) => directions.map((d) => `'${d}'`).join(', ');


// ---------- the new cards, walked in order ----------
// Most of the queue is found by the database through an index: "cards due now" is a short stretch
// of cards_due however large the deck. New cards are different. Whether one can be shown depends on
// rules the database cannot look up (was another card of its phrase answered today? does its word
// resemble one met today?), and a deck can hold tens of thousands of them after a big import. So
// they are never all examined. The cards are read one at a time in the order they will be offered,
// each is checked only when it is reached, and the reading stops as soon as the question is
// answered: today's limits are full, or a card was found. The work follows today's limit, not the
// size of the pile.
//
// One thing would spoil that. Each pool has its own limit, so after your own limit is full the
// reading would go on looking for a list card or a text card, and in a deck that has none it would
// go through the whole pile to find that out. So each pool is read as a stream of its own, found
// through an index that leads straight to its cards, and the streams are merged back into the one
// order. A pool nobody is asking about is not read at all, and a pool with no cards ends at once:
//   own   the index cards_new (every new card, phrase by phrase), leaving out list and text phrases
//   list  the phrases a list made (index notes_source), each asked for its new cards
//   text  the same for the phrases of texts, plus the "what comes next" cards (index cards_new_next)
// Reviewing one tag, your own cards are read from the tag's phrases instead (index note_tags_order),
// so that a pile outside the tag is not gone through either.
const DIRECTION_RANK = { zh2en: 0, en2zh: 1, listen: 2 }; // the order of DIRECTION_ORDER in lib/notes.js; anything else comes last
const rank = (row) => DIRECTION_RANK[row.direction] ?? 3;

/** The streams of new cards, one or two per pool: [{ pool, sql, params }], each in the order of the phrases. */
function newStreams(scope) {
  const cols = 'c.id AS cardId, c.note_id AS id, c.direction, n.card_key AS key, n.pinyin';
  const directions = { dir: scope.dir, listen: scope.listen }, tagged = scope.tag != null;
  const inTag = tagged ? ' AND EXISTS (SELECT 1 FROM note_tags nt WHERE nt.note_id = c.note_id AND nt.tag_id = :tag)' : '';
  const withTag = (params) => (tagged ? { ...params, tag: scope.tag } : params);
  // CROSS JOIN tells SQLite to read the tables in the order written. Left to choose, it could start
  // from another table, and would then have to fetch and sort everything before giving the first card.
  const fromSource = (source) => ({
    pool: source,
    sql: `SELECT ${cols} FROM notes n INDEXED BY notes_source CROSS JOIN cards c INDEXED BY cards_new ON c.note_id = n.id
          WHERE n.source = '${source}' AND c.state = 0 AND c.direction != 'next' AND ${studied('c')}${inTag} ORDER BY n.id`,
    params: withTag(directions),
  });
  return [
    {
      pool: 'own',
      sql: tagged
        ? `SELECT ${cols} FROM note_tags t INDEXED BY note_tags_order CROSS JOIN cards c INDEXED BY cards_new ON c.note_id = t.note_id CROSS JOIN notes n ON n.id = c.note_id
           WHERE t.tag_id = :tag AND c.state = 0 AND c.direction != 'next' AND ${studied('c')} AND n.source NOT IN ('list', 'text') ORDER BY t.note_id`
        : `SELECT ${cols} FROM cards c INDEXED BY cards_new CROSS JOIN notes n ON n.id = c.note_id
           WHERE c.state = 0 AND c.direction != 'next' AND ${studied('c')} AND n.source NOT IN ('list', 'text') ORDER BY c.note_id`,
      params: withTag(directions),
    },
    fromSource('list'),
    fromSource('text'),
    {
      pool: 'text',
      sql: `SELECT ${cols} FROM cards c INDEXED BY cards_new_next CROSS JOIN notes n ON n.id = c.note_id
            WHERE c.state = 0 AND c.direction = 'next'${inTag} ORDER BY c.note_id`,
      params: withTag({}),
    },
  ];
}

/**
 * The new cards of the given streams (see newStreams), merged into the one order they are offered in:
 * by phrase, then by direction within the phrase. A generator: the database is read only as far as
 * the caller goes, so a caller that needs ten cards costs ten cards, whatever the size of the pile.
 * `wants(pool)` is asked again at every step: a pool that has filled up is no longer read.
 */
function* newCardsInOrder(db, streams, wants) {
  // One reader per stream, opened only when its pool is first wanted. A stream gives the phrases in
  // order, but the few cards of one phrase in the index's order (alphabetical by direction), so a
  // reader takes a whole phrase at a time and puts its cards in the order of their directions:
  //   phrase  the cards of the phrase being handed out; its first one is the stream's next card
  //   ahead   the first card of the following phrase, already read in order to see where this one ends
  const readers = streams.map((stream) => ({ ...stream, cards: null, phrase: [], ahead: null, ended: false }));
  const headOf = (reader) => {
    if (reader.phrase.length) return reader.phrase[0];
    if (reader.ended) return null;
    reader.cards ??= db.prepare(reader.sql).iterate(reader.params);
    if (reader.ahead) { reader.phrase.push(reader.ahead); reader.ahead = null; }
    for (;;) {
      const step = reader.cards.next();
      if (step.done) { reader.ended = true; break; }
      const row = { ...step.value, pool: reader.pool };
      if (reader.phrase.length && row.id !== reader.phrase[0].id) { reader.ahead = row; break; }
      reader.phrase.push(row);
    }
    reader.phrase.sort((x, y) => rank(x) - rank(y));
    return reader.phrase[0] ?? null;
  };
  try {
    for (;;) {
      // the earliest card among the streams still wanted: by phrase, then by direction within the phrase
      let first = null;
      for (const reader of readers) {
        if (!wants(reader.pool)) continue;
        const head = headOf(reader);
        if (!head) continue;
        const best = first?.phrase[0];
        if (!best || head.id < best.id || (head.id === best.id && rank(head) < rank(best))) first = reader;
      }
      if (!first) return;
      yield first.phrase.shift();
    }
  } finally {
    for (const reader of readers) reader.cards?.return?.(); // stop reading: the statements are released
  }
}

/**
 * Everything the questions about new cards share, for one moment and one scope:
 *   met             the words first met today (empty when the look-alike rule is off)
 *   rows(wants)     the new cards of the pools that are wanted, in the order they are offered, read from the
 *                   database only as far as the caller goes. `wants(pool)` is asked again at every step: a pool
 *                   that has filled up is no longer read.
 *   ready(row)      true if the card can still be shown today: not held, not about to be, not a look-alike of a word met today
 *   offerable(row)  the same without "about to be held": what nextCard() asks, which reaches the due card first anyway
 *   unmet(row)      none of the phrase's cards has ever been studied
 * Each answer about a card or a phrase is kept, so asking twice costs nothing.
 */
function newCards(db, scope, start, now, s) {
  const met = s.mixUps ? firstMetToday(db, start) : [];
  const lengths = new Set(met.map((m) => [...m.key].length));
  const streams = newStreams(scope);

  const rows = (wants) => newCardsInOrder(db, streams, wants);

  const kept = (work) => { const answers = new Map(); return (key) => { if (!answers.has(key)) answers.set(key, work(key)); return answers.get(key); }; };
  // the same rules, word for word, as the constants above: asked about one card instead of every card
  const notHeldQ = db.prepare(`SELECT 1 FROM cards c WHERE c.id = :card${NOT_HELD}`);
  const notAboutQ = db.prepare(`SELECT 1 FROM cards c WHERE c.id = :card AND ${NOT_ABOUT_TO_BE_HELD}`);
  const unmetQ = db.prepare(`SELECT ${UNMET} AS unmet FROM notes n WHERE n.id = ?`);
  const notHeld = kept((card) => Boolean(notHeldQ.get({ card, start })));
  const notAbout = kept((card) => Boolean(notAboutQ.get({ card, ...dueAt(now), dir: scope.dir, listen: scope.listen })));
  const unmetNote = kept((id) => Boolean(unmetQ.get(id).unmet));
  const unmet = (row) => unmetNote(row.id);
  // "held as a look-alike": not met yet, and resembling a word first met today (what heldAlike() lists for the whole deck)
  const resembles = new Map(); // note id -> does it resemble one of today's words
  const alike = (row) => {
    if (!met.length || !lengths.has([...row.key].length) || !unmet(row)) return false;
    if (!resembles.has(row.id)) resembles.set(row.id, met.some((m) => compare(m, row)));
    return resembles.get(row.id);
  };
  const offerable = (row) => notHeld(row.cardId) && !alike(row);
  const ready = (row) => offerable(row) && notAbout(row.cardId);
  return { met, rows, ready, offerable, unmet };
}

/**
 * How many new cards can really be shown in what is left of today. It walks through the phrases in
 * the order nextCard() will offer them, taking one while its pool has room, and leaves out a word
 * that resembles one taken before it: once that one has been met, this one will be held. Without
 * the walk, two unmet look-alikes would both be promised, and the second would never come.
 */
function showableNew(cards, left) {
  const room = left.shared ? { all: left.own } : { own: left.own, list: left.list, text: left.text };
  const slot = (pool) => (left.shared ? 'all' : pool);
  const anyRoom = () => Object.values(room).some((n) => n > 0);
  const met = [...cards.met], taken = new Set();
  for (const p of cards.rows((pool) => room[slot(pool)] > 0)) {
    if (taken.has(p.id) || !cards.ready(p)) continue; // a phrase gives one new card a day, whichever pool it comes from
    const unmet = cards.unmet(p);
    if (unmet && met.some((m) => compare(m, p))) continue;
    taken.add(p.id);
    room[slot(p.pool)] -= 1;
    if (unmet) met.push(p);
    if (!anyRoom()) break;
  }
  return taken.size;
}

/**
 * With the look-alike rule off there is nothing to walk for: the phrases that can give a card today
 * are counted per pool, each count stopping at the pool's limit (or, under one shared limit, all
 * together stopping at that limit), since a larger number would change nothing.
 */
function countReady(cards, left) {
  const n = { own: 0, list: 0, text: 0 }, counted = new Set();
  const total = () => n.own + n.list + n.text;
  const wants = left.shared ? () => total() < left.own : (pool) => n[pool] < left[pool];
  for (const p of cards.rows(wants)) {
    if (counted.has(p.id) || !cards.ready(p)) continue; // a phrase gives one new card a day, whichever pool it comes from (as in showableNew)
    counted.add(p.id);
    n[p.pool] += 1;
  }
  return total();
}

/** Is there a new card that could still be shown today in one of these pools? Stops at the first. */
function anyReady(cards, wants) {
  for (const p of cards.rows(wants)) if (cards.ready(p)) return true;
  return false;
}

const scopeOf = (settings, tagId) => ({ dir: settings.directions, listen: settings.listening ? 1 : 0, tag: tagId ?? null });
const walked = new WeakMap(); // the numbers counts() returned -> the new cards it looked at, for nextCard() to carry on with

/**
 * The numbers of the queue.
 *   why  when to work out the three numbers that explain why new cards are waiting (newTotal, newHeld,
 *        newHeldAlike). They need the whole pile of new cards counted, and every waiting word compared
 *        with today's: the only work here that grows with the deck. Only the "done" screen shows them:
 *        'always' (the default), 'whenDone' (only when no card can be shown now; the pages ask this way) or 'never'.
 */
export function counts(now = Date.now(), db = openDb(), tagId = null, { why = 'always' } = {}) {
  const s = getSettings(db), scope = scopeOf(s, tagId), start = dayStart(now);
  const count = (where, params) => db.prepare(`SELECT COUNT(*) n FROM cards c JOIN notes n ON n.id = c.note_id WHERE ${where}${SCOPE}`).get({ ...scope, ...params }).n;
  const learning = count('c.state IN (1,3) AND c.due <= :until', { until: now + LEARN_AHEAD });
  const review = count('c.state = 2 AND c.due < :dayEnd', { dayEnd: dayEnd(now) }); // every review of today's study day
  const cards = newCards(db, scope, start, now, s);
  // the daily limits on new cards are shared by every scope, so they deliberately ignore the tag
  const left = allowances(now, db, s);
  // What can be shown today goes by phrases: a phrase gives one new card a day, so five new words
  // are five new cards today even though they have fifteen new cards between them.
  const anyRoom = left.shared ? left.own > 0 : POOLS.some((p) => left[p] > 0);
  const showable = !anyRoom ? 0 : s.mixUps ? showableNew(cards, left) : countReady(cards, left);
  // "limit reached" = nothing new can be shown, and for some pool the reason is its limit, not the holding rule
  const limitReached = left.shared ? left.own === 0 && anyReady(cards, () => true)
    : showable === 0 && POOLS.some((p) => left[p] === 0) && anyReady(cards, (p) => left[p] === 0);
  const numbers = { learning, review, new: showable }; // new: the new cards that can actually be shown now
  if (why === 'always' || (why === 'whenDone' && learning + review + showable === 0)) {
    numbers.newTotal = count('c.state = 0', {}); // every card never studied
    // Waiting for tomorrow because of the two holding rules. Counted from the small side: the phrases
    // answered today (a few dozen, found through reviews_ts), and the look-alikes of today's new words.
    const held = heldAlike(db, start, s);
    const alike = held.ids.length ? count(`c.state = 0 AND c.note_id IN (${held.ids.join(', ')})`, {}) : 0;
    const samePhrase = count(`c.state = 0 AND c.note_id IN (SELECT o.note_id FROM reviews r JOIN cards o ON o.id = r.card_id WHERE r.ts >= :start)
      AND NOT (1${NOT_HELD})${notAlike(held.ids)}`, { start });
    numbers.newHeld = samePhrase + alike;
    numbers.newHeldAlike = alike;         // of those: held as look-alikes
  }
  numbers.limitReached = limitReached;
  numbers.doneToday = db.prepare('SELECT COUNT(*) n FROM reviews WHERE ts >= ?').get(start).n;
  walked.set(numbers, { cards, left, now, tagId });
  return numbers;
}

/**
 * The next card to study, or null when you are done for now.
 * `known`: the result of counts() for this same moment and tag, if the caller has it already
 * (the server shows the numbers beside the card), so the queue is not counted a second time.
 */
export function nextCard(now = Date.now(), db = openDb(), tagId = null, known = null) {
  const s = getSettings(db), scope = scopeOf(s, tagId);
  const pick = (where, order, params) => db.prepare(`
    SELECT c.*, n.hanzi, n.pinyin, n.english, n.notes, n.needs_check
    FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE ${where}${SCOPE} ORDER BY ${order} LIMIT 1`).get({ ...scope, ...params });

  // 1. cards in a learning step that are due
  let card = pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now });
  // 2. reviews that are due, which is all of today's (see "when a card opens" above): most overdue relative to their
  //    stability first. How late a card is counts to the end of today, not to this minute: a card due tonight is
  //    not late yet, and counted to now its lateness would be below zero, which puts the strongest memory first.
  card ||= pick('c.state = 2 AND c.due < :dayEnd', '(:dayEnd - c.due) / MAX(c.stability, 0.1) DESC', { dayEnd: dayEnd(now) });
  // 3. a new card, within today's limit and not held back (see NOT_HELD above): the first one the
  //    walk reaches, from a pool that still has room today
  const numbers = card ? null : known ?? counts(now, db, tagId, { why: 'never' });
  if (!card && numbers.new > 0) {
    const kept = walked.get(numbers);
    const { cards, left } = kept?.now === now && kept.tagId === tagId ? kept
      : { cards: newCards(db, scope, dayStart(now), now, s), left: allowances(now, db, s) };
    for (const row of cards.rows((pool) => left[pool] > 0)) {
      if (!cards.offerable(row)) continue;
      card = pick('c.id = :id', 'c.id', { id: row.cardId });
      break;
    }
  }
  // 4. nothing else: pull a learning card forward a little
  card ||= pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now + LEARN_AHEAD });
  if (!card) return null;
  if (card.direction === 'next') card.cue = cueFor(card.note_id, db); // the lines that come before it
  card.examples = examplesFor(card.note_id, db).slice(0, REVIEW_SHOWS); // shown on the answer side
  // words it is easy to take this one for, among those you have studied: shown with the answer too
  card.lookalikes = lookalikes(card.hanzi, { noteId: card.note_id, pinyin: card.pinyin, studiedOnly: true }, db);
  const p = preview(card, now, s.retention);
  card.intervals = Object.fromEntries(Object.entries(p).map(([g, ms]) => [g, humanInterval(ms)]));
  return card;
}

/**
 * When the next already-started card can be studied (for "Next card in 3 h"), or null. For a card being
 * learnt that is when its step ends, and for a review it is 04:00 on the day it is due.
 */
export function nextDue(db = openDb(), tagId = null) {
  const scope = scopeOf(getSettings(db), tagId);
  const first = (where) => db.prepare(`SELECT MIN(c.due) AS due FROM cards c WHERE ${where}${SCOPE}`).get(scope).due;
  const learning = first('c.state IN (1,3)'), review = first('c.state = 2');
  const times = [learning, review == null ? null : opensAt(REVIEW, review)].filter((t) => t != null);
  return times.length ? Math.min(...times) : null;
}

/** Writes a card's schedule: `fields` holds a value for each of MEMORY_FIELDS in lib/fsrs.js (extra properties are ignored). */
export function writeSchedule(db, cardId, fields) {
  db.prepare(`UPDATE cards SET ${MEMORY_FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...MEMORY_FIELDS.map((k) => fields[k]), cardId);
}

/**
 * Records an answer and reschedules the card.
 * expectReps: how many times the card had been answered when the page showed it. If the card has been
 * answered since (a double press, or two tabs), the answer is refused instead of being counted twice.
 */
export function answer(cardId, rating, { mode = 'flip', durationMs = null, now = Date.now(), expectReps = null } = {}, db = openDb()) {
  if (![1, 2, 3, 4].includes(rating)) throw httpError(400, 'rating must be 1-4');
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
  if (!card) throw httpError(404, gone('card'));
  if (expectReps != null && card.reps !== expectReps) throw httpError(409, ANSWERED);
  const next = reschedule(card, rating, now, getSettings(db).retention);
  const prev = Object.fromEntries(MEMORY_FIELDS.map((k) => [k, card[k]]));
  tx(db, () => {
    writeSchedule(db, cardId, next);
    db.prepare('INSERT INTO reviews(card_id, ts, rating, mode, duration_ms, prev) VALUES(?, ?, ?, ?, ?, ?)')
      .run(cardId, now, rating, mode, durationMs, JSON.stringify(prev));
  });
  return next;
}

/** Undo the most recent answer (for mis-clicks). */
export function undo(db = openDb()) {
  const last = db.prepare('SELECT * FROM reviews ORDER BY id DESC LIMIT 1').get();
  if (!last || Date.now() - last.ts > DAY) return null;
  const prev = JSON.parse(last.prev);
  tx(db, () => {
    writeSchedule(db, last.card_id, prev);
    db.prepare('DELETE FROM reviews WHERE id = ?').run(last.id);
  });
  return last.card_id;
}
