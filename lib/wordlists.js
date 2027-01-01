// The word lists you have: ready-made ones (HSK 1, HSK 2, …) fetched from the Discover page, and
// lists from a link of your own. Adding and removing them, and turning their words into cards.
//
// The word lists are four files, each building on the ones before it (an import only points back along this row):
//   list-sources.js   the catalogue, downloading a list, reading its file, the sites you allowed
//   list-wording.js   what a card says when a list makes it or changes it
//   wordlists.js      this file
//   list-updates.js   when the source changes a list: finding the change, showing it, taking it in
//
// The app does not come with the words. CATALOGUE (list-sources.js) only describes each list and says
// where it lives on the internet; pressing "Fetch" downloads that one list and stores its words in two
// tables (both defined in db.js):
//   word_lists   one row per list you fetched: its tag and its switches
//   list_words   one row per word of the list, most common first, with the list's own meaning for it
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
// A word on two lists with two meanings gets a card with both (list-wording.js), and a list its
// source has corrected is taken in only when you say so (list-updates.js).
import { openDb, tx, getSettings } from './db.js';
import { gone } from '../public/shared/messages.js';
import { tidyLine } from '../public/shared/tidy.js';
import { createNote, DIRECTION_ORDER } from './notes.js';
import { addNoteTag, cleanTag, tagIdOf } from './tags.js';
import { cardKey } from './dictionary.js';
import { allowances, readyNewNotes, dayStart, wordDirections, directionsSql, writeSchedule } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { readyFields, newCardFields, rewordCards } from './list-wording.js';
import {
  CATALOGUE, MAX_WORDS, MAX_NAME, entryOf, isLink, downloadList, downloadLink, asFile, readList, readLinkListGently,
  linkId, hostOf, nameFrom, fileAddress, siteAllowed, agreeTo, saidYes, remember, sitesOf, agreedSite,
  failedAt, problems, redirects,
} from './list-sources.js';

const KNOWN_DAYS = 21;   // a word you say you know is first asked after this many days …
const KNOWN_GAP = 3;     // … and each further card of the same word this many days later, so they do not answer each other
const SOLID_DAYS = 21;   // a word counts as "solid" once every card of it you study is expected to last this long
const MORE = 10;         // how many words "More now" adds
const SAMPLE = 50, LISTED = 200; // how many rows the preview sends to the page: the first ones, and the ones left out

/**
 * Downloads a ready-made list and stores it. Cards you already have that are on the list get its tag at once,
 * and some of them take its meaning (rewordCards). Which cards changed is kept in word_lists.notice for the page to show.
 * `download` is replaceable so the tests can hand over a file without touching the internet.
 */
export async function fetchList(id, { placement = false, download = downloadList } = {}, db = openDb()) {
  const entry = entryOf(id);
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return listState(id, Date.now(), db);
  const file = asFile(await download(entry));
  const words = readList(file.text, db);
  // The download took a moment. If the same list was fetched meanwhile (a double click), it is there already.
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return listState(id, Date.now(), db);
  // The list's tag must be its own. A ready-made list cannot be given another name, so the tag in its way has to be renamed.
  const rename = 'Rename that tag on the Cards page, then add this list.';
  const inTheWay = sharedTag(entry.tag, db, rename) ?? tagProblem(entry.tag, words, db, rename);
  if (inTheWay) throw httpError(409, inTheWay);
  tx(db, () => { // all of it or none of it
    // what the ready-made lists give the cards of these words now, before this list adds to them
    const before = new Map(words.map((w) => [w.key, readyFields(w.key, db)]));
    storeList({ id, title: entry.title, tag: entry.tag, placement, file, words }, db);
    rewordCards(id, before, db);
  });
  return listState(id, Date.now(), db);
}

/** Stores a downloaded list, whichever kind it is, and gives its tag to the cards you already have for its words. */
function storeList({ id, title, tag, placement, file, words, url = '' }, db) {
  tx(db, () => {
    db.prepare('INSERT INTO word_lists(id, title, tag, placement, added_at, etag, checked_at, url, modified) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, title, cleanTag(tag), placement ? 1 : 0, Date.now(), file.etag, Date.now(), url, file.modified);
    const ins = db.prepare('INSERT INTO list_words(list_id, position, key, hanzi, pinyin, senses) VALUES(?, ?, ?, ?, ?, ?)');
    words.forEach((w, i) => ins.run(id, i, w.key, w.hanzi, w.pinyin, JSON.stringify(w.senses)));
    for (const n of db.prepare('SELECT DISTINCT n.id FROM list_words w JOIN notes n ON n.card_key = w.key WHERE w.list_id = ?').all(id)) addNoteTag(n.id, tag, db);
    classify(id, db);
  });
}

/**
 * Why a list cannot be called this, as a sentence for the page, or null if it can. The name is also
 * the tag of the list's cards, so it must not be another list's.
 */
function nameProblem(title, db) {
  const taken = (other) => other.toLowerCase() === title.toLowerCase();
  return CATALOGUE.some((e) => taken(e.tag) || taken(e.title)) || db.prepare('SELECT title, tag FROM word_lists').all().some((l) => taken(l.tag) || taken(l.title))
    ? `You already have a word list called “${title}”. Choose another name.` : null;
}
/** The same when another list of yours puts this tag on its cards (its tag can be renamed, so it need not be the list's name). */
function sharedTag(tag, db, whatToDo) {
  const other = db.prepare('SELECT title FROM word_lists WHERE tag = ? COLLATE NOCASE').get(tag);
  return other ? `The word list ${other.title} already uses the tag “${tag}”. ${whatToDo}` : null;
}
/**
 * The same for a tag of yours: the list's cards would join that tag, "Review" for the list would mix the
 * two, and the tag could no longer be deleted. Cards whose word is on the list do not count, whoever made
 * them: they are what a list you removed leaves behind (a card you already had was given the list's tag
 * and keeps it), and adding the list again under its old name is fine.
 */
function tagProblem(title, words, db, whatToDo = 'Choose another name.') {
  const keys = new Set(words.map((w) => w.key));
  const tagged = db.prepare(`SELECT n.card_key AS key FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN notes n ON n.id = nt.note_id
    WHERE t.name = ? AND n.source != 'list'`).all(title);
  return tagged.some((n) => !keys.has(n.key)) ? `You already use the tag “${title}” for other cards. ${whatToDo}` : null;
}

/**
 * What adding the list at this address would do, for the page to show before anything is stored.
 *   trust      the sites you have said you want lists from, in this request (see agreeTo): a list of names, or true for the address's own site
 *   have       words of the list you already have a card for: they get the list's tag, and are left as they are
 *   askSure    more words than MAX_WORDS: the page asks once more
 *   already    the id of the list, if you have this very address as a list already
 *   flagged    the words that get something from the dictionary (a meaning, or pinyin), all of them and not only the first rows
 */
export async function previewLink(typed, { trust = false, download = downloadLink } = {}, db = openDb()) {
  const url = fileAddress(typed), site = hostOf(url), yes = saidYes(trust, site);
  agreeTo(site, yes, db);
  const file = asFile(await download(url, '', '', (other) => siteAllowed(other, db, yes)));
  const list = await readLinkListGently(file.text);
  remember(sitesOf(url, file), db); // only now: the site exists, and answered with a list
  const haveCard = db.prepare('SELECT id FROM notes WHERE card_key = ?');
  const happens = (w) => ({ hanzi: w.hanzi, pinyin: w.pinyin, english: w.senses[0].meaning, guessed: w.senses[0].guessed === true,
    pinyinReplaced: list.replaced.has(w.key), have: Boolean(haveCard.get(w.key)) });
  // a name nothing else has: "docs.google.com", then "docs.google.com 2" for the second sheet from there
  const base = nameFrom(url);
  let name = base;
  for (let n = 2; (nameProblem(cleanTag(name), db) || tagProblem(cleanTag(name), list.words, db)) && n < 100; n++) name = `${base.slice(0, MAX_NAME - 3)} ${n}`;
  return {
    url, site, from: file.from && hostOf(file.from) !== site ? hostOf(file.from) : null, // `from`: the site that answered in the end, if another
    name,
    already: db.prepare('SELECT id FROM word_lists WHERE id = ?').get(linkId(url))?.id ?? null,
    counts: { ...list.counts, have: list.words.filter((w) => haveCard.get(w.key)).length },
    columns: list.columns, headerless: list.headerless, extra: list.extra, askSure: list.words.length > MAX_WORDS,
    sample: list.words.slice(0, SAMPLE).map(happens), notUsed: list.notUsed.slice(0, LISTED),
    flagged: list.words.filter((w) => w.senses[0].guessed === true || list.replaced.has(w.key)).slice(0, LISTED).map(happens),
  };
}

/**
 * Adds the list at this address. The file is downloaded and read again, the same way as for the
 * preview: what is stored is what the source says now.
 *   name       what the list is called here; also the tag its cards carry
 *   trust      the sites you have said you want lists from (see previewLink)
 *   sure       you have said yes to a list of more than MAX_WORDS words
 */
export async function addLink(typed, { name = '', placement = false, trust = false, sure = false, download = downloadLink } = {}, db = openDb()) {
  const url = fileAddress(typed), id = linkId(url), site = hostOf(url), yes = saidYes(trust, site);
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) throw httpError(409, 'You already have this list.');
  if (typeof name !== 'string') throw httpError(400, 'The name must be text.');
  const title = cleanTag(tidyLine(name).slice(0, MAX_NAME));
  if (!title) throw httpError(400, 'Give the list a name.');
  // (`words`: once the list has been read, a tag of your own is looked at too; that needs to know which words are on the list)
  const refuseName = (words = null) => { const problem = nameProblem(title, db) ?? (words && tagProblem(title, words, db)); if (problem) throw httpError(409, problem); };
  refuseName();
  agreeTo(site, yes, db);
  const file = asFile(await download(url, '', '', (other) => siteAllowed(other, db, yes)));
  const { words } = await readLinkListGently(file.text);
  refuseName(words);
  if (words.length > MAX_WORDS && sure !== true) throw httpError(409, `This list has ${words.length.toLocaleString('en')} words. Confirm to add that many.`, { askSure: words.length });
  // The download took a moment, and another tab may have been busy meanwhile: the same address added
  // (a double click), or another list given the same name. Both are looked at again, now that nothing more is waited for.
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return { id, title: db.prepare('SELECT title FROM word_lists WHERE id = ?').get(id).title, ...listState(id, Date.now(), db) };
  refuseName(words);
  storeList({ id, title, tag: title, placement: placement === true, file, words, url }, db);
  remember(sitesOf(url, file), db);
  return { id, title, ...listState(id, Date.now(), db) }; // the id and the name as stored: the page needs them to start the check, and to say what was added
}

/** Forgets a list. The cards it made stay, with their tag; only the waiting words go. */
export function removeList(id, db = openDb()) {
  db.prepare('DELETE FROM word_lists WHERE id = ?').run(id); // its list_words go with it (ON DELETE CASCADE)
  failedAt.delete(id);
  redirects.delete(id);
  problems.delete(id); // what was wrong with its source is forgotten with it: the same address added again starts clean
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

export function fetched(id, db) {
  const row = db.prepare('SELECT * FROM word_lists WHERE id = ?').get(id);
  if (!row) throw httpError(404, gone('word list'));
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
export function classify(id, db, { onlyMissing = false } = {}) {
  const known = db.prepare(`SELECT n.card_key AS key FROM notes n
    WHERE n.source != 'list' OR EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0)`).all().map((r) => r.key);
  const text = known.join('\n'), chars = new Set(text);
  const set = db.prepare('UPDATE list_words SET met = ? WHERE list_id = ? AND key = ?');
  tx(db, () => {
    // onlyMissing: words that came with an update of the list; the others keep the answer they have
    for (const { key } of db.prepare(`SELECT key FROM list_words WHERE list_id = ?${onlyMissing ? ' AND met IS NULL' : ''}`).all(id)) {
      set.run(text.includes(key) ? 2 : [...key].every((c) => chars.has(c)) ? 1 : 0, id, key);
    }
  });
}
/** Lists stored before `met` existed (or never looked at since) are worked out now. */
function classifyMissing(db) {
  for (const { list_id } of db.prepare('SELECT DISTINCT list_id FROM list_words WHERE met IS NULL').all()) classify(list_id, db, { onlyMissing: true });
}

// Which waiting words: all of them, the ones the check asks about, or the ones it leaves alone.
const GROUP = { all: '', met: ' AND w.met > 0', unmet: ' AND w.met = 0' };
/** The words a list hands out by itself: all of them, or with the check on only those it does not ask about. */
const fedGroup = (row) => (row.placement ? 'unmet' : 'all');

/**
 * The next words of a list that are not cards yet, as a card would show them. A ready-made list:
 * most likely met first, then most common. A list from a link: in its author's order, which is a
 * teacher's or a textbook's order and means something.
 */
function waitingWords(id, limit, db, group = 'all') {
  return db.prepare(`SELECT w.key FROM list_words w WHERE w.list_id = ? AND ${WAITING}${GROUP[group]} ORDER BY ${isLink(id) ? '' : 'w.met DESC, '}w.position LIMIT ?`).all(id, limit)
    .map((w) => newCardFields(id, w.key, db));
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
const makeCard = (word, db) => createNote({ hanzi: word.hanzi, pinyin: word.pinyin, english: word.english, needsCheck: word.guessed === true, source: 'list' }, db);

/**
 * Tops up the new cards from word lists: turns just enough waiting words into cards for today's
 * limit to be usable, and no more, so a list of 1,000 words never lands in your deck at once.
 * Called before the review queue is read. A paused list is left alone, and so are the words a list's check will ask about.
 * Returns how many words became cards.
 */
export function feedLists(now = Date.now(), db = openDb()) {
  if (!db.prepare('SELECT 1 FROM word_lists WHERE paused = 0').get()) return 0;
  const left = allowances(now, db);
  // With one shared limit, your own new cards fill it first; list words only take what is left.
  let need = Math.min(500, left.list - readyNewNotes(now, db, { listOnly: !left.shared, atMost: left.list }));
  // Asked first, because this runs every time the review queue is read: most of those times today's new
  // cards are there already, and then the lists need not be looked through at all.
  if (need <= 0) return 0;
  const start = dayStart(now);
  classifyMissing(db);
  const lists = db.prepare(`SELECT l.id, l.placement FROM word_lists l WHERE l.paused = 0
    AND EXISTS (SELECT 1 FROM list_words w WHERE w.list_id = l.id AND ${WAITING} AND (l.placement = 0 OR w.met = 0)) ORDER BY l.added_at, l.id`).all()
    // with several lists going, each new word comes from the one that gave the fewest today
    .map((l) => ({ ...l, today: db.prepare(`SELECT COUNT(*) AS n FROM list_words w JOIN notes n ON n.card_key = w.key
      WHERE w.list_id = ? AND n.source = 'list' AND n.created_at >= ?`).get(l.id, start).n }));
  if (!lists.length) return 0;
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
  const word = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?').get(id, cardKey(hanzi)) && newCardFields(id, cardKey(hanzi), db);
  if (!word) throw httpError(404, 'That word is not on this list.');
  const noteId = tx(db, () => {
    const noteId = makeCard(word, db); // refuses (409) if the word is a card already
    if (knew) {
      // every card the word has (two, or three with listening cards switched on), in the order they are met
      const cards = db.prepare(`SELECT c.id FROM cards c WHERE c.note_id = ? ORDER BY ${DIRECTION_ORDER}`).all(noteId);
      cards.forEach((card, i) => writeSchedule(db, card.id, knownCard(KNOWN_DAYS + KNOWN_GAP * i, now)));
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
    lists: [
      ...CATALOGUE.map(({ url, level, ...entry }) => ({ ...entry, fetched: have.has(entry.id) ? listState(entry.id, now, db, shared) : null })),
      // the lists from links of your own, oldest first: always fetched, and described by where they come from
      // siteAgreed: false for a list whose site you have not said yes to (it came with a backup, or you chose "Forget"): it is not checked for changes.
      // askSite: the site the page offers "Allow" for: that one, or one the list's address now sends the app on to.
      ...db.prepare("SELECT id, title, tag, url FROM word_lists WHERE id LIKE 'link-%' AND url != '' ORDER BY added_at, id").all()
        .map((l) => ({ id: l.id, title: l.title, tag: l.tag, link: true, source: hostOf(l.url), sourceUrl: l.url, siteAgreed: agreedSite(l.url, db), askSite: !agreedSite(l.url, db) ? hostOf(l.url) : redirects.get(l.id) ?? null, fetched: listState(l.id, now, db, shared) })),
    ],
    sites: settings.linkHosts, // the sites you have said you want lists from, for the page to show and to let you take one back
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

/** The counts of a waiting change, without its words: { foundAt, added, removed, changed }. */
function pendingSummary(pending) {
  if (!pending) return null;
  const { foundAt, added, removed, changed } = JSON.parse(pending);
  return { foundAt, added, removed, changed };
}

/** Progress of one fetched list. `shared` lets listLists() work out the common part once for all lists. */
export function listState(id, now, db, shared = sharedState(db)) {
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
    // a changed version of the list found at its source and waiting for you (listUpdate() has the words), or null
    update: pendingSummary(row.pending),
    checkedAt: row.checked_at,                         // when the source was last asked for changes (0: never)
    checkProblem: problems.get(id) ?? null,            // why that could not be done, if the source answered with something else
    changesRecorded: one('SELECT COUNT(*) AS n FROM list_changes WHERE list_id = ?', id),
  };
}