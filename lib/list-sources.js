// Where word lists come from, and how a downloaded file becomes words.
//
// This file knows about the internet and about files; it knows nothing about cards. In it:
//   the catalogue     CATALOGUE describes each ready-made list (HSK 1, HSK 2, …) and says where it lives
//   downloading       downloadList() for a ready-made list, downloadLink() for a list from a link of your
//                     own (through the careful download of lib/link.js), with a limit on the size
//   reading           readList() for the catalogue's files, readLinkList() for anybody's CSV file
//   links             the id of a linked list, the address a Google Sheet is downloaded from, a name
//                     suggested from the address
//   allowed sites     the question asked once per site, and what is remembered about the answer
//   problems          what went wrong the last time a list's source was asked, kept only while the app runs
//
// The other three files of the word lists build on this one, each on the ones before it:
//   list-wording.js   what a card says when a list makes it or changes it
//   wordlists.js      the lists you have: adding and removing them, turning their words into cards
//   list-updates.js   when the source changes a list: finding the change, showing it, taking it in
// An import only ever points back along that row (list-updates.js may import from all three, this
// file from none of them), so no two of the files depend on each other.
//
// The words and their meanings of the ready-made lists are Pandarin's (https://pandarin.me, CC BY 4.0):
// short meanings written for learners, following the official HSK syllabus. A dictionary entry is no
// substitute: it lists every sense a word ever had, in no order of usefulness (see docs/HOW_IT_WORKS.md).
import { openDb, getSettings, setSettings } from './db.js';
import { LIST_MOVED, LIST_UNREADABLE, gone, offline } from '../public/shared/messages.js';
import { tidyLine, tidyWord } from '../public/shared/tidy.js';
import { hanChars, autoPinyin, autoEnglish, cardKey, wordReadings } from './dictionary.js';
import { plainPinyin, toneOf } from '../public/shared/pinyin.js';
import { httpError } from './errors.js';
import { parseCsv, readTable } from './csv.js';
import { download as downloadFrom, checkLink } from './link.js';
import { filePinyin } from './file-pinyin.js';
import { textOf } from '../public/shared/text-of.js';
import { createHash } from 'node:crypto';

export const MAX_WORDS = 20000; // more than any real list: a download claiming more is not a word list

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
export const entryOf = (id) => {
  const entry = CATALOGUE.find((e) => e.id === id);
  if (!entry) throw httpError(404, gone('word list'));
  return entry;
};
/** Where a list comes in the syllabus (HSK 1 before HSK 3): the order in which meanings are merged. A list from a link comes after them. */
export const levelOf = (id) => CATALOGUE.find((e) => e.id === id)?.level ?? 99;
/** A list from a link of your own has an id that starts with "link-" (linkId() below). */
export const isLink = (id) => String(id).startsWith('link-');
/** Where a fetched list comes from, whichever kind it is: the catalogue's entry, or { id, url, link: true } for a list from a link. */
export function sourceOf(id, db) {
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
 *
 * What goes wrong is said as it is. A source that did answer, only not with the list, is not "no internet":
 * those errors carry `answered: true`, as the ones of a list from a link do (lib/link.js), so that the
 * check for changes reports them and does not take them for being offline.
 */
export async function downloadList(entry, etag = '', modified = '') {
  if (entry.link) return downloadLink(entry.url, etag, modified);
  const answered = (message) => httpError(502, message, { answered: true });
  try {
    const res = await fetch(entry.url, { signal: AbortSignal.timeout(30000), headers: etag ? { 'if-none-match': etag } : {} });
    if (res.status === 304) return { unchanged: true };
    if ([404, 410].includes(res.status)) throw answered(LIST_MOVED); // "not found" and "gone": the file is no longer there
    if (!res.ok) throw answered(`${HSK_SOURCE.source} didn’t send the list (error ${res.status}). Please try again later.`);
    return { text: await readUpTo(res, MAX_DOWNLOAD), etag: res.headers.get('etag') ?? '' };
  } catch (e) {
    if (e.answered || e.tooLarge) throw e; // already a message for the page
    throw httpError(502, offline(HSK_SOURCE.source)); // no answer at all: no connection, or it took too long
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
  const tooLarge = () => httpError(502, `This file is too large for a word list. The limit is ${Math.round(max / 1024 / 1024)} MB.`, { tooLarge: true });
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
export const asFile = (got) => (typeof got === 'string' ? { text: got, etag: '', modified: '' } : { etag: '', modified: '', ...got });

/**
 * The same for a list from a link, through the careful download of lib/link.js: { text, etag, modified, from }.
 * `modified` is the date the server gives the file. A server that gives no fingerprint usually gives
 * that, and sending it back ("If-Modified-Since") gets the same "not modified" answer.
 */
export async function downloadLink(url, etag = '', modified = '', mayGo = (site) => siteAllowed(site)) {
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
  try { table = parseCsv(text); } catch { throw httpError(502, LIST_UNREADABLE); } // a quote that is never closed
  const [header, ...rows] = table;
  const col = (name) => (header ?? []).findIndex((h) => h.trim().toLowerCase() === name);
  const at = { word: col('word'), pinyin: col('pinyin'), meaning: col('meaning') };
  if (at.word < 0 || at.meaning < 0 || rows.length > MAX_WORDS) throw httpError(502, LIST_UNREADABLE);
  const words = new Map();
  for (const row of rows) {
    const hanzi = tidyWord(row[at.word]), meaning = tidyLine(row[at.meaning]).slice(0, 300);
    if (!meaning || hanzi.length > 20 || !hanChars(hanzi).length) continue;
    const key = cardKey(hanzi);
    if (!words.has(key)) words.set(key, { key, hanzi, senses: [] });
    words.get(key).senses.push({ reading: tidyWord(row[at.pinyin]).slice(0, 60), meaning });
  }
  if (!words.size) throw httpError(502, LIST_UNREADABLE);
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
export function cardPinyin(hanzi, reading) {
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

// ---------- a list from a link of your own ----------
// Any CSV file on the internet can be a word list: one you keep in a spreadsheet you published, a
// teacher's, a textbook's. It then behaves like a list of the catalogue in every way: a few words
// a day, the check, the tag, and the question "has it changed?" each time the app is opened.
// Two things differ. Where the file comes from is your choice, not the app's, so the download is
// careful about where it goes (lib/link.js) and the page asks once per site whether you want lists
// from there. And the file is read by the reader of the Add page's file import (lib/csv.js), which
// takes the column names and separators people really use, and fills in what is missing.

export const MAX_NAME = 40;             // characters of a list's name; it is also its tag
const MAX_ROWS = 50000;          // lines of a linked file. The whole HSK syllabus is 11,000 words; above MAX_WORDS (20,000) you are asked, above this it is not a list

/** The id of the list at this address: the same address always gives the same id, so a list cannot be added twice. */
export const linkId = (url) => 'link-' + createHash('sha256').update(url).digest('hex').slice(0, 12);
/** The site of an address, as shown and as remembered: "docs.google.com". */
export const hostOf = (url) => new URL(url).hostname.toLowerCase();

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
export async function readLinkListGently(text) {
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
    throw httpError(502, 'This link opens a web page, not a CSV file. Look for a link called “Raw” or “Download” on that page.');
  }
  const notCsv = () => httpError(502, 'This isn’t a CSV file. A word list needs one word per line, with commas between the columns.');
  if (/^[{[]/.test(start)) { let json = true; try { JSON.parse(start); } catch { json = false; } if (json) throw notCsv(); }
  if (/^(#{1,6} |\||```|---\s*\n)/.test(start)) throw notCsv();
  // Counted before anything is read row by row: reading takes time per row, and while it runs the app answers nothing else.
  let lines = 0;
  for (let at = text.indexOf('\n'); at !== -1; at = text.indexOf('\n', at + 1)) lines++;
  if (lines > MAX_ROWS) {
    throw httpError(502, `This file is too long for a word list. The limit is ${MAX_ROWS.toLocaleString('en')} lines.`, { tooLong: true });
  }
  let table;
  try { table = readTable(text); } catch (e) {
    throw httpError(502, e.message); // 502: the fault is in what was downloaded
  }
  const words = [], notUsed = [], replaced = new Set(); // replaced: words whose pinyin in the file did not fit the characters
  let guessed = 0;
  for (const [i, row] of table.rows.entries()) {
    if (i % 300 === 299) yield; // a pause, for whoever is driving (see readLinkListGently)
    const shown = { row: row.row, hanzi: row.hanzi, english: row.english, status: row.status, why: row.why };
    if (row.status !== 'ok') { notUsed.push(shown); continue; }
    const { pinyin, fits } = filePinyin(row.given, row.hanzi);
    // no meaning in the file: the dictionary's, for the word as the file's pinyin reads it (便宜 "piányi" is "cheap", not "convenient")
    const guess = !row.english, meaning = row.english || autoEnglish(row.hanzi, fits ? pinyin : '').english;
    if (!meaning) { notUsed.push({ ...shown, status: 'bad', why: 'no meaning, and the dictionary does not know it' }); continue; }
    if (guess) guessed++;
    if (fits === false) replaced.add(row.key); // the file's pinyin did not fit the characters: the dictionary's is used, and the preview says so
    // the reading is written in one piece, as the catalogue's lists write it, so that two lists agree on "the same reading"
    words.push({ key: row.key, hanzi: row.hanzi, pinyin, senses: [{ reading: pinyin.replace(/\s+/g, ''), meaning, ...(guess ? { guessed: true } : {}) }] }); // the meaning whole: lib/csv.js has already refused a row whose meaning is too long, with the reason
  }
  if (!words.length) throw httpError(502, 'This file has no words the app can use.');
  const count = (status) => notUsed.filter((r) => r.status === status).length;
  // A file with no column names whose lines are mostly sentences, or cannot be a card at all, is
  // writing (an article, a poem, an error message that happens to hold Chinese), not a list of words.
  // A file that names its columns is taken at its word: a list of phrases is a list too.
  const writing = words.filter((w) => hanChars(w.hanzi).length > 12 || /[，。！？；：]/.test(w.hanzi)).length + count('bad');
  if (table.headerless && writing * 2 > table.rows.length) {
    throw httpError(502, 'This doesn’t look like a list of Chinese words. If it is one, name the columns in its first line (Word,Pinyin,Meaning).');
  }
  return { words, notUsed, replaced, columns: table.columns, headerless: table.headerless, extra: table.extra,
    counts: { rows: table.rows.length, words: words.length, twice: count('twice'), bad: count('bad'), guessed, pinyinReplaced: replaced.size } };
}

/** A name for the list, suggested from the address: ".../my-words.csv" -> "my words". */
export function nameFrom(url) {
  let last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? '';
  try { last = decodeURIComponent(last); } catch { /* a stray "%" in the name ("100%.csv"): taken as it is written */ }
  last = tidyLine(last.replace(/\.(csv|tsv|txt)$/i, '').replace(/[-_]+/g, ' ')).slice(0, MAX_NAME);
  // a last part that every file of that site shares (a published Google Sheet ends in "/pub") names nothing: the site is said instead
  return last && !/^(pub|export|download|raw|main|master|index|file|view|edit|gviz|tq)$/i.test(last) ? last : hostOf(url);
}

/**
 * May the app contact this site? `yes`: sites you allowed in this very request.
 * Google hands out a sheet's file from a second address of its own, "doc-08-4o-sheets.googleusercontent.com",
 * another one for other sheets. Allowing Google Docs covers those: asking about each would only puzzle.
 */
export function siteAllowed(site, db = openDb(), yes = []) {
  const allowed = [...getSettings(db).linkHosts, ...yes];
  return allowed.includes(site) || (allowed.includes('docs.google.com') && /^doc-[a-z0-9-]+-sheets\.googleusercontent\.com$/.test(site));
}

/**
 * The address to download from, for a link as people copy it. The link of a Google Sheet opens the
 * spreadsheet program, which is a web page; the same sheet as a CSV file has an address of its own.
 */
export function fileAddress(typed) {
  const url = checkLink(typed), gid = /gid=(\d+)/.exec(String(typed))?.[1]; // which of its sheets
  if (url.hostname === 'docs.google.com') {
    const published = /^\/spreadsheets\/d\/e\/([\w-]+)\/pubhtml$/.exec(url.pathname);
    const shared = /^\/spreadsheets\/d\/([\w-]{20,})(\/(edit|view|preview|htmlview)?)?$/.exec(url.pathname);
    if (published) return `https://docs.google.com/spreadsheets/d/e/${published[1]}/pub?output=csv${gid ? `&single=true&gid=${gid}` : ''}`;
    if (shared) return `https://docs.google.com/spreadsheets/d/${shared[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`;
  }
  return url.href;
}

/**
 * The question asked once per site: do you want word lists from there? Until you have said yes, the
 * site is not contacted at all: contacting it already tells it your internet address.
 *   yes   the sites you said yes to in this request
 * A yes is remembered (remember() below) once the site has answered with a list, so the question
 * does not come back for it. A site whose name was mistyped, or that gave nothing, is not remembered.
 */
export function agreeTo(site, yes, db) {
  if (siteAllowed(site, db, yes)) return;
  throw httpError(409, `You haven’t allowed ${site} yet.`, { askTrust: site });
}
/** `trust` as it arrives from the page, as a list of site names: true means the site of the address itself. */
export const saidYes = (trust, site) => (trust === true ? [site] : Array.isArray(trust) ? trust.filter((t) => typeof t === 'string').map((t) => t.toLowerCase()) : []);
/** Remembers the sites a list really came from, and only those: a mistyped name that gave nothing is not kept. */
export function remember(sites, db) {
  const fresh = [...new Set(sites)].filter((site) => site && !siteAllowed(site, db));
  if (fresh.length) setSettings({ linkHosts: [...getSettings(db).linkHosts, ...fresh].slice(-200) }, db);
}
/** The sites a download went through: the one in the address, and any it was passed on to. */
export const sitesOf = (url, file) => [hostOf(url), ...(file.sites ?? []), ...(file.from ? [hostOf(file.from)] : [])];

/**
 * Forgets a site you said yes to: the app no longer contacts it. The next list from there is asked about again,
 * and the lists you have from it stay but are not checked for changes until you say yes again (allowSite).
 */
export function forgetSite(site, db = openDb()) {
  setSettings({ linkHosts: getSettings(db).linkHosts.filter((known) => known !== site) }, db);
  return { sites: getSettings(db).linkHosts };
}

/** Whether the app may contact the site a linked list comes from: only a site you have said yes to. */
export const agreedSite = (url, db) => siteAllowed(hostOf(url), db);

/**
 * Your yes to the site of a linked list you have, from the "Allow" button beside the list. Needed after
 * "Forget", and after uploading a backup: a backup brings its lists with their addresses but not anybody's
 * yes (lib/backup.js), so a file from someone else cannot make the app contact a site you never agreed to.
 * Only the site of a list you have can be allowed this way; any other site is asked about when you add a list from it.
 */
export function allowSite(site, db = openDb()) {
  // its own site, or one its address has started sending the app on to (found by the last check for changes)
  const lists = db.prepare("SELECT id, url FROM word_lists WHERE id LIKE 'link-%' AND url != ''").all().filter((l) => hostOf(l.url) === site || redirects.get(l.id) === site);
  if (!lists.length) throw httpError(404, 'None of your word lists come from that site.');
  remember([site], db);
  for (const { id } of lists) { problems.delete(id); failedAt.delete(id); redirects.delete(id); }
  return { sites: getSettings(db).linkHosts };
}

/**
 * Is this row of word_lists one the app could have written? Either a list of the catalogue (which has no
 * address of its own), or a list from a link whose address would be accepted today. Asked of an uploaded
 * backup (lib/backup.js), whose rows are somebody's data until proved otherwise.
 */
export function soundListRow({ id, url }) {
  if (CATALOGUE.some((e) => e.id === id)) return url === '';
  if (!isLink(id)) return false;
  try { return checkLink(url).href === url; } catch { return false; }
}

// ---------- what went wrong at a source ----------
export const failedAt = new Map();         // list id -> when its source last could not be reached, so that it is not asked again at every click
export const problems = new Map();         // list id -> why its source could not be read, for the page (kept only while the app runs)
export const redirects = new Map();        // list id -> a site its address now sends the app on to, and which you have not allowed (the page offers "Allow")
let deckNo = 0;                     // goes up when the deck is replaced by a backup: a check that was under way then stops
/** The number of the deck there is now (see deckNo): a check for changes remembers it when it starts, and stops when it is no longer the same. */
export const deckNumber = () => deckNo;

/**
 * Forgets what is remembered, only while the app runs, about the lists of the deck there was: which
 * sources failed and why. Called when a backup replaces the deck (lib/backup.js): the lists are other
 * lists now, even where they carry the same name.
 */
export function forgetProblems() {
  failedAt.clear();
  problems.clear();
  redirects.clear();
  deckNo++;
}
