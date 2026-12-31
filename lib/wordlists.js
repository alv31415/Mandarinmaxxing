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
//
// The source corrects its lists now and then. checkLists() asks it whether a list has changed, which
// downloads nothing while it has not, and puts a changed version aside. Nothing is taken in until
// you press "Update the list" (applyListUpdate()), after seeing what it would do to each card
// (listUpdate()). Every changed word is then written to the table list_changes, with the card's
// text before and after: the record of what the source changed and what that did here.
import { openDb, tx, getSettings, setSettings } from './db.js';
import { tidyLine, tidyWord } from '../public/shared/tidy.js';
import { createNote, DIRECTION_ORDER } from './notes.js';
import { addNoteTag, tagName, tagIdOf } from './tags.js';
import { hanChars, autoPinyin, autoEnglish, cardKey, wordReadings } from './dictionary.js';
import { plainPinyin, toneOf } from '../public/shared/pinyin.js';
import { allowances, readyNewNotes, dayStart, wordDirections, directionsSql, writeSchedule } from './scheduler.js';
import { knownCard, DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { parseCsv, readTable } from './csv.js';
import { download as downloadFrom, checkLink } from './link.js';
import { filePinyin } from './cardfile.js';
import { textOf } from '../public/shared/text-of.js';
import { createHash } from 'node:crypto';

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
/** Where a list comes in the syllabus (HSK 1 before HSK 3): the order in which meanings are merged. A list from a link comes after them. */
const levelOf = (id) => CATALOGUE.find((e) => e.id === id)?.level ?? 99;
/** A list from a link of your own has an id that starts with "link-" (linkId() below). */
const isLink = (id) => String(id).startsWith('link-');
/** Where a fetched list comes from, whichever kind it is: the catalogue's entry, or { id, url, link: true } for a list from a link. */
function sourceOf(id, db) {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (entry) return entry;
  const row = isLink(id) ? db.prepare('SELECT url FROM word_lists WHERE id = ?').get(id) : null;
  return row?.url ? { id, url: row.url, link: true } : null;
}

// ---------- fetching ----------
/**
 * Gets one list from the internet: { text, etag }. The etag is a fingerprint the server gives each
 * version of a file. Sent back on a later request ("If-None-Match"), it makes the server answer
 * "not modified" with no file at all while the file is still that version; then this gives
 * { unchanged: true }. That is how the app asks "has the list changed?" without downloading it.
 */
async function downloadList(entry, etag = '', modified = '') {
  if (entry.link) return downloadLink(entry.url, etag, modified);
  try {
    const res = await fetch(entry.url, { signal: AbortSignal.timeout(30000), headers: etag ? { 'if-none-match': etag } : {} });
    if (res.status === 304) return { unchanged: true };
    if (!res.ok) throw new Error(`status ${res.status}`);
    return { text: await readUpTo(res, MAX_DOWNLOAD), etag: res.headers.get('etag') ?? '' };
  } catch (e) {
    if (e.tooLarge) throw e; // already a message for the page
    throw httpError(502, 'The list could not be downloaded. Check your internet connection and try again.');
  }
}

/**
 * The largest word list the app will download, in bytes. A fuse and nothing more: the lists are a
 * few hundred kilobytes, so something a hundred times larger is not a word list, and reading it
 * whole would fill the computer's memory with it. If a real list ever outgrows this, raise it.
 */
export const MAX_DOWNLOAD = 10 * 1024 * 1024;

/**
 * The text of a download, read piece by piece and given up as soon as it passes `max` bytes.
 * `res.text()` would read whatever the other side sends, to the end, however much that is. The size
 * a server announces (content-length) is checked first, to refuse early, but it is not trusted: a
 * server may announce nothing, or less than it sends, so the bytes are counted as they arrive.
 */
export async function readUpTo(res, max) {
  const tooLarge = () => httpError(502, `The downloaded file is larger than a word list should be (over ${Math.round(max / 1024 / 1024)} MB), so it was not read.`, { tooLarge: true });
  if (Number(res.headers.get('content-length')) > max) { await res.body?.cancel(); throw tooLarge(); }
  const pieces = [];
  let size = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) { await reader.cancel(); throw tooLarge(); }
    pieces.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(pieces));
}
/** A download as { text, etag, modified }: the tests hand over a file as plain text, which has no fingerprint. */
const asFile = (got) => (typeof got === 'string' ? { text: got, etag: '', modified: '' } : { etag: '', modified: '', ...got });

/**
 * The same for a list from a link, through the careful download of lib/link.js: { text, etag, modified, from }.
 * `modified` is the date the server gives the file. A server that gives no fingerprint usually gives
 * that, and sending it back ("If-Modified-Since") gets the same "not modified" answer.
 */
async function downloadLink(url, etag = '', modified = '', mayGo = (site) => getSettings().linkHosts.includes(site)) {
  // mayGo: a redirect to another site is followed only to one you have said yes to (lib/link.js)
  const got = await downloadFrom(url, { etag, modified, max: MAX_DOWNLOAD, mayGo });
  return got.unchanged ? got : { text: textOf(got.bytes), etag: got.etag, modified: got.modified, from: got.from, sites: got.sites };
}

/**
 * Turns a downloaded list into the words we store, most common first. The file is somebody else's
 * data, so nothing in it is trusted: a row that is not shaped like a word is skipped.
 * A word the level lists twice (过: guò "to pass" and guo "has happened before") becomes one word with two senses.
 */
export function readList(text, db = openDb()) {
  let table;
  try { table = parseCsv(text); } catch { throw httpError(502, 'The downloaded file is not a word list.'); } // a quote that is never closed
  const [header, ...rows] = table;
  const col = (name) => (header ?? []).findIndex((h) => h.trim().toLowerCase() === name);
  const at = { word: col('word'), pinyin: col('pinyin'), meaning: col('meaning') };
  if (at.word < 0 || at.meaning < 0 || rows.length > MAX_WORDS) throw httpError(502, 'The downloaded file is not a word list.');
  const words = new Map();
  for (const row of rows) {
    const hanzi = tidyWord(row[at.word]), meaning = tidyLine(row[at.meaning]).slice(0, 300);
    if (!meaning || hanzi.length > 20 || !hanChars(hanzi).length) continue;
    const key = cardKey(hanzi);
    if (!words.has(key)) words.set(key, { key, hanzi, senses: [] });
    words.get(key).senses.push({ reading: tidyWord(row[at.pinyin]).slice(0, 60), meaning });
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
 * expects; the list writes "hǎowánr" in one piece, and marks tones as they change in speech, "búyào").
 * The list is asked which reading is meant, where the dictionary cannot know:
 *   a single character   只 is zhī on this list, not zhǐ
 *   a word read another way than the app would read it: 便宜 is "piányi" (cheap) on the list, and the
 *   app's first choice is "biàn yí" (convenient). Only other letters count as another reading; other
 *   tones on the same letters are the two ways of writing mentioned above. Then the dictionary's entry
 *   with the list's letters is used, and if it has none, the list's own reading cut into syllables.
 */
function cardPinyin(hanzi, reading) {
  const ours = autoPinyin(hanzi);
  const theirs = reading.toLowerCase().split('/')[0]; // "shéi/shuí": the first of two
  // (the letters of pinyin with their tone marks, among them the marked consonants of sounds with no vowel: 嗯 is "ǹg")
  if ([...hanzi].length === 1) return /^[a-zü\u00e0-\u01dcǹḿ]+$/.test(theirs) && theirs !== ours ? theirs : ours;
  const letters = plainPinyin(theirs);
  if (!letters) return ours;
  if (letters === plainPinyin(ours)) return sameLetters(hanzi, ours, theirs);
  const entry = wordReadings(hanzi).find((r) => plainPinyin(r) === letters && r.split(' ').length === hanChars(hanzi).length);
  if (entry) return entry;
  const cut = filePinyin(theirs, hanzi);
  return cut.fits ? cut.pinyin : ours;
}

/**
 * The app's reading and the list's have the same letters; where the tones differ, which is right?
 * Two differences are ways of writing, and the app's is kept: 一 and 不 change tone in speech and the
 * list writes the changed tone ("búyào"); and a syllable the app writes without a tone where the list
 * writes one (学生: "xué sheng", list "xuéshēng"). Everywhere else the list knows the word and is followed:
 * a syllable the list writes without a tone is said without one in this word (东西 "dōngxi" is a thing,
 * "dōng xī" is east and west; 妻子 "qīzi", 告诉 "gàosu"), and any other difference is another reading of
 * a character (结果 is "jiéguǒ", 好处 "hǎochù", 下载 "xiàzài", where the dictionary's first entry says otherwise).
 */
function sameLetters(hanzi, ours, theirs) {
  const cut = filePinyin(theirs, hanzi), chars = hanChars(hanzi);
  const mine = ours.split(' '), list = cut.pinyin.split(' ');
  if (!cut.fits || mine.length !== chars.length || list.length !== chars.length) return ours;
  return mine.map((syllable, i) => {
    if (syllable === list[i] || plainPinyin(syllable) !== plainPinyin(list[i])) return syllable;
    if ('一不'.includes(chars[i])) return syllable;  // the tone the character has by itself; the list writes how it changes in speech
    if (toneOf(list[i]) === 5) return list[i];        // the list says this syllable is said without a tone in this word: 东西 is "dōngxi", a thing
    if (toneOf(syllable) === 5) return syllable;      // the app writes it without a tone and the list with one: both are said, and the app's is kept
    return list[i];                                   // another reading of the character: 结果 is "jiéguǒ"
  }).join(' ');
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
function cardFields(key, db, swap = null) {
  let rows = db.prepare('SELECT list_id, hanzi, pinyin, senses FROM list_words WHERE key = ?').all(key)
    .map((r) => ({ ...r, senses: JSON.parse(r.senses) }));
  // `swap` asks "and if this list's entry were `word` instead (null: if the list no longer had it)?",
  // for showing what a changed list would do to a card before anything is written.
  if (swap) rows = [...rows.filter((r) => r.list_id !== swap.listId), ...(swap.word ? [{ list_id: swap.listId, ...swap.word }] : [])];
  if (!rows.length) return null;
  // The ready-made lists come first, in the order of the syllabus, and their meanings are merged.
  // A list from a link is somebody's file that nobody has checked, so it never adds to what another
  // list says: it is used only for a word no ready-made list has, and of two linked lists that have
  // the word, only the one you added first. That way adding a link never rewords a card you have.
  const addedAt = new Map(db.prepare('SELECT id, added_at FROM word_lists').all().map((l) => [l.id, l.added_at]));
  rows.sort((a, b) => levelOf(a.list_id) - levelOf(b.list_id) || (addedAt.get(a.list_id) ?? Infinity) - (addedAt.get(b.list_id) ?? Infinity));
  const ready = rows.filter((r) => !isLink(r.list_id));
  const linked = !ready.length; // what the card says comes from a list from a link, which nobody has checked
  rows = ready.length ? ready : [rows[0]];
  const senses = rows.flatMap((r) => r.senses);
  // guessed: every meaning is the dictionary's guess (a list from a link that gave none): the card says "check"
  return { hanzi: rows[0].hanzi, pinyin: rows[0].pinyin, english: mergeSenses(senses), guessed: senses.every((x) => x.guessed === true), linked };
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
  const file = asFile(await download(entry));
  const words = readList(file.text, db);
  // The download took a moment. If the same list was fetched meanwhile (a double click), it is there already.
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return listState(id, Date.now(), db);
  storeList({ id, title: entry.title, tag: entry.tag, placement, file, words }, db);
  return listState(id, Date.now(), db);
}

/** Stores a downloaded list, whichever kind it is, and brings the cards you already have in line with it (see fetchList). */
function storeList({ id, title, tag, placement, file, words, url = '' }, db) {
  tx(db, () => {
    // what the cards of these words say now, before this list adds to them
    const before = new Map(words.map((w) => [w.key, cardFields(w.key, db)]));
    db.prepare('INSERT INTO word_lists(id, title, tag, placement, added_at, etag, checked_at, url, modified) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, title, tagName(tag), placement ? 1 : 0, Date.now(), file.etag, Date.now(), url, file.modified);
    const ins = db.prepare('INSERT INTO list_words(list_id, position, key, hanzi, pinyin, senses) VALUES(?, ?, ?, ?, ?, ?)');
    words.forEach((w, i) => ins.run(id, i, w.key, w.hanzi, w.pinyin, JSON.stringify(w.senses)));

    const changed = [];
    const mine = db.prepare('SELECT n.id, n.hanzi, n.pinyin, n.english, n.source, n.card_key AS key FROM list_words w JOIN notes n ON n.card_key = w.key WHERE w.list_id = ?').all(id);
    for (const note of mine) {
      addNoteTag(note.id, tag, db);
      const was = before.get(note.key), now = cardFields(note.key, db);
      // Only a card a list made, still saying exactly what the lists gave it: your own wording is never overwritten.
      if (!was || note.source !== 'list' || note.english !== was.english || now.english === was.english) continue;
      // needs_check: the card said "check" if its meaning was a dictionary guess; it now says what the lists say, guess or not
      db.prepare('UPDATE notes SET english = ?, pinyin = ?, needs_check = ? WHERE id = ?').run(now.english, note.pinyin === was.pinyin ? now.pinyin : note.pinyin, now.guessed ? 1 : 0, note.id);
      // replaced: the card does not keep what it said (it came from a list from a link, and a ready-made list is the checked source)
      changed.push({ noteId: note.id, hanzi: note.hanzi, before: was.english, after: now.english, ...(was.linked && !now.linked ? { replaced: true } : {}) });
    }
    if (changed.length) db.prepare('UPDATE word_lists SET notice = ? WHERE id = ?').run(JSON.stringify(changed), id);
    classify(id, db);
  });
}

// ---------- a list from a link of your own ----------
// Any CSV file on the internet can be a word list: one you keep in a spreadsheet you published, a
// teacher's, a textbook's. It then behaves like a list of the catalogue in every way: a few words
// a day, the check, the tag, and the question "has it changed?" each time the app is opened.
// Two things differ. Where the file comes from is your choice, not the app's, so the download is
// careful about where it goes (lib/link.js) and the page asks once per site whether you want lists
// from there. And the file is read by the reader of the Add page's file import (lib/csv.js), which
// takes the column names and separators people really use, and fills in what is missing.

const MAX_NAME = 40;             // characters of a list's name; it is also its tag
const SAMPLE = 50, LISTED = 200; // how many rows the preview sends to the page: the first ones, and the ones left out
const MAX_ROWS = 50000;          // lines of a linked file. The whole HSK syllabus is 11,000 words; above MAX_WORDS (20,000) you are asked, above this it is not a list

/** The id of the list at this address: the same address always gives the same id, so a list cannot be added twice. */
const linkId = (url) => 'link-' + createHash('sha256').update(url).digest('hex').slice(0, 12);
/** The site of an address, as shown and as remembered: "docs.google.com". */
const hostOf = (url) => new URL(url).hostname.toLowerCase();

/**
 * Turns a file from a link into the words we store, in the file's own order, and says what was left out:
 * { words, counts: { rows, words, twice, bad, guessed }, notUsed: [{ row, hanzi, english, status, why }], columns, headerless }.
 * A word without a meaning gets the dictionary's, marked as a guess (its card will say "check").
 * Notes and tags in the file are not used: every card of a list carries the list's own tag.
 */
export function readLinkList(text) {
  const steps = readLinkSteps(text);
  for (;;) { const step = steps.next(); if (step.done) return step.value; }
}
/**
 * The same, letting the rest of the app breathe. Reading takes time per word (a dictionary lookup
 * for each one that lacks pinyin or a meaning), and JavaScript does one thing at a time: while a
 * long list is read in one go, no page is answered. So the reading stops every few hundred words
 * and lets whatever else is waiting go first. Used wherever a list is read while the app runs.
 */
async function readLinkListGently(text) {
  const steps = readLinkSteps(text);
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
    await new Promise((go) => setImmediate(go)); // to the back of the queue: requests that arrived meanwhile are answered now
  }
}
/** The reading itself, as a generator: a function that can pause (at each `yield`) and be carried on later. */
function* readLinkSteps(text) {
  // What the address answers with may be anything. Things that are plainly not a table of words are
  // refused by what they begin with, before a "list" is made of them: a web page (any markup), a data
  // file of another kind (JSON), a page written in Markdown.
  const start = text.replace(/^\uFEFF/, '').trimStart();
  if (start.startsWith('<')) {
    throw httpError(502, 'That address is a web page, not a file. Look for a link on that page called "Raw", "Download" or "Publish as CSV", and paste that one.');
  }
  const notCsv = () => httpError(502, 'The file at that address is not a table of words (a CSV file): it is a file of another kind. A list has one word per line, with commas between the columns.');
  if (/^[{[]/.test(start)) { let json = true; try { JSON.parse(start); } catch { json = false; } if (json) throw notCsv(); }
  if (/^(#{1,6} |\||```|---\s*\n)/.test(start)) throw notCsv();
  // Counted before anything is read row by row: reading takes time per row, and while it runs the app answers nothing else.
  let lines = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lines++;
  if (lines > MAX_ROWS) {
    throw httpError(502, `The file at that address has more than ${MAX_ROWS.toLocaleString('en')} lines. No word list is that long, so it was not read.`, { tooLong: true });
  }
  let table;
  try { table = readTable(text); } catch (e) {
    throw httpError(502, `The file at that address is not a word list the app can read: ${e.message}`); // 502: the fault is in what was downloaded
  }
  const words = [], notUsed = [], replaced = new Set(); // replaced: words whose pinyin in the file did not fit the characters
  let guessed = 0;
  for (const [i, row] of table.rows.entries()) {
    if (i % 300 === 299) yield; // a pause, for whoever is driving (see readLinkListGently)
    const shown = { row: row.row, hanzi: row.hanzi, english: row.english, status: row.status, why: row.why };
    if (row.status !== 'ok') { notUsed.push(shown); continue; }
    const guess = !row.english, meaning = row.english || autoEnglish(row.hanzi).english;
    if (!meaning) { notUsed.push({ ...shown, status: 'bad', why: 'no meaning, and the dictionary does not know it' }); continue; }
    const { pinyin, fits } = filePinyin(row.given, row.hanzi);
    if (guess) guessed++;
    if (fits === false) replaced.add(row.key); // the file's pinyin did not fit the characters: the dictionary's is used, and the preview says so
    // the reading is written in one piece, as the catalogue's lists write it, so that two lists agree on "the same reading"
    words.push({ key: row.key, hanzi: row.hanzi, pinyin, senses: [{ reading: pinyin.replace(/\s+/g, ''), meaning, ...(guess ? { guessed: true } : {}) }] }); // the meaning whole: lib/csv.js has already refused a row whose meaning is too long, with the reason
  }
  if (!words.length) throw httpError(502, 'The file at that address holds no words the app can use.');
  const count = (status) => notUsed.filter((r) => r.status === status).length;
  // A file with no column names whose lines are mostly sentences, or cannot be a card at all, is
  // writing (an article, a poem, an error message that happens to hold Chinese), not a list of words.
  // A file that names its columns is taken at its word: a list of phrases is a list too.
  const writing = words.filter((w) => hanChars(w.hanzi).length > 12 || /[，。！？；：]/.test(w.hanzi)).length + count('bad');
  if (table.headerless && writing * 2 > table.rows.length) {
    throw httpError(502, 'The file at that address does not look like a word list: most of its lines are sentences, or cannot be a word. A list has one word per line. (A text to learn by heart goes on the Texts page.)');
  }
  return { words, notUsed, replaced, columns: table.columns, headerless: table.headerless,
    counts: { rows: table.rows.length, words: words.length, twice: count('twice'), bad: count('bad'), guessed, pinyinReplaced: replaced.size } };
}

/** A name for the list, suggested from the address: ".../my-words.csv" -> "my words". */
function nameFrom(url) {
  let last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  try { last = decodeURIComponent(last); } catch { /* a stray "%" in the name ("100%.csv"): taken as it is written */ }
  last = tidyLine(last.replace(/\.(csv|tsv|txt)$/i, '').replace(/[-_]+/g, ' ')).slice(0, MAX_NAME);
  // a last part that every file of that site shares (a published Google Sheet ends in "/pub") names nothing: the site is said instead
  return last && !/^(pub|export|download|raw|main|master|index|file|view|edit|gviz|tq)$/i.test(last) ? last : hostOf(url);
}

/**
 * The question asked once per site: do you want word lists from there? Until you have said yes, the
 * site is not contacted at all: contacting it already tells it your internet address.
 *   yes   the sites you said yes to in this request
 * A yes is remembered (remember() below) once the site has answered with a list, so the question
 * does not come back for it. A site whose name was mistyped, or that gave nothing, is not remembered.
 */
function agreeTo(site, yes, db) {
  if (getSettings(db).linkHosts.includes(site) || yes.includes(site)) return;
  throw httpError(409, `You have not taken a list from ${site} before. Confirm that you want lists from that site.`, { askTrust: site });
}
/** `trust` as it arrives from the page, as a list of site names: true means the site of the address itself. */
const saidYes = (trust, site) => (trust === true ? [site] : Array.isArray(trust) ? trust.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : []);
function remember(sites, db) {
  const known = getSettings(db).linkHosts, fresh = [...new Set(sites)].filter((site) => site && !known.includes(site));
  if (fresh.length) setSettings({ linkHosts: [...known, ...fresh].slice(-200) }, db);
}
/** The sites a download went through: the one in the address, and any it was passed on to. */
const sitesOf = (url, file) => [hostOf(url), ...(file.sites ?? []), ...(file.from ? [hostOf(file.from)] : [])];

/** Forgets a site you said yes to: the next list from there is asked about again. The lists you have from it stay, and are still checked for changes. */
export function forgetSite(site, db = openDb()) {
  setSettings({ linkHosts: getSettings(db).linkHosts.filter((known) => known !== site) }, db);
  return { sites: getSettings(db).linkHosts };
}

/**
 * Why a list cannot be called this, as a sentence for the page, or null if it can. The name is also
 * the tag of the list's cards, so it must not be another list's, nor a tag your own cards carry:
 * the list's cards would join that tag, "Review" for the list would mix the two, and the tag could
 * no longer be deleted. (A tag that only list cards carry is one a removed list left behind: adding
 * that list again under its old name is fine.)
 */
function nameProblem(title, db) {
  const taken = (other) => other.toLowerCase() === title.toLowerCase();
  if (CATALOGUE.some((e) => taken(e.tag) || taken(e.title)) || db.prepare('SELECT title, tag FROM word_lists').all().some((l) => taken(l.tag) || taken(l.title))) {
    return `Another word list is called “${title}”. Choose another name, so the two keep separate tags.`;
  }
  const yours = db.prepare(`SELECT 1 FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN notes n ON n.id = nt.note_id
    WHERE t.name = ? AND n.source != 'list' LIMIT 1`).get(title);
  return yours ? `You already use the tag “${title}” on cards of your own. Choose another name, so the list’s cards keep a tag to themselves.` : null;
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
  const url = checkLink(typed).href, site = hostOf(url), yes = saidYes(trust, site);
  agreeTo(site, yes, db);
  const known = getSettings(db).linkHosts;
  const file = asFile(await download(url, '', '', (other) => known.includes(other) || yes.includes(other)));
  const list = await readLinkListGently(file.text);
  remember(sitesOf(url, file), db); // only now: the site exists, and answered with a list
  const haveCard = db.prepare('SELECT id FROM notes WHERE card_key = ?');
  const happens = (w) => ({ hanzi: w.hanzi, pinyin: w.pinyin, english: w.senses[0].meaning, guessed: w.senses[0].guessed === true,
    pinyinReplaced: list.replaced.has(w.key), have: Boolean(haveCard.get(w.key)) });
  // a name nothing else has: "docs.google.com", then "docs.google.com 2" for the second sheet from there
  const base = nameFrom(url);
  let name = base;
  for (let n = 2; nameProblem(tagName(name), db) && n < 100; n++) name = `${base.slice(0, MAX_NAME - 3)} ${n}`;
  return {
    url, site, from: file.from && hostOf(file.from) !== site ? hostOf(file.from) : null, // `from`: the site that answered in the end, if another
    name,
    already: db.prepare('SELECT id FROM word_lists WHERE id = ?').get(linkId(url))?.id ?? null,
    counts: { ...list.counts, have: list.words.filter((w) => haveCard.get(w.key)).length },
    columns: list.columns, headerless: list.headerless, askSure: list.words.length > MAX_WORDS,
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
  const url = checkLink(typed).href, id = linkId(url), site = hostOf(url), yes = saidYes(trust, site);
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) throw httpError(409, 'You already have the list at this address.');
  if (typeof name !== 'string') throw httpError(400, 'The name must be text.');
  const title = tagName(tidyLine(name).slice(0, MAX_NAME));
  if (!title) throw httpError(400, 'Give the list a name. Its cards will carry it as their tag.');
  const refuseName = () => { const problem = nameProblem(title, db); if (problem) throw httpError(409, problem); };
  refuseName();
  agreeTo(site, yes, db);
  const known = getSettings(db).linkHosts;
  const file = asFile(await download(url, '', '', (other) => known.includes(other) || yes.includes(other)));
  const { words } = await readLinkListGently(file.text);
  if (words.length > MAX_WORDS && sure !== true) throw httpError(409, `The list has ${words.length.toLocaleString('en')} words, more than any ordinary word list. Confirm to add that many.`, { askSure: words.length });
  // The download took a moment, and another tab may have been busy meanwhile: the same address added
  // (a double click), or another list given the same name. Both are looked at again, now that nothing more is waited for.
  if (db.prepare('SELECT 1 FROM word_lists WHERE id = ?').get(id)) return { id, title: db.prepare('SELECT title FROM word_lists WHERE id = ?').get(id).title, ...listState(id, Date.now(), db) };
  refuseName();
  storeList({ id, title, tag: title, placement: placement === true, file, words, url }, db);
  remember(sitesOf(url, file), db);
  return { id, title, ...listState(id, Date.now(), db) }; // the id and the name as stored: the page needs them to start the check, and to say what was added
}

/** Forgets a list. The cards it made stay, with their tag; only the waiting words go. */
export function removeList(id, db = openDb()) {
  db.prepare('DELETE FROM word_lists WHERE id = ?').run(id); // its list_words go with it (ON DELETE CASCADE)
  failedAt.delete(id);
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
function classify(id, db, { onlyMissing = false } = {}) {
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
const makeCard = (word, db) => createNote({ hanzi: word.hanzi, pinyin: word.pinyin, english: word.english, needsCheck: word.guessed === true, source: 'list' }, db);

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
  let need = Math.min(500, left.list - readyNewNotes(now, db, { listOnly: !left.shared, atMost: left.list }));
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
      // every card the word has (two, or three with listening cards switched on), in the order they are met
      const cards = db.prepare(`SELECT c.id FROM cards c WHERE c.note_id = ? ORDER BY ${DIRECTION_ORDER}`).all(noteId);
      cards.forEach((card, i) => writeSchedule(db, card.id, knownCard(KNOWN_DAYS + KNOWN_GAP * i, now)));
    }
    return noteId;
  });
  return { noteId, left: waitingCount(id, db, rest ? 'unmet' : 'met') };
}

// ---------- when the source changes a list ----------
// Pandarin may correct a meaning, add a word or drop one after you fetched a list. The app keeps
// its own copy of the list, so nothing changes by itself. Three steps, each of them visible:
//
//   checkLists()        asks the source, for every list you have, whether its file has changed.
//                       The server does this in the background when the app is opened (server.js).
//                       A changed file is downloaded and compared word by word with your copy; if
//                       they differ, the new version is put aside in word_lists.pending. Nothing
//                       else is touched: not your copy of the list, not a card.
//   listUpdate()        what taking that version in would do, word by word and card by card, for
//                       the page to show before you decide.
//   applyListUpdate()   takes it in (or ignoreListUpdate() sets it aside), and writes one row per
//                       changed word into list_changes: what the list said before and after, which
//                       card was affected, and what the card said before and after.
//
// What a change does to a card follows the rule fetching a second list already follows: a card a
// list made, still saying exactly what the lists gave it, is brought up to date; a card you made or
// reworded yourself is never overwritten, and a card is never deleted. Schedules are not touched.

const CHECK_EVERY = 10 * 60 * 1000; // the source is asked at most this often per list, however often the app is opened
const failedAt = new Map();         // list id -> when its source last could not be reached, so that it is not asked again at every click
const problems = new Map();         // list id -> why its source could not be read, for the page (kept only while the app runs)
let checking = false;               // one check at a time

/** A list's entry as one line of text, for showing and for the record: "zhī · measure word for animals". */
const entryText = (w) => `${w.pinyin} · ${mergeSenses(w.senses)}`;
const cardText = (n) => `${n.pinyin} · ${n.english}`;

/** How `words` (a list as readList() gives it) differs from your copy of the list: [{ kind, key, before, after }]. */
function diffList(id, words, db) {
  const mine = new Map(db.prepare('SELECT key, hanzi, pinyin, senses FROM list_words WHERE list_id = ?').all(id)
    .map((w) => [w.key, { hanzi: w.hanzi, pinyin: w.pinyin, senses: JSON.parse(w.senses) }]));
  const same = (a, b) => a.hanzi === b.hanzi && a.pinyin === b.pinyin && JSON.stringify(a.senses) === JSON.stringify(b.senses);
  const out = [];
  for (const w of words) {
    const before = mine.get(w.key), after = { hanzi: w.hanzi, pinyin: w.pinyin, senses: w.senses };
    if (!before) out.push({ kind: 'added', key: w.key, before: null, after });
    else if (!same(before, after)) out.push({ kind: 'changed', key: w.key, before, after });
    mine.delete(w.key);
  }
  for (const [key, before] of mine) out.push({ kind: 'removed', key, before, after: null });
  return out;
}

/**
 * Asks each fetched list's source whether it has changed, and puts a changed version aside.
 * Returns how many lists have a change waiting that was found just now. Never throws for a list
 * that cannot be reached: being offline is ordinary, and the next check tries again.
 *   force     ask now, even if the list was asked a moment ago (the page's "Check now" button)
 *   download  replaceable, so the tests can play the source
 */
export async function checkLists({ download = downloadList, now = Date.now(), force = false } = {}, db = openDb()) {
  if (checking) return 0;
  checking = true;
  let found = 0;
  try {
    for (const { id } of db.prepare('SELECT id FROM word_lists ORDER BY added_at, id').all()) {
      const row = db.prepare('SELECT etag, modified, checked_at, pending FROM word_lists WHERE id = ?').get(id);
      const entry = sourceOf(id, db);
      if (!row || !entry || (!force && now - row.checked_at < CHECK_EVERY)) continue;
      // A source that could not be reached a moment ago is left alone for the same while. Without this a dead
      // link would be tried at every page you open, and each try can take seconds.
      const failed = failedAt.get(id);
      if (!force && failed != null && now >= failed && now - failed < CHECK_EVERY) continue;
      const waiting = row.pending ? JSON.parse(row.pending) : null;
      // What the source said about the newest version seen (the one waiting, if there is one). Sent back,
      // it lets the source answer "unchanged" without sending the file.
      const version = waiting ? { etag: waiting.etag, modified: waiting.modified ?? '' } : { etag: row.etag, modified: row.modified };
      // A source that says nothing about its versions can only be asked by downloading the whole file
      // and comparing it. That is done once a day at most, and when you press "Check for changes now".
      if (entry.link && !version.etag && !version.modified && !force && now - row.checked_at < DAY) continue;
      let file;
      // the fingerprint sent is that of the newest version seen: the one waiting, if there is one
      try { file = asFile(await download(entry, version.etag, version.modified)); failedAt.delete(id); } catch (e) {
        failedAt.set(id, now);
        // The source answered with far more than a word list: that is not being offline, so it is said either way.
        if (e.tooLarge) problems.set(id, `${e.message} Changes to this list cannot be checked for.`);
        // The address itself is refused now (it has come to point inside your network, or sends the app on to such a place): said either way.
        else if (e.status === 400) problems.set(id, `${e.message} Changes to this list cannot be checked for.`);
        // It now passes the app on to a site you never agreed to: not followed, and said.
        else if (e.askTrust) problems.set(id, `The address of this list now passes the app on to ${e.askTrust}, a site you have not taken a list from, so the app did not follow. To take the list from there, add the address again.`);
        // A server answered, only not with the file (it is gone, or behind a sign-in now): that is not being offline, so it is said either way.
        else if (e.answered) problems.set(id, `${e.message} Changes to this list cannot be checked for.`);
        // Unreachable. The background check says nothing (being offline is ordinary); a check you asked for says so.
        else if (force) problems.set(id, 'The source of this list could not be reached when you last asked, so it was not checked. Check your internet connection and try again.');
        continue;
      }
      const asked = db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?');
      if (file.unchanged) { problems.delete(id); asked.run(now, id); continue; }
      let words;
      try { words = entry.link ? (await readLinkListGently(file.text)).words : readList(file.text, db); } catch (e) {
        // the address answers, but not with a word list: the source has moved or changed its format
        problems.set(id, entry.link ? `The address of this list no longer answers with a word list, so changes cannot be checked for. (${e.message})`
          : 'The source of this list no longer answers with a word list, so changes cannot be checked for. The app may need an update.');
        asked.run(now, id);
        console.error(`Word list ${id}: ${e.message}`);
        continue;
      }
      // A list that has grown past what any word list holds (you would be asked twice before adding one that
      // size) is not offered as a change: an address that once held a list may hold something else now.
      if (words.length > MAX_WORDS && db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(id).n <= MAX_WORDS) {
        problems.set(id, `The list at this address now has ${words.length.toLocaleString('en')} words, more than a word list should hold, so the change was not taken. To have it anyway, remove this list and add the address again.`);
        asked.run(now, id);
        continue;
      }
      problems.delete(id);
      const diff = diffList(id, words, db);
      if (!diff.length) {
        // The same words in another order: nothing about any word or card changes, so there is nothing to ask you.
        // Your copy takes the new order, which only decides which waiting word becomes a card next.
        const order = db.prepare('SELECT key FROM list_words WHERE list_id = ? ORDER BY position').all(id).map((w) => w.key);
        if (order.some((key, i) => key !== words[i].key)) {
          tx(db, () => {
            const place = db.prepare('UPDATE list_words SET position = ? WHERE list_id = ? AND key = ?');
            words.forEach((w, i) => place.run(i, id, w.key));
          });
        }
        // the same words as your copy (a new fingerprint for the same content, or a change taken back): nothing waits
        db.prepare("UPDATE word_lists SET etag = ?, modified = ?, checked_at = ?, pending = '' WHERE id = ?").run(file.etag, file.modified, now, id);
        continue;
      }
      const count = (kind) => diff.filter((d) => d.kind === kind).length;
      const pending = { etag: file.etag, modified: file.modified, foundAt: waiting?.foundAt ?? now, added: count('added'), removed: count('removed'), changed: count('changed'), words };
      db.prepare('UPDATE word_lists SET checked_at = ?, pending = ? WHERE id = ?').run(now, JSON.stringify(pending), id);
      // counted as found just now unless it is the version already waiting (a source with no fingerprint: the same words)
      if (!waiting || (file.etag ? waiting.etag !== file.etag : JSON.stringify(waiting.words) !== JSON.stringify(words))) found++;
    }
  } finally { checking = false; }
  return found;
}

/**
 * What a change of the list would do to your card for one word: { noteId, card, cardBefore, cardAfter }.
 *   none     you have no card for it
 *   updated  a card a list made, still as the lists gave it: it takes the new text (`english`, `pinyin`)
 *   edited   a card a list made that you reworded: yours is kept
 *   own      a card you made yourself: never changed by a list
 *   kept     the word is leaving your lists: the card stays as it is
 *   same     the card's text comes out the same
 * `was` and `now` are what the lists give the card before and after (cardFields).
 */
function cardEffect(note, was, now) {
  if (!note) return { noteId: null, card: 'none', cardBefore: '', cardAfter: '' };
  const unchanged = { noteId: note.id, cardBefore: cardText(note), cardAfter: cardText(note) };
  if (note.source !== 'list') return { ...unchanged, card: 'own' };
  if (!now) return { ...unchanged, card: 'kept' };
  if (!was) return { ...unchanged, card: 'same' }; // a list card from a list you removed: there is nothing to compare it with
  const english = note.english === was.english ? now.english : note.english;
  const pinyin = note.pinyin === was.pinyin ? now.pinyin : note.pinyin;
  if (english !== note.english || pinyin !== note.pinyin) {
    return { noteId: note.id, card: 'updated', cardBefore: cardText(note), cardAfter: cardText({ pinyin, english }), english, pinyin };
  }
  const reworded = (note.english !== was.english && now.english !== was.english) || (note.pinyin !== was.pinyin && now.pinyin !== was.pinyin);
  return { ...unchanged, card: reworded ? 'edited' : 'same' };
}

/**
 * What the lists would give a word's card once this change is taken in (cardFields), or null for "leave the card alone".
 * A word that leaves a list may still be on a list from a link. That list's wording has been checked by
 * nobody, and no list from a link rewords a card you have, so the card is then kept as it is.
 */
function afterChange(id, d, db) {
  const now = cardFields(d.key, db, { listId: id, word: d.after });
  return !d.after && now?.linked ? null : now;
}

/** Every changed word of the version put aside, with what it would do to your card. */
function changeItems(id, words, db) {
  const noteOf = db.prepare('SELECT id, pinyin, english, source FROM notes WHERE card_key = ?');
  return diffList(id, words, db).map((d) => ({
    kind: d.kind, key: d.key, hanzi: (d.after ?? d.before).hanzi,
    before: d.before ? entryText(d.before) : '', after: d.after ? entryText(d.after) : '',
    ...cardEffect(noteOf.get(d.key), cardFields(d.key, db), afterChange(id, d, db)),
  }));
}

/** The change waiting for a list, for the page: { foundAt, items } (see cardEffect for an item's `card`), or null. */
export function listUpdate(id, db = openDb()) {
  const row = fetched(id, db);
  if (!row.pending) return null;
  const pending = JSON.parse(row.pending);
  return { foundAt: pending.foundAt, items: changeItems(id, pending.words, db).map(({ english, pinyin, ...item }) => item) };
}

const recordChange = (db) => {
  const ins = db.prepare(`INSERT INTO list_changes(list_id, ts, applied, kind, key, hanzi, before, after, note_id, card, card_before, card_after)
                          VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  return (id, now, applied, i, card = i.card, cardAfter = i.cardAfter) =>
    ins.run(id, now, applied ? 1 : 0, i.kind, i.key, i.hanzi, i.before, i.after, i.noteId, card, i.cardBefore, cardAfter);
};
/**
 * A repair done once to the lists you fetched before the app read words such as 便宜 correctly
 * (cardPinyin above): your copy of a ready-made list holds the pinyin the app worked out then
 * ("biàn yí"), beside the reading the list itself gave ("piányi"). The pinyin is worked out again
 * from that reading, with nothing downloaded. A card a list made takes the new pinyin if it still
 * carries the old one; pinyin you edited is left alone. Every word repaired is written to the
 * list's record of changes, so you can see what was done. Returns how many words were repaired.
 * It leaves a mark in the settings table (a key the settings themselves do not use) and does nothing the second time.
 */
export function repairReadings(now = Date.now(), db = openDb()) {
  // The number goes up whenever cardPinyin learns something more, so that lists stored before that are gone over again.
  const MARK = 'repaired:list-readings:2';
  if (db.prepare('SELECT 1 FROM settings WHERE key = ?').get(MARK)) return 0;
  return tx(db, () => {
    const record = recordChange(db);
    const noteOf = db.prepare('SELECT id, pinyin, english, source FROM notes WHERE card_key = ?');
    let repaired = 0;
    for (const w of db.prepare("SELECT list_id, key, hanzi, pinyin, senses FROM list_words WHERE list_id NOT LIKE 'link-%' ORDER BY list_id, position").all()) {
      const senses = JSON.parse(w.senses), pinyin = cardPinyin(w.hanzi, senses[0]?.reading ?? '');
      if (pinyin === w.pinyin) continue;
      const note = noteOf.get(w.key), was = cardFields(w.key, db);
      db.prepare('UPDATE list_words SET pinyin = ? WHERE list_id = ? AND key = ?').run(pinyin, w.list_id, w.key);
      const now_ = cardFields(w.key, db);
      // the card follows only if a list made it, it still carries the pinyin the lists gave it, and the lists now give another
      const follows = note && note.source === 'list' && note.pinyin === was.pinyin && now_.pinyin !== note.pinyin;
      if (follows) db.prepare('UPDATE notes SET pinyin = ? WHERE id = ?').run(now_.pinyin, note.id);
      record(w.list_id, now, true, {
        kind: 'changed', key: w.key, hanzi: w.hanzi, before: entryText({ pinyin: w.pinyin, senses }), after: entryText({ pinyin, senses }),
        noteId: note?.id ?? null, card: !note ? 'none' : follows ? 'updated' : note.source !== 'list' ? 'own' : note.pinyin === now_.pinyin ? 'same' : 'edited',
        cardBefore: note ? cardText(note) : '', cardAfter: note ? cardText({ pinyin: follows ? now_.pinyin : note.pinyin, english: note.english }) : '',
      });
      repaired++;
    }
    db.prepare('INSERT INTO settings(key, value) VALUES(?, ?)').run(MARK, JSON.stringify(now));
    return repaired;
  });
}

function waitingUpdate(id, db) {
  const row = fetched(id, db);
  if (!row.pending) throw httpError(409, 'No change is waiting for this list.');
  return { row, pending: JSON.parse(row.pending) };
}

/**
 * Takes the waiting version in: your copy of the list becomes the new one, the cards that follow
 * the lists are brought up to date, and every changed word is written to the record. All of it or
 * none of it (one transaction). Returns { applied, list }.
 */
export function applyListUpdate(id, now = Date.now(), db = openDb()) {
  const { row, pending } = waitingUpdate(id, db);
  const items = tx(db, () => {
    const items = changeItems(id, pending.words, db); // worked out before anything is written
    // whether you have probably met each word is kept: the check's questions must not shift under you
    const met = new Map(db.prepare('SELECT key, met FROM list_words WHERE list_id = ?').all(id).map((w) => [w.key, w.met]));
    db.prepare('DELETE FROM list_words WHERE list_id = ?').run(id);
    const ins = db.prepare('INSERT INTO list_words(list_id, position, key, hanzi, pinyin, senses, met) VALUES(?, ?, ?, ?, ?, ?, ?)');
    pending.words.forEach((w, i) => ins.run(id, i, w.key, w.hanzi, w.pinyin, JSON.stringify(w.senses), met.get(w.key) ?? null));
    classify(id, db, { onlyMissing: true }); // only the words that are new to the list
    const record = recordChange(db);
    for (const item of items) {
      // the "check" flag follows the meaning: set while it is a dictionary guess, cleared once the list gives a real one
      if (item.card === 'updated') db.prepare('UPDATE notes SET english = ?, pinyin = ?, needs_check = ? WHERE id = ?').run(item.english, item.pinyin, cardFields(item.key, db)?.guessed ? 1 : 0, item.noteId);
      if (item.kind === 'added' && item.noteId) addNoteTag(item.noteId, row.tag, db); // a card you had for a word the list gained joins the list
      record(id, now, true, item);
    }
    db.prepare("UPDATE word_lists SET etag = ?, modified = ?, checked_at = ?, pending = '' WHERE id = ?").run(pending.etag, pending.modified ?? '', now, id);
    return items;
  });
  return { applied: items.length, list: listState(id, now, db) };
}

/**
 * Sets the waiting version aside: your copy and your cards stay as they are. It is still written
 * to the record, as not taken in. If the source changes again later, the comparison is with your
 * copy, so what you set aside is offered again together with the new change.
 */
export function ignoreListUpdate(id, now = Date.now(), db = openDb()) {
  const { pending } = waitingUpdate(id, db);
  tx(db, () => {
    const record = recordChange(db);
    for (const item of changeItems(id, pending.words, db)) record(id, now, false, item, item.noteId ? 'kept' : 'none', item.cardBefore);
    db.prepare("UPDATE word_lists SET etag = ?, modified = ?, checked_at = ?, pending = '' WHERE id = ?").run(pending.etag, pending.modified ?? '', now, id);
  });
  return { list: listState(id, now, db) };
}

/** The record of a list's changes, newest first. `noteId` is only given while that card still exists. */
export const listChanges = (id, db = openDb()) => db.prepare(`
  SELECT c.id, c.ts, c.applied, c.kind, c.hanzi, c.before, c.after, c.card, c.card_before AS cardBefore, c.card_after AS cardAfter,
         (SELECT n.id FROM notes n WHERE n.id = c.note_id) AS noteId,
         -- a word that was no card when the change was recorded may have become one since: the record links to it
         CASE WHEN c.note_id IS NULL THEN (SELECT n.id FROM notes n WHERE n.card_key = c.key) END AS cardSince
  FROM list_changes c WHERE c.list_id = ? ORDER BY c.id DESC LIMIT 1000`).all(id).map((c) => ({ ...c, applied: Boolean(c.applied) }));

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
      ...db.prepare("SELECT id, title, tag, url FROM word_lists WHERE url != '' ORDER BY added_at, id").all()
        .map((l) => ({ id: l.id, title: l.title, tag: l.tag, link: true, source: hostOf(l.url), sourceUrl: l.url, fetched: listState(l.id, now, db, shared) })),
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
    // a changed version of the list found at its source and waiting for you (listUpdate() has the words), or null
    update: pendingSummary(row.pending),
    checkedAt: row.checked_at,                         // when the source was last asked for changes (0: never)
    checkProblem: problems.get(id) ?? null,            // why that could not be done, if the source answered with something else
    changesRecorded: one('SELECT COUNT(*) AS n FROM list_changes WHERE list_id = ?', id),
  };
}
