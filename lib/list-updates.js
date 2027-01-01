// When the source of a word list changes it: finding the change, showing what it would do, taking it in.
//
// This is the last of the four files of the word lists (see the top of lib/list-sources.js): it
// builds on the other three, and none of them needs it.
import { createHash } from 'node:crypto';
import { openDb, tx } from './db.js';
import { LIST_UNREADABLE, offline } from '../public/shared/messages.js';
import { addNoteTag } from './tags.js';
import { DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { fetched, classify, listState } from './wordlists.js';
import { mergeSenses, fieldsOf, readyFields, linkFields } from './list-wording.js';
import {
  MAX_WORDS, isLink, sourceOf, downloadList, asFile, readList, cardPinyin, readLinkListGently, hostOf, agreedSite,
  failedAt, problems, redirects, deckNumber,
} from './list-sources.js';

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
let checking = false;               // one check at a time

/** A list's entry as one line of text, for showing and for the record: "zhī · measure word for animals". */
const entryText = (w) => `${w.pinyin} · ${mergeSenses(w.senses)}`;

/**
 * A short fingerprint of what a list says, to recognise an update you ignored. Only what diffList() compares
 * counts, and not the order. (A hash turns a text of any length into a short code: the same text always gives the same one.)
 */
const wordsPrint = (words) => createHash('sha256').update(JSON.stringify(words.map((w) => [w.key, w.hanzi, entryText(w)]).sort((a, b) => (a[0] < b[0] ? -1 : 1)))).digest('hex');

/** Nothing waits for this list any more. Keeps what its source said about the version seen, and the fingerprint of an update you ignored. */
const nothingWaits = (id, { etag, modified = '' }, ignored, now, db) => db.prepare("UPDATE word_lists SET etag = ?, modified = ?, ignored = ?, checked_at = ?, pending = '' WHERE id = ?").run(etag, modified, ignored, now, id);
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
  const deck = deckNumber();
  try {
    for (const { id } of db.prepare('SELECT id FROM word_lists ORDER BY added_at, id').all()) {
      // The deck was replaced by a backup while a source was being waited for: these lists are gone, so the check ends here.
      if (deck !== deckNumber()) break;
      const row = db.prepare('SELECT etag, modified, checked_at, pending, ignored FROM word_lists WHERE id = ?').get(id);
      const entry = sourceOf(id, db);
      if (!row || !entry || (!force && now - row.checked_at < CHECK_EVERY)) continue;
      // A list from a link is asked only at a site you have said yes to. One that came with a backup, or whose
      // site you told the app to forget, waits for your yes (the page offers it); nothing is sent meanwhile.
      if (entry.link && !agreedSite(entry.url, db)) continue;
      // A source that could not be reached a moment ago is left alone for the same while. Without this a dead
      // link would be tried at every page you open, and each try can take seconds.
      const failed = failedAt.get(id);
      if (!force && failed != null && now >= failed && now - failed < CHECK_EVERY) continue;
      const waiting = row.pending ? JSON.parse(row.pending) : null;
      // What the source said about the newest version seen (the one waiting, if there is one). Sent back,
      // it lets the source answer "unchanged" without sending the file.
      const version = waiting ? { etag: waiting.etag, modified: waiting.modified ?? '' } : { etag: row.etag, modified: row.modified };
      // A source that says nothing about its versions can only be asked by downloading the whole file
      // and comparing it. That is done once a day at most, and when you press "Check for updates now".
      if (entry.link && !version.etag && !version.modified && !force && now - row.checked_at < DAY) continue;
      let file;
      // the fingerprint sent is that of the newest version seen: the one waiting, if there is one
      try { file = asFile(await download(entry, version.etag, version.modified)); if (deck !== deckNumber()) break; failedAt.delete(id); } catch (e) {
        if (deck !== deckNumber()) break;
        failedAt.set(id, now);
        // The source answered with far more than a word list: that is not being offline, so it is said either way.
        if (e.tooLarge) problems.set(id, `Couldn’t check for updates. ${e.message}`);
        // The address itself is refused now (it has come to point inside your network, or sends the app on to such a place): said either way.
        else if (e.status === 400) problems.set(id, `Couldn’t check for updates. ${e.message}`);
        // It now passes the app on to a site you never agreed to: not followed, and said.
        else if (e.askTrust) { redirects.set(id, e.askTrust); problems.set(id, `Couldn’t check for updates. ${e.message}`); }
        // A server answered, only not with the file (it is gone, or behind a sign-in now): that is not being offline, so it is said either way.
        else if (e.answered) problems.set(id, `Couldn’t check for updates. ${e.message}`);
        // Unreachable. The background check says nothing (being offline is ordinary); a check you asked for says so.
        else if (force) problems.set(id, offline(entry.link ? hostOf(entry.url) : entry.source));
        continue;
      }
      const asked = db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?');
      if (file.unchanged) { problems.delete(id); asked.run(now, id); continue; }
      let words;
      try {
        words = entry.link ? (await readLinkListGently(file.text)).words : readList(file.text, db);
        if (deck !== deckNumber()) break;
      } catch (e) {
        if (deck !== deckNumber()) break;
        // the address answers, but not with a word list: the source has moved or changed its format
        problems.set(id, entry.link ? `Couldn’t check for updates. ${e.message}` : LIST_UNREADABLE);
        asked.run(now, id);
        console.error(`Word list ${id}: ${e.message}`);
        continue;
      }
      // A list that has grown past what any word list holds (you would be asked twice before adding one that
      // size) is not offered as a change: an address that once held a list may hold something else now.
      if (words.length > MAX_WORDS && db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(id).n <= MAX_WORDS) {
        problems.set(id, `This list has grown to ${words.length.toLocaleString('en')} words, so the update wasn’t offered. If you want it, remove the list and add it again.`);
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
        nothingWaits(id, file, '', now, db);
        continue;
      }
      // What you ignored, once more: a source that says nothing about its versions sends it at every check.
      if (row.ignored && row.ignored === wordsPrint(words)) { nothingWaits(id, file, row.ignored, now, db); continue; }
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
 * `was` and `now` are what the changed list gives the card before and after (see changeItems).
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
    return { noteId: note.id, card: 'updated', cardBefore: cardText(note), cardAfter: cardText({ pinyin, english }), english, pinyin, guessed: now.guessed };
  }
  const reworded = (note.english !== was.english && now.english !== was.english) || (note.pinyin !== was.pinyin && now.pinyin !== was.pinyin);
  return { ...unchanged, card: reworded ? 'edited' : 'same' };
}

/**
 * Every changed word of the version put aside, with what it would do to your card.
 * A card is changed only while it still says what this list gave it, so `was` and `now` are this list's own:
 *   a ready-made list   the merged meaning of the ready-made lists, before and after. A card that only
 *                       has the dictionary's guess also takes the meaning when the list gains the word.
 *   a list from a link  its own entry, before and after. A card that says what a ready-made list or
 *                       another linked list says is that list's card, and is kept; so is the card of a word that leaves.
 */
function changeItems(id, words, db) {
  const noteOf = db.prepare('SELECT id, pinyin, english, source, needs_check AS flagged FROM notes WHERE card_key = ?');
  const otherLinks = db.prepare("SELECT hanzi, pinyin, senses FROM list_words WHERE key = ? AND list_id != ? AND list_id LIKE 'link-%'");
  const effect = (d) => {
    const note = noteOf.get(d.key);
    if (!note || note.source !== 'list') return cardEffect(note, null, null);
    if (!isLink(id)) {
      const was = readyFields(d.key, db), now = readyFields(d.key, db, { listId: id, word: d.after });
      const guess = !was && note.flagged; // nothing ready-made had the word: the card's meaning is a guess, which this list replaces
      return cardEffect(note, guess ? { english: note.english, pinyin: note.pinyin } : was, now);
    }
    const elsewhere = readyFields(d.key, db)?.english === note.english
      || otherLinks.all(d.key, id).some((r) => fieldsOf([{ ...r, senses: JSON.parse(r.senses) }]).english === note.english);
    if (!d.after || elsewhere) return cardEffect(note, null, null);
    return cardEffect(note, d.before ? fieldsOf([d.before]) : null, linkFields(d.after, db));
  };
  return diffList(id, words, db).map((d) => ({
    kind: d.kind, key: d.key, hanzi: (d.after ?? d.before).hanzi,
    before: d.before ? entryText(d.before) : '', after: d.after ? entryText(d.after) : '',
    ...effect(d),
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
 * (cardPinyin in lib/list-sources.js): your copy of a ready-made list holds the pinyin the app worked out then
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
      const note = noteOf.get(w.key), was = readyFields(w.key, db);
      db.prepare('UPDATE list_words SET pinyin = ? WHERE list_id = ? AND key = ?').run(pinyin, w.list_id, w.key);
      const now_ = readyFields(w.key, db);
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
  if (!row.pending) throw httpError(409, 'No update is waiting for this list.');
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
      if (item.card === 'updated') db.prepare('UPDATE notes SET english = ?, pinyin = ?, needs_check = ? WHERE id = ?').run(item.english, item.pinyin, item.guessed ? 1 : 0, item.noteId);
      if (item.kind === 'added' && item.noteId) addNoteTag(item.noteId, row.tag, db); // a card you had for a word the list gained joins the list
      record(id, now, true, item);
    }
    nothingWaits(id, pending, '', now, db);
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
    nothingWaits(id, pending, wordsPrint(pending.words), now, db);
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
