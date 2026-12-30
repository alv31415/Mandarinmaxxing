// Decides which card to show next, and records answers. The memory maths lives in fsrs.js;
// this file is the "queue" around it.
import { openDb, tx, getSettings } from './db.js';
import { schedule, preview, humanInterval, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { DIRECTION_ORDER } from './notes.js';
import { cueFor } from './texts.js';
import { examplesFor } from './examples.js';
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
// due card first anyway. (A card due later today does not matter: the new one can be shown before it.)
const NOT_ABOUT_TO_BE_HELD = `NOT EXISTS (SELECT 1 FROM cards o WHERE o.note_id = c.note_id AND o.id != c.id
                                          AND o.state != 0 AND o.due <= :now AND ${studied('o')})`;

// "Was this answer the card's first showing as a new card?" Every answer stores what the card was
// like just before it (reviews.prev, kept for undo), so the answer is prev.state = 0. This is how
// "new cards met today" is counted. A word you said you knew in a list's check never counts: its
// cards start in the review state, so their first answer, weeks later, is an ordinary review.
const WAS_NEW = "json_extract(r.prev, '$.state') = 0";
// A phrase one of whose cards was met as a new card today: it has had its turn for the day.
const NOT_MET_TODAY = ` AND NOT EXISTS (SELECT 1 FROM cards o JOIN reviews r ON r.card_id = o.id
                                        WHERE o.note_id = c.note_id AND r.ts >= :start AND ${WAS_NEW})`;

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

/**
 * How many new cards can really be shown in what is left of today. It walks through the phrases in
 * the order nextCard() will offer them, taking one while its pool has room, and leaves out a word
 * that resembles one taken before it: once that one has been met, this one will be held. Without
 * the walk, two unmet look-alikes would both be promised, and the second would never come.
 */
function showableNew(db, scope, start, now, left, held) {
  const room = left.shared ? { all: left.own } : { own: left.own, list: left.list, text: left.text };
  const slot = (pool) => (left.shared ? 'all' : pool);
  const anyRoom = () => Object.values(room).some((n) => n > 0);
  if (!anyRoom()) return 0;
  const phrases = db.prepare(`
    SELECT c.note_id AS id, n.card_key AS key, n.pinyin, ${POOL} AS pool, ${UNMET} AS unmet
    FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0${NOT_HELD} AND ${NOT_ABOUT_TO_BE_HELD}${notAlike(held.ids)}${SCOPE}
    GROUP BY c.note_id, pool ORDER BY n.created_at, n.id`).all({ ...scope, start, now });
  const met = [...held.met], taken = new Set();
  for (const p of phrases) {
    if (room[slot(p.pool)] <= 0 || taken.has(p.id)) continue; // a phrase gives one new card a day, whichever pool it comes from
    if (p.unmet && met.some((m) => compare(m, p))) continue;
    taken.add(p.id);
    room[slot(p.pool)] -= 1;
    if (p.unmet) met.push(p);
    if (!anyRoom()) break;
  }
  return taken.size;
}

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
 */
export function readyNewNotes(now = Date.now(), db = openDb(), { listOnly = false } = {}) {
  return db.prepare(`SELECT COUNT(DISTINCT c.note_id) AS n FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0${NOT_MET_TODAY}${listOnly ? ` AND ${POOL} = 'list'` : ''}${SCOPE}`)
    .get({ ...scopeOf(getSettings(db), null), start: dayStart(now) }).n;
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

const scopeOf = (settings, tagId) => ({ dir: settings.directions, listen: settings.listening ? 1 : 0, tag: tagId ?? null });

export function counts(now = Date.now(), db = openDb(), tagId = null) {
  const s = getSettings(db), scope = scopeOf(s, tagId), start = dayStart(now);
  const count = (where, params) => db.prepare(`SELECT COUNT(*) n FROM cards c JOIN notes n ON n.id = c.note_id WHERE ${where}${SCOPE}`).get({ ...scope, ...params }).n;
  const learning = count('c.state IN (1,3) AND c.due <= :until', { until: now + LEARN_AHEAD });
  const review = count('c.state = 2 AND c.due <= :until', { until: now });
  const newTotal = count('c.state = 0', {});
  // New cards that are not held back today, per pool: `cards` of them, belonging to `ready` phrases.
  // What can be shown today goes by phrases: a phrase gives one new card a day, so five new words
  // are five new cards today even though they have fifteen new cards between them.
  const ready = { own: 0, list: 0, text: 0 };
  let readyCards = 0;
  const held = heldAlike(db, start, s); // words waiting because they resemble one first met today
  // `cards` counts every card not held now (the rest is "held until tomorrow"); `n` counts the
  // phrases that can still give a card today, which leaves out the ones about to be held.
  for (const r of db.prepare(`SELECT ${POOL} AS pool, COUNT(*) AS cards,
      COUNT(DISTINCT CASE WHEN ${NOT_ABOUT_TO_BE_HELD} THEN c.note_id END) AS n
    FROM cards c JOIN notes n ON n.id = c.note_id
    WHERE c.state = 0${NOT_HELD}${notAlike(held.ids)}${SCOPE} GROUP BY pool`).all({ ...scope, start, now })) { ready[r.pool] = r.n; readyCards += r.cards; }
  const readyAll = ready.own + ready.list + ready.text;
  // the daily limits on new cards are shared by every scope, so they deliberately ignore the tag
  const left = allowances(now, db, s);
  // With the look-alike rule off, the sum is enough; with it on, the phrases are walked through (showableNew).
  const showable = s.mixUps ? showableNew(db, scope, start, now, left, held)
    : left.shared ? Math.min(readyAll, left.own) : POOLS.reduce((sum, p) => sum + Math.min(ready[p], left[p]), 0);
  // "limit reached" = nothing new can be shown, and for some pool the reason is its limit, not the holding rule
  const limitReached = left.shared ? left.own === 0 && readyAll > 0
    : showable === 0 && POOLS.some((p) => left[p] === 0 && ready[p] > 0);
  return {
    learning, review,
    new: showable,                        // new cards that can actually be shown now
    newTotal,                             // every card never studied
    newHeld: newTotal - readyCards,       // waiting for tomorrow because of the two holding rules
    newHeldAlike: held.ids.length ? count(`c.state = 0 AND c.note_id IN (${held.ids.join(', ')})`, {}) : 0, // of those: held as look-alikes
    limitReached,
    doneToday: db.prepare('SELECT COUNT(*) n FROM reviews WHERE ts >= ?').get(start).n,
  };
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
  // 2. reviews that are due — most overdue relative to their stability first
  card ||= pick('c.state = 2 AND c.due <= :now', '(:now - c.due) / MAX(c.stability, 0.1) DESC', { now });
  // 3. a new card, within today's limit and not held back (see NOT_HELD above)
  if (!card && (known ?? counts(now, db, tagId)).new > 0) {
    const left = allowances(now, db, s); // only from a pool that still has room today
    card = pick(`c.state = 0${NOT_HELD}${notAlike(heldAlike(db, dayStart(now), s).ids)} AND ((${POOL} = 'own' AND :own = 1) OR (${POOL} = 'list' AND :list = 1) OR (${POOL} = 'text' AND :text = 1))`,
      `n.created_at, n.id, ${DIRECTION_ORDER}`, { start: dayStart(now), ...Object.fromEntries(POOLS.map((p) => [p, left[p] > 0 ? 1 : 0])) });
  }
  // 4. nothing else: pull a learning card forward a little
  card ||= pick('c.state IN (1,3) AND c.due <= :until', 'c.due', { until: now + LEARN_AHEAD });
  if (!card) return null;
  if (card.direction === 'next') card.cue = cueFor(card.note_id, db); // the lines that come before it
  card.examples = examplesFor(card.note_id, db).slice(0, 3); // shown on the answer side
  // words it is easy to take this one for, among those you have studied: shown with the answer too
  card.lookalikes = lookalikes(card.hanzi, { noteId: card.note_id, pinyin: card.pinyin, studiedOnly: true }, db);
  const p = preview(card, now, s.retention);
  card.intervals = Object.fromEntries(Object.entries(p).map(([g, ms]) => [g, humanInterval(ms)]));
  return card;
}

/** When the next already-started card comes due (for "Next card in 3 h"), or null. */
export function nextDue(db = openDb(), tagId = null) {
  return db.prepare(`SELECT MIN(c.due) AS due FROM cards c WHERE c.state != 0${SCOPE}`).get(scopeOf(getSettings(db), tagId)).due;
}

// The columns that make up a card's schedule. A new one is added here, and nowhere else.
const FIELDS = ['state', 'due', 'stability', 'difficulty', 'reps', 'lapses', 'last_review'];

/** Writes a card's schedule: `fields` holds a value for each of FIELDS (extra properties are ignored). */
export function writeSchedule(db, cardId, fields) {
  db.prepare(`UPDATE cards SET ${FIELDS.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...FIELDS.map((k) => fields[k]), cardId);
}

/**
 * Records an answer and reschedules the card.
 * expectReps: how many times the card had been answered when the page showed it. If the card has been
 * answered since (a double press, or two tabs), the answer is refused instead of being counted twice.
 */
export function answer(cardId, rating, { mode = 'flip', durationMs = null, now = Date.now(), expectReps = null } = {}, db = openDb()) {
  if (![1, 2, 3, 4].includes(rating)) throw httpError(400, 'rating must be 1-4');
  const card = db.prepare('SELECT * FROM cards WHERE id = ?').get(cardId);
  if (!card) throw httpError(404, 'No such card.');
  if (expectReps != null && card.reps !== expectReps) throw httpError(409, 'That card was already answered.');
  const next = schedule(card, rating, now, getSettings(db).retention);
  const prev = Object.fromEntries(FIELDS.map((k) => [k, card[k]]));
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
