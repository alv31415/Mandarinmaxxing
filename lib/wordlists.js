// Ready-made word lists (HSK 1, HSK 2, …) that you can fetch from the Discover page.
//
// The app does not come with the words. CATALOGUE below only describes each list and says where it
// lives on the internet; pressing "Fetch" downloads that one list and stores its words in two tables
// (both defined in db.js):
//   word_lists   one row per list you fetched: its tag and its switches
//   list_words   one row per word of the list, most common first, with the list's own meaning for it
//
// The words and their meanings are Pandarin's (https://pandarin.me, CC BY 4.0): short meanings
// written for learners, following the official HSK syllabus. A dictionary entry is no substitute:
// it lists every sense a word ever had, in no order of usefulness (see docs/HOW_IT_WORKS.md).
//
// A list word is not a card yet. It becomes one (a note with its cards, like any other) in three ways:
//   feedLists()  a few each day, as many as the daily limit for list cards allows (lib/scheduler.js)
//   moreNow()    ten at once, when you ask
//   judgeWord()  one at a time in "check what I already know": a word you knew comes back once in
//                about three weeks, a word you did not know becomes an ordinary new card.
//                The check only asks about words you have probably met (classify()); the rest are
//                taken to be new and arrive through feedLists() without asking.
// Nothing records which words became cards: a word is "waiting" exactly while no note has its
// characters (list_words.key = notes.card_key). So a card you made yourself counts for the list too,
// and deleting a card makes its word wait again.
//
// The syllabus lists some words at two levels with different meanings: 只 is "measure word for
// animals" (zhī) at level 1 and "only" (zhǐ) at level 3. A card shows the meanings of the lists you
// have fetched, merged (cardFields()). Fetching level 3 later adds "only" to the card you got from
// level 1, and the list's box on the Discover page says which cards changed.
import { openDb, tx, getSettings } from './db.js';
import { createNote, DIRECTIONS } from './notes.js';
import { addNoteTag, tagName, tagIdOf } from './tags.js';
import { hanChars, autoPinyin, cardKey } from './dictionary.js';
import { allowances, readyNewNotes, dayStart, wordDirections, directionsSql, writeSchedule } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';

const KNOWN_DAYS = 21;   // a word you say you know is first asked after this many days …
const KNOWN_GAP = 3;     // … and each further card of the same word this many days later, so they do not answer each other
const SOLID_DAYS = 21;   // a word counts as "solid" once every card of it you study is expected to last this long
const MORE = 10;         // how many words "More now" adds
const MAX_WORDS = 20000; // more than any real list: a download claiming more is not a word list

// ---------- the catalogue ----------
const HSK_SOURCE = {
  source: 'Pandarin',
  sourceUrl: 'https://github.com/NapoleonB17/pandarin-hsk-3.0-vocabulary-list',
  credit: 'Word lists: Pandarin (https://pandarin.me), CC BY 4.0',
  licence: 'CC BY 4.0',
};
const hskUrl = (name) => `https://raw.githubusercontent.com/NapoleonB17/pandarin-hsk-3.0-vocabulary-list/main/en/hsk-${name}-vocabulary-list.csv`;
// `words` is how many the syllabus gives the level; the real number is known once the list is fetched.
const HSK = [
  [1, 300, 'The first words of the official Chinese proficiency syllabus (2025 edition): the most basic everyday vocabulary.'],
  [2, 200, 'The words level 2 adds. With levels 1 and 2 you have 500 words.'],
  [3, 500, 'The words level 3 adds. With levels 1 to 3 you have 1,000 words.'],
  [4, 1000, 'The words level 4 adds. With levels 1 to 4 you have 2,000 words.'],
  [5, 1600, 'The words level 5 adds. With levels 1 to 5 you have 3,600 words.'],
  [6, 1800, 'The words level 6 adds. With levels 1 to 6 you have 5,400 words.'],
  [7, 5600, 'The advanced band, levels 7 to 9 together: the rest of the syllabus, 11,000 words in all.'],
];
export const CATALOGUE = HSK.map(([level, words, description]) => ({
  id: `hsk-${level}`, title: level === 7 ? 'HSK 7–9' : `HSK ${level}`, tag: level === 7 ? 'HSK 7-9' : `HSK ${level}`,
  words, description, level, url: hskUrl(level === 7 ? '7-9' : level), ...HSK_SOURCE,
}));
const entryOf = (id) => {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (!entry) throw httpError(404, 'No such word list.');
  return entry;
};
/** Where a list comes in the syllabus (HSK 1 before HSK 3): the order in which meanings are merged. */
const levelOf = (id) => CATALOGUE.find((e) => e.id === id)?.level ?? 99;

// ---------- fetching ----------
/** Gets one list from the internet, as the text of its file. */
async function downloadList(entry) {
  try {
    const res = await fetch(entry.url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    return await res.text();
  } catch {
    throw httpError(502, 'The list could not be downloaded. Check your internet connection and try again.');
  }
}

/**
 * A CSV file as rows of fields. CSV is a table written as text: one row per line, fields separated
 * by commas. A field that itself contains a comma is wrapped in double quotes ("to hit, to strike"),
 * and a double quote inside such a field is written twice.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', quoted = false;
  const src = String(text).replace(/^\uFEFF/, ''); // some files start with an invisible "byte order mark"
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f !== '')) rows.push(row);
  return rows;
}

/**
 * Turns a downloaded list into the words we store, most common first. The file is somebody else's
 * data, so nothing in it is trusted: a row that is not shaped like a word is skipped.
 * A word the level lists twice (过: guò "to pass" and guo "has happened before") becomes one word with two senses.
 */
export function readList(text, db = openDb()) {
  const [header, ...rows] = parseCsv(text);
  const col = (name) => (header ?? []).findIndex((h) => h.trim().toLowerCase() === name);
  const at = { word: col('word'), pinyin: col('pinyin'), meaning: col('meaning') };
  if (at.word < 0 || at.meaning < 0 || rows.length > MAX_WORDS) throw httpError(502, 'The downloaded file is not a word list.');
  const words = new Map();
  for (const row of rows) {
    const hanzi = (row[at.word] ?? '').trim(), meaning = (row[at.meaning] ?? '').trim().slice(0, 300);
    if (!meaning || hanzi.length > 20 || !hanChars(hanzi).length) continue;
    const key = cardKey(hanzi);
    if (!words.has(key)) words.set(key, { key, hanzi, senses: [] });
    words.get(key).senses.push({ reading: (row[at.pinyin] ?? '').trim().slice(0, 60), meaning });
  }
  if (!words.size) throw httpError(502, 'The downloaded file holds no words.');
  // How common each word is comes from the reference data on this computer (ref.hsk.freq: 1 is the
  // most common word). A word it does not know goes last, in the file's order.
  const rank = new Map(db.prepare('SELECT simp, freq FROM ref.hsk WHERE freq IS NOT NULL').all().map((r) => [r.simp, r.freq]));
  return [...words.values()]
    .map((w) => ({ ...w, pinyin: cardPinyin(w.hanzi, w.senses[0].reading) }))
    .sort((a, b) => (rank.get(a.key) ?? Infinity) - (rank.get(b.key) ?? Infinity)); // sort() keeps the file's order among equals
}

/**
 * The pinyin a card gets. It is the app's own (one syllable per character, as the rest of the app
 * expects; the list writes "hǎowánr" in one piece). The list is only asked which reading is meant,
 * and only for a single character, where the dictionary cannot know: 只 is zhī on this list, not zhǐ.
 */
function cardPinyin(hanzi, reading) {
  const ours = autoPinyin(hanzi);
  const theirs = reading.toLowerCase();
  if ([...hanzi].length === 1 && /^[a-zü\u00e0-\u01dc]+$/.test(theirs) && theirs !== ours) return theirs;
  return ours;
}

/**
 * One meaning from a word's senses, in the order of the syllabus. A sense with another reading than
 * the first says so: "measure word for animals; (zhǐ) only".
 */
export function mergeSenses(senses) {
  const first = senses[0]?.reading.toLowerCase(), parts = [];
  for (const s of senses) {
    const reading = s.reading.toLowerCase();
    // some meanings already end with their reading, e.g. "to return, to give back (huán)"
    const text = reading && reading !== first && !s.meaning.includes(`(${s.reading})`) ? `(${s.reading}) ${s.meaning}` : s.meaning;
    if (!parts.includes(text)) parts.push(text);
  }
  return parts.join('; ');
}

/**
 * What a card for these characters says, going by the lists you have fetched: the pinyin of the
 * lowest level that has the word, and the meanings of all of them merged. null if no fetched list has it.
 */
function cardFields(key, db) {
  const rows = db.prepare('SELECT list_id, hanzi, pinyin, senses FROM list_words WHERE key = ?').all(key)
    .sort((a, b) => levelOf(a.list_id) - levelOf(b.list_id));
  if (!rows.length) return null;
  return { hanzi: rows[0].hanzi, pinyin: rows[0].pinyin, english: mergeSenses(rows.flatMap((r) => JSON.parse(r.senses))) };
}

/**
 * Downloads a list and stores it. Cards you already have that are on the list get its tag at once.
 * A card that an earlier list made, and whose meaning you have not edited, also gains this list's
 * meaning for the word; which cards changed is kept in word_lists.notice for the page to show.
 * `download` is replaceable so the tests can hand over a file without touching the internet.
 */
export async function fetchList(id, { placement = false, download = downloadList } = {}, db = openDb()) {
  const entry = entryOf(id);
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return listState(id, Date.now(), db);
  const words = readList(await download(entry), db);
  // The download took a moment. If the same list was fetched meanwhile (a double click), it is there already.
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return listState(id, Date.now(), db);
  tx(db, () => {
    // what the cards of these words say now, before this list adds to them
    const before = new Map(words.map((w) => [w.key, cardFields(w.key, db)]));
    db.prepare('INSERT INTO word_lists(id, title, tag, placement, added_at) VALUES(?, ?, ?, ?, ?)')
      .run(id, entry.title, tagName(entry.tag), placement ? 1 : 0, Date.now());
    const ins = db.prepare('INSERT INTO list_words(list_id, position, key, hanzi, pinyin, senses) VALUES(?, ?, ?, ?, ?, ?)');
    words.forEach((w, i) => ins.run(id, i, w.key, w.hanzi, w.pinyin, JSON.stringify(w.senses)));

    const changed = [];
    const mine = db.prepare('SELECT n.id, n.hanzi, n.pinyin, n.english, n.source, n.card_key AS key FROM list_words w JOIN notes n ON n.card_key = w.key WHERE w.list_id = ?').all(id);
    for (const note of mine) {
      addNoteTag(note.id, entry.tag, db);
      const was = before.get(note.key), now = cardFields(note.key, db);
      // Only a card a list made, still saying exactly what the lists gave it: your own wording is never overwritten.
      if (!was || note.source !== 'list' || note.english !== was.english || now.english === was.english) continue;
      db.prepare('UPDATE notes SET english = ?, pinyin = ? WHERE id = ?').run(now.english, note.pinyin === was.pinyin ? now.pinyin : note.pinyin, note.id);
      changed.push({ noteId: note.id, hanzi: note.hanzi, before: was.english, after: now.english });
    }
    if (changed.length) db.prepare('UPDATE word_lists SET notice = ? WHERE id = ?').run(JSON.stringify(changed), id);
    classify(id, db);
  });
  return listState(id, Date.now(), db);
}

/** Forgets a list. The cards it made stay, with their tag; only the waiting words go. */
export function removeList(id, db = openDb()) {
  db.prepare('DELETE FROM word_lists WHERE id = ?').run(id); // its list_words go with it (ON DELETE CASCADE)
}

/** Switches of a fetched list: { placement, paused }. Only the ones given change. { seen: true } clears the note about merged meanings. */
export function updateList(id, patch, db = openDb()) {
  const row = fetched(id, db);
  for (const name of ['placement', 'paused']) {
    if (patch?.[name] == null) continue;
    if (typeof patch[name] !== 'boolean') throw httpError(400, `${name} must be true or false.`);
    db.prepare(`UPDATE word_lists SET ${name} = ? WHERE id = ?`).run(patch[name] ? 1 : 0, row.id);
    if (name === 'placement' && patch[name]) classify(row.id, db); // switching the check on: go by the deck as it is now
  }
  if (patch?.seen === true) db.prepare("UPDATE word_lists SET notice = '' WHERE id = ?").run(row.id);
  return listState(id, Date.now(), db);
}

function fetched(id, db) {
  const row = db.prepare('SELECT * FROM word_lists WHERE id = ?').get(id);
  if (!row) throw httpError(404, 'That list has not been fetched.');
  return row;
}

// ---------- from word to card ----------
const WAITING = 'NOT EXISTS (SELECT 1 FROM notes n WHERE n.card_key = w.key)';

// ---------- which words you have probably met ----------
// The check would be tedious if it asked about every word. Your deck already says a lot:
//   2  the word appears inside one of your cards (我们 inside 我们去吧)
//   1  it does not, but every character of it is in your cards (今天, when you have 今年 and 明天)
//   0  it has a character you have never had: taken to be new, and not asked about
// "Your cards" are the ones you made yourself, plus list cards you have started studying or said
// you knew. A list card that is still waiting to be studied tells nothing about what you know.
// The answer is stored (list_words.met) rather than worked out each time, so that the questions
// do not shift under you as the list's own new cards arrive.
function classify(id, db) {
  const known = db.prepare(`SELECT n.card_key AS key FROM notes n
    WHERE n.source != 'list' OR EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0)`).all().map((r) => r.key);
  const text = known.join('\n'), chars = new Set(text);
  const set = db.prepare('UPDATE list_words SET met = ? WHERE list_id = ? AND key = ?');
  tx(db, () => {
    for (const { key } of db.prepare('SELECT key FROM list_words WHERE list_id = ?').all(id)) {
      set.run(text.includes(key) ? 2 : [...key].every((c) => chars.has(c)) ? 1 : 0, id, key);
    }
  });
}
/** Lists stored before `met` existed (or never looked at since) are worked out now. */
function classifyMissing(db) {
  for (const { list_id } of db.prepare('SELECT DISTINCT list_id FROM list_words WHERE met IS NULL').all()) classify(list_id, db);
}

// Which waiting words: all of them, the ones the check asks about, or the ones it leaves alone.
const GROUP = { all: '', met: ' AND w.met > 0', unmet: ' AND w.met = 0' };
/** The words a list hands out by itself: all of them, or with the check on only those it does not ask about. */
const fedGroup = (row) => (row.placement ? 'unmet' : 'all');

/** The next words of a list that are not cards yet, as a card would show them: most likely met first, then most common. */
function waitingWords(id, limit, db, group = 'all') {
  return db.prepare(`SELECT w.key FROM list_words w WHERE w.list_id = ? AND ${WAITING}${GROUP[group]} ORDER BY w.met DESC, w.position LIMIT ?`).all(id, limit)
    .map((w) => cardFields(w.key, db));
}
const waitingCount = (id, db, group = 'all') => db.prepare(`SELECT COUNT(*) AS n FROM list_words w WHERE w.list_id = ? AND ${WAITING}${GROUP[group]}`).get(id).n;

/**
 * The same three counts for every list at once: Map of list id → { all, met, unmet }.
 * One pass over the waiting words instead of three questions per list, which is what the Discover
 * page needs (it shows all lists together). Lists with nothing waiting are not in the map: use NONE.
 */
function waitingCounts(db) {
  const counts = new Map();
  const rows = db.prepare(`SELECT w.list_id AS id, w.met AS met, COUNT(*) AS n FROM list_words w WHERE ${WAITING} GROUP BY w.list_id, w.met`).all();
  for (const { id, met, n } of rows) {
    if (!counts.has(id)) counts.set(id, { all: 0, met: 0, unmet: 0 });
    const c = counts.get(id);
    c.all += n;
    if (met > 0) c.met += n;
    else if (met === 0) c.unmet += n;
  }
  return counts;
}
const NONE = { all: 0, met: 0, unmet: 0 };

/** Makes the card. source 'list' is what puts it in the list pool of new cards (see scheduler.js); the tag is added by createNote. */
const makeCard = (word, db) => createNote({ hanzi: word.hanzi, pinyin: word.pinyin, english: word.english, source: 'list' }, db);

/**
 * Tops up the new cards from word lists: turns just enough waiting words into cards for today's
 * limit to be usable, and no more, so a list of 1,000 words never lands in your deck at once.
 * Called before the review queue is read. A paused list is left alone, and so are the words a list's check will ask about.
 * Returns how many words became cards.
 */
export function feedLists(now = Date.now(), db = openDb()) {
  const start = dayStart(now);
  classifyMissing(db);
  const lists = db.prepare(`SELECT l.id, l.placement FROM word_lists l WHERE l.paused = 0
    AND EXISTS (SELECT 1 FROM list_words w WHERE w.list_id = l.id AND ${WAITING} AND (l.placement = 0 OR w.met = 0)) ORDER BY l.added_at, l.id`).all()
    // with several lists going, each new word comes from the one that gave the fewest today
    .map((l) => ({ ...l, today: db.prepare(`SELECT COUNT(*) AS n FROM list_words w JOIN notes n ON n.card_key = w.key
      WHERE w.list_id = ? AND n.source = 'list' AND n.created_at >= ?`).get(l.id, start).n }));
  if (!lists.length) return 0;
  const left = allowances(now, db);
  // With one shared limit, your own new cards fill it first; list words only take what is left.
  let need = Math.min(500, left.list - readyNewNotes(now, db, { listOnly: !left.shared }));
  let made = 0;
  tx(db, () => {
    while (need > 0 && lists.length) {
      lists.sort((a, b) => a.today - b.today);
      const [word] = waitingWords(lists[0].id, 1, db, fedGroup(lists[0]));
      if (!word) { lists.shift(); continue; }
      makeCard(word, db);
      lists[0].today++; need--; made++;
    }
  });
  return made;
}

/** "More now": the next ten words become cards straight away, and today's limit grows to fit them. */
export function moreNow(id, now = Date.now(), db = openDb()) {
  const row = fetched(id, db);
  const start = dayStart(now);
  const added = tx(db, () => {
    const words = waitingWords(id, MORE, db, fedGroup(row)); // with the check on, never the words it will ask about
    words.forEach((w) => makeCard(w, db));
    // one new card per word can be studied on the day it arrives, so the limit grows by that many
    db.prepare('UPDATE word_lists SET extra_day = ?, extra_cards = ? WHERE id = ?')
      .run(start, (row.extra_day === start ? row.extra_cards : 0) + words.length, id);
    return words.length;
  });
  return { added, list: listState(id, now, db) };
}

// ---------- check what I already know ----------
/**
 * The next words to check, and how many are left in this pass. The ordinary pass asks about the
 * words you have probably met. `rest`: the optional second pass, over the words taken to be new.
 */
export function checkWords(id, { limit = 20, rest = false } = {}, db = openDb()) {
  const row = fetched(id, db);
  classifyMissing(db);
  const group = rest ? 'unmet' : 'met';
  return {
    id, title: row.title, rest,
    words: waitingWords(id, Math.min(Math.max(1, limit), 100), db, group),
    left: waitingCount(id, db, group),
    restLeft: waitingCount(id, db, 'unmet'), // for offering the second pass when the first is done
  };
}

/**
 * Your verdict on one word of the check. Either way it becomes a card:
 *   knew    its cards skip learning and come up once, about three weeks from now
 *   did not it is an ordinary new card, arriving at the daily pace
 * Returns the note's id, so the page can undo the verdict by deleting the card.
 */
export function judgeWord(id, hanzi, knew, now = Date.now(), db = openDb(), { rest = false } = {}) {
  fetched(id, db);
  if (typeof hanzi !== 'string' || typeof knew !== 'boolean') throw httpError(400, 'A word and whether you knew it are needed.');
  const word = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?').get(id, cardKey(hanzi)) && cardFields(cardKey(hanzi), db);
  if (!word) throw httpError(404, 'That word is not on this list.');
  const noteId = tx(db, () => {
    const noteId = makeCard(word, db); // refuses (409) if the word is a card already
    if (knew) {
      const cardOf = new Map(db.prepare('SELECT id, direction FROM cards WHERE note_id = ?').all(noteId).map((c) => [c.direction, c.id]));
      DIRECTIONS.forEach((direction, i) => {
        if (cardOf.has(direction)) writeSchedule(db, cardOf.get(direction), knownCard(KNOWN_DAYS + KNOWN_GAP * i, now));
      });
    }
    return noteId;
  });
  return { noteId, left: waitingCount(id, db, rest ? 'unmet' : 'met') };
}

// ---------- what the page shows ----------
/** Every list of the catalogue; `fetched` holds the progress of the ones you have, and is null for the others. */
export function listLists(now = Date.now(), db = openDb()) {
  const have = new Set(db.prepare('SELECT id FROM word_lists').all().map((r) => r.id));
  const settings = getSettings(db);
  // What every list's box needs and no list owns is worked out once here, not once per list.
  const shared = have.size ? sharedState(db, settings) : null;
  return {
    lists: CATALOGUE.map(({ url, level, ...entry }) => ({ ...entry, fetched: have.has(entry.id) ? listState(entry.id, now, db, shared) : null })),
    pace: settings.oneNewLimit ? settings.newPerDay : settings.listNewPerDay,
    shared: settings.oneNewLimit,
    cardsPerWord: wordDirections(settings).length, // a word has this many cards to get through
  };
}

/**
 * What listState() needs that is the same for every list: the settings, how many words of each
 * list are waiting, and a place to keep each list's count of cards still to meet (every list's
 * finish date needs the count of every list that is going).
 */
function sharedState(db, settings = getSettings(db)) {
  classifyMissing(db);
  return { settings, waiting: waitingCounts(db), unmet: new Map() };
}

/** Progress of one fetched list. `shared` lets listLists() work out the common part once for all lists. */
function listState(id, now, db, shared = sharedState(db)) {
  const row = fetched(id, db), { settings } = shared;
  const directions = wordDirections(settings), dirs = directionsSql(directions);
  const waitingOf = (listId) => shared.waiting.get(listId) ?? NONE;
  const MINE = 'FROM list_words w JOIN notes n ON n.card_key = w.key WHERE w.list_id = ?';
  const one = (sql, ...args) => db.prepare(sql).get(...args).n;
  const total = one('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?', id);
  const cards = one(`SELECT COUNT(*) AS n ${MINE}`, id);
  // solid: every card of the word that you study has been answered and is expected to last three weeks
  const solid = one(`SELECT COUNT(*) AS n ${MINE} AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id
    AND c.direction IN (${dirs}) AND NOT (c.state = 2 AND c.reps > 0 AND c.stability >= ${SOLID_DAYS}))`, id);
  // started: the first time any card of the word was met as a new card (a word you said you knew is never "started")
  const started7 = one(`SELECT COUNT(*) AS n ${MINE}
    AND (SELECT MIN(r.ts) FROM reviews r JOIN cards c ON c.id = r.card_id WHERE c.note_id = n.id AND json_extract(r.prev, '$.state') = 0) >= ?`, id, now - 7 * DAY);
  const waiting = total - cards;

  // When it would be finished: every card still to be met, divided by the daily pace. Lists that
  // are taking new cards at the moment share that pace. Words waiting for your check are not
  // counted until you check them: nobody knows yet how many of them you know.
  const unmet = (l) => {
    if (!shared.unmet.has(l.id)) {
      shared.unmet.set(l.id, one(`SELECT COUNT(*) AS n FROM list_words w JOIN notes n ON n.card_key = w.key JOIN cards c ON c.note_id = n.id
        WHERE w.list_id = ? AND c.state = 0 AND c.direction IN (${dirs})`, l.id) + waitingOf(l.id)[fedGroup(l)] * directions.length);
    }
    return shared.unmet.get(l.id);
  };
  const pace = settings.oneNewLimit ? settings.newPerDay : settings.listNewPerDay;
  const going = db.prepare('SELECT id, placement FROM word_lists WHERE paused = 0').all().filter((l) => unmet(l) > 0).length;
  const cardsLeft = unmet(row);
  const finish = row.paused || !pace || !cardsLeft ? null : now + Math.ceil(cardsLeft / (pace / Math.max(1, going))) * DAY;

  return {
    tag: row.tag, tagId: tagIdOf(row.tag, db),
    placement: Boolean(row.placement), paused: Boolean(row.paused),
    total, cards, solid, waiting, started7, finish,
    toCheck: waitingOf(id).met,      // waiting words you have probably met: what the check asks about
    assumedNew: waitingOf(id).unmet, // waiting words taken to be new
    merged: row.notice ? JSON.parse(row.notice) : [], // cards whose meaning grew when this list was fetched, until you have seen them
  };
}
