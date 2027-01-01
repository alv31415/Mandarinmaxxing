// What a card says when a word list makes it, and when a list may change it afterwards.
//
// The syllabus lists some words at two levels with different meanings: 只 is "measure word for
// animals" (zhī) at level 1 and "only" (zhǐ) at level 3. A card shows the meanings of the ready-made
// lists you have fetched, merged (readyFields()). Fetching level 3 later adds "only" to the card you
// got from level 1 (rewordCards()), and the list's box on the Discover page says which cards changed.
//
// This file only works out wording. Adding lists and making cards is lib/wordlists.js, and what a
// changed list does to a card is lib/list-updates.js; both ask here what a list gives a word.
import { cardKey } from './dictionary.js';
import { isLink, levelOf } from './list-sources.js';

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

// ---------- what a card says ----------
// Two questions, kept apart:
//   a new card     takes its wording from the list that makes it (newCardFields).
//   a card you have is changed by a list only while it still says what that list gave it: a ready-made
//                  list follows the merged meaning of the ready-made lists (readyFields), a list from a
//                  link its own entry. Nothing is recorded about which list a card "belongs" to: the
//                  card's text is compared with what the list said before the change (cardEffect).
// One exception to "a card you have keeps its wording": a card that only has the dictionary's guess
// (a linked list gave the word no meaning) takes a ready-made list's meaning as soon as one has the word.

/** What some list entries of one word give a card: { hanzi, pinyin, english, guessed }. The pinyin is the first entry's. */
export const fieldsOf = (rows) => ({
  hanzi: rows[0].hanzi, pinyin: rows[0].pinyin, english: mergeSenses(rows.flatMap((r) => r.senses)),
  // guessed: the meaning is only the dictionary's guess (a list from a link that gave none), so the card says "check"
  guessed: rows.every((r) => r.senses.every((x) => x.guessed === true)),
});

/**
 * What the ready-made lists (HSK) you have give a word's card: they are parts of one syllabus, so their
 * meanings are merged, lowest level first. null if none of them has the word.
 * `swap` asks "and if this list's entry were `word` instead (null: if the list no longer had it)?", for
 * showing what a changed list would do to a card before anything is written.
 */
export function readyFields(key, db, swap = null) {
  let rows = db.prepare("SELECT list_id, hanzi, pinyin, senses FROM list_words WHERE key = ? AND list_id NOT LIKE 'link-%'").all(key)
    .map((r) => ({ ...r, senses: JSON.parse(r.senses) }));
  if (swap) rows = [...rows.filter((r) => r.list_id !== swap.listId), ...(swap.word ? [{ list_id: swap.listId, ...swap.word }] : [])];
  if (!rows.length) return null;
  const order = new Map(db.prepare('SELECT id FROM word_lists ORDER BY added_at, rowid').all().map((l, i) => [l.id, i]));
  rows.sort((a, b) => levelOf(a.list_id) - levelOf(b.list_id) || (order.get(a.list_id) ?? Infinity) - (order.get(b.list_id) ?? Infinity));
  return fieldsOf(rows);
}

/**
 * What a list from a link gives a word's card, for an entry of it ({ hanzi, pinyin, senses }): its own
 * meaning. Where the file gave none, a ready-made list that has the word knows better than the
 * dictionary's guess, so that meaning is used.
 */
export function linkFields(entry, db) {
  const own = fieldsOf([entry]);
  return own.guessed ? readyFields(cardKey(entry.hanzi), db) ?? own : own;
}

/** What a new card says when list `id` makes it for this word: the wording of that list, whichever lists you added before or after. */
export function newCardFields(id, key, db) {
  if (!isLink(id)) return readyFields(key, db);
  const entry = db.prepare('SELECT hanzi, pinyin, senses FROM list_words WHERE list_id = ? AND key = ?').get(id, key);
  return entry ? linkFields({ ...entry, senses: JSON.parse(entry.senses) }, db) : null;
}

/**
 * What adding a ready-made list does to the wording of cards you have. Adding a list from a link does
 * nothing to it, so only fetchList calls this. Two kinds of card change, both made by a list and never by you:
 *   follows   the card still says exactly what the ready-made lists gave it (`before`), so it gains this list's meaning too.
 *   replaced  the card only has the dictionary's guess (a linked list gave the word no meaning), and takes this
 *             list's meaning in its place. A guess is a list card with its "check" flag on: saving a card yourself
 *             takes the flag off, also with the meaning unchanged, because you have then said the guess is right.
 */
export function rewordCards(id, before, db) {
  const changed = [];
  const mine = db.prepare("SELECT n.id, n.hanzi, n.pinyin, n.english, n.needs_check AS flagged, n.card_key AS key FROM list_words w JOIN notes n ON n.card_key = w.key WHERE w.list_id = ? AND n.source = 'list'").all(id);
  for (const note of mine) {
    const was = before.get(note.key), now = readyFields(note.key, db);
    const follows = Boolean(was) && note.english === was.english, replaced = !follows && Boolean(note.flagged);
    if ((!follows && !replaced) || now.english === note.english) continue;
    const pinyin = replaced || note.pinyin === was.pinyin ? now.pinyin : note.pinyin;
    db.prepare('UPDATE notes SET english = ?, pinyin = ?, needs_check = 0 WHERE id = ?').run(now.english, pinyin, note.id);
    changed.push({ noteId: note.id, hanzi: note.hanzi, before: note.english, after: now.english, ...(replaced ? { replaced: true } : {}) });
  }
  if (changed.length) db.prepare('UPDATE word_lists SET notice = ? WHERE id = ?').run(JSON.stringify(changed), id);
}
