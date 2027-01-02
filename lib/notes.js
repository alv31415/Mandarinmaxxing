// Notes (one phrase/word/character you are learning) and their cards (one per way of asking about it).
import { openDb, tx, getSettings, LOOKALIKE_MARK } from './db.js';
import { visible, tidyWord } from '../public/shared/tidy.js';
import { autoPinyin, autoEnglish, hanChars, cardKey } from './dictionary.js';
import { plainPinyin, numbersToMarks } from '../public/shared/pinyin.js';
import { setNoteTags, tagsOf, dropUnusedTags } from './tags.js';
import { httpError } from './errors.js';
import { opensAt, studiedDirections, directionsSql } from './scheduler.js';
import { ENTER_CHINESE, HAVE_CARD, gone } from '../public/shared/messages.js';

// Every note has one card per way of being asked about it:
//   zh2en   see the Chinese, recall the meaning
//   en2zh   see the English, recall the Chinese
// There can be two more:
//   listen  hear the Chinese, type what you heard: while listening cards are switched on in Settings
//           (setListening in lib/db.js makes and removes them)
//   next    see the lines before it, recall this line: for a line of a text you are memorising (lib/texts.js)
// Each card has its own schedule, because recognising a word, producing it and catching it by ear
// are remembered separately. Settings decide which kinds are studied (SCOPE in scheduler.js).
const DIRECTIONS = ['zh2en', 'en2zh'];
/** SQL that sorts cards in the order above: `ORDER BY ${DIRECTION_ORDER}`. */
export const DIRECTION_ORDER = "CASE c.direction WHEN 'zh2en' THEN 0 WHEN 'en2zh' THEN 1 WHEN 'listen' THEN 2 ELSE 3 END";

/** Chinese text as stored: nothing invisible, trimmed, runs of spaces collapsed (shared/tidy.js). Used by both create and update so they agree. */
const tidyHanzi = tidyWord;

/**
 * The id of a card that counts as "the same card" as this text, or undefined.
 * Two cards are the same when their characters, letters and digits match (cardKey); punctuation and spaces
 * are ignored, so 你好 and 你好！ cannot both exist, while 3D打印 and 打印 can. Each note stores that key in notes.card_key, which
 * has a UNIQUE index: the database guarantees the rule and this lookup is instant at any deck size.
 */
function sameCardId(hanzi, exceptId, db) {
  return db.prepare('SELECT id FROM notes WHERE card_key = ? AND id IS NOT ?').get(cardKey(hanzi), exceptId)?.id;
}

/** A text field from a request: must be a string if present. Anything else is the sender's mistake (400), not a crash. */
function text(value, name, fallback = '') {
  if (value == null) return fallback;
  if (typeof value !== 'string') throw httpError(400, `${name} must be text.`);
  return visible(value).trim(); // invisible characters (shared/tidy.js) never reach the database
}

export function createNote(input, db = openDb()) {
  if (!input || typeof input !== 'object') throw httpError(400, ENTER_CHINESE);
  const hanzi = tidyHanzi(text(input.hanzi, 'hanzi'));
  if (!hanChars(hanzi).length) throw httpError(400, ENTER_CHINESE);
  const existing = sameCardId(hanzi, null, db);
  if (existing) throw httpError(409, HAVE_CARD, { noteId: existing });
  // tones typed as numbers are stored as marks ("ni3 hao3" -> "nǐ hǎo"): the tone colours and the Tones page read the marks
  const typed = numbersToMarks(tidyWord(text(input.pinyin, 'pinyin'))), pinyin = typed || autoPinyin(hanzi);
  let english = text(input.english, 'english');
  let needsCheck = input.needsCheck ? 1 : 0;
  if (!english) { english = autoEnglish(hanzi, typed).english; needsCheck = 1; } // a guess: flag it for checking. It goes by the pinyin, if one was given: 便宜 read "pián yi" is "cheap"
  const notes = text(input.notes, 'notes');
  const source = text(input.source, 'source', 'manual') || 'manual';
  return tx(db, () => {
    const now = Date.now();
    const { lastInsertRowid: id } = db.prepare(
      'INSERT INTO notes(hanzi, card_key, pinyin, english, notes, source, needs_check, created_at) VALUES(?, ?, ?, ?, ?, ?, ?, ?)')
      .run(hanzi, cardKey(hanzi), pinyin, english, notes, source, needsCheck, now);
    const ins = db.prepare('INSERT INTO cards(note_id, direction, due) VALUES(?, ?, ?)');
    for (const d of [...DIRECTIONS, ...(getSettings(db).listening ? ['listen'] : [])]) ins.run(id, d, now);
    // A word that belongs to a list you fetched carries that list's tag, however the card was made.
    const listTags = db.prepare('SELECT l.tag FROM list_words w JOIN word_lists l ON l.id = w.list_id WHERE w.key = ?')
      .all(cardKey(hanzi)).map((r) => r.tag);
    setNoteTags(Number(id), [...(Array.isArray(input.tags) ? input.tags : []), ...listTags], db);
    markSuggestionAdded(hanzi, db);
    return Number(id);
  });
}

/** A waiting suggestion for this card (same characters, whatever the punctuation) is no longer "new". */
function markSuggestionAdded(hanzi, db) {
  const key = cardKey(hanzi);
  const mark = db.prepare("UPDATE suggestions SET status = 'added' WHERE id = ?");
  for (const s of db.prepare("SELECT id, hanzi FROM suggestions WHERE status = 'new'").all()) {
    if (cardKey(s.hanzi) === key) mark.run(s.id);
  }
}

export function updateNote(id, patch, db = openDb()) {
  if (!patch || typeof patch !== 'object') throw httpError(400, 'Nothing to change.');
  const cur = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!cur) throw httpError(404, gone('card'));
  const hanzi = tidyHanzi(text(patch.hanzi, 'hanzi', cur.hanzi));
  if (!hanChars(hanzi).length) throw httpError(400, ENTER_CHINESE);
  // Only a change to the characters can create a duplicate. Checking on every save would also lock
  // any pair of look-alike cards that an older version of the app let in, so neither could be edited.
  let key = cur.card_key; // unchanged characters keep their key (a kept look-alike has a special one)
  if (cardKey(hanzi) !== cardKey(cur.hanzi)) {
    const clash = sameCardId(hanzi, id, db);
    if (clash) throw httpError(409, HAVE_CARD, { noteId: clash });
    key = cardKey(hanzi);
  }
  // Emptied pinyin or English is filled in again from the dictionary, as when creating a card,
  // so a card can never end up with a blank side.
  const pinyin = numbersToMarks(tidyWord(text(patch.pinyin, 'pinyin', cur.pinyin))) || autoPinyin(hanzi);
  let english = text(patch.english, 'english', cur.english);
  let needsCheck = patch.needs_check ? 1 : 0; // saving normally clears the "check this" flag
  if (!english) { english = autoEnglish(hanzi, pinyin).english; needsCheck = 1; }
  const notes = text(patch.notes, 'notes', cur.notes);
  tx(db, () => {
    db.prepare('UPDATE notes SET hanzi = ?, card_key = ?, pinyin = ?, english = ?, notes = ?, needs_check = ? WHERE id = ?')
      .run(hanzi, key, pinyin, english, notes, needsCheck, id);
    if (key !== cur.card_key) freeKey(cur.card_key, db);
    if (Array.isArray(patch.tags)) setNoteTags(id, patch.tags, db); // tags left out of the request stay as they are
  });
  return getNote(id, db);
}

export function deleteNote(id, db = openDb()) {
  tx(db, () => {
    const key = db.prepare('SELECT card_key FROM notes WHERE id = ?').get(id)?.card_key;
    db.prepare('DELETE FROM notes WHERE id = ?').run(id); // its cards, reviews and tag links go with it (ON DELETE CASCADE)
    if (key != null) freeKey(key, db);
    dropUnusedTags(db);
  });
}

/**
 * A card's key has just become free: its card was deleted, or its characters were changed. If an old look-alike
 * was waiting for that key, it gets it.
 * The app's first weeks allowed 你好 next to 你好！. Both were kept, the later one under a key of its own
 * ("你好|12": lib/db.js, steps 2 and 12), because two cards cannot have one key. Once the other card is gone,
 * the key that remains must be the ordinary one. Otherwise nothing finds this card by its characters: a file or a
 * word list with 你好 would try to make the card again, and the database would refuse the second 你好.
 * (Keys are looked for between "你好|" and "你好}": "}" is the character after "|", so that is every key that
 * starts with "你好|", found through the index on card_key.)
 */
export function freeKey(key, db) {
  if (!key || key.includes(LOOKALIKE_MARK) || db.prepare('SELECT 1 FROM notes WHERE card_key = ?').get(key)) return;
  const waiting = db.prepare('SELECT id, hanzi FROM notes WHERE card_key >= ? AND card_key < ? ORDER BY id').all(key + LOOKALIKE_MARK, key + '}');
  const next = waiting.find((n) => cardKey(n.hanzi) === key);
  if (next) db.prepare('UPDATE notes SET card_key = ? WHERE id = ?').run(key, next.id);
}

export function getNote(id, db = openDb()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!note) return null;
  note.cards = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id) AS attempts,
           (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id AND r.rating = 1) AS failures
    FROM cards c WHERE note_id = ? ORDER BY ${DIRECTION_ORDER}`).all(id)
    .map((c) => ({ ...c, opens: opensAt(c.state, c.due) })); // when it can be studied: a review opens at 04:00 on its day (lib/scheduler.js)
  note.tags = tagsOf(id, db);
  return note;
}

/**
 * Notes matching a search, optionally only those carrying one tag. Each comes with its tag names.
 * The text is looked for in the characters, the English and the pinyin as written. Pinyin is also
 * compared with tones and spaces removed (plain_pinyin, set up in db.js), because cards store
 * "huáng máo" and nobody types the accents into a search box: "huang mao", "huangmao" and
 * "huang2 mao2" all find it.
 *
 * Where a note is in its life (min_state, max_state, next_due) is worked out from the cards you study
 * only, going by Settings, as Review and Stats do. Otherwise, studying one direction, every note would
 * say "started" for ever: its card of the other direction stays new. next_due is when its first card can
 * be studied: a review opens at 04:00 on the day it is due (opensAt in lib/scheduler.js).
 */
export function listNotes(q = '', tagId = null, db = openDb()) {
  const like = `%${q.trim()}%`;
  const sounds = plainPinyin(q); // '' when the search has no letters, e.g. Chinese characters
  // (The names come from a fixed list in lib/scheduler.js, never from user text, so they can go into the SQL.)
  const STUDIED = `c.direction IN (${directionsSql(studiedDirections(getSettings(db)))})`;
  const first = (...times) => { const known = times.filter((t) => t != null); return known.length ? Math.min(...known) : null; };
  return db.prepare(`
    SELECT n.id, n.hanzi, n.pinyin, n.english, n.needs_check, n.created_at,
           MIN(CASE WHEN ${STUDIED} THEN c.state END) AS min_state, MAX(CASE WHEN ${STUDIED} THEN c.state END) AS max_state,
           MIN(CASE WHEN ${STUDIED} AND c.state IN (1, 3) THEN c.due END) AS learning_due,
           MIN(CASE WHEN ${STUDIED} AND c.state = 2 THEN c.due END) AS review_due,
           SUM(c.reps) AS reps, SUM(c.lapses) AS lapses,
           (SELECT group_concat(t.name, ',') FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = n.id) AS tags
    FROM notes n JOIN cards c ON c.note_id = n.id
    WHERE (:like = '%%' OR n.hanzi LIKE :like OR n.english LIKE :like OR n.pinyin LIKE :like
           OR (:sounds != '' AND instr(plain_pinyin(n.pinyin), :sounds) > 0))
      AND (:tag IS NULL OR EXISTS (SELECT 1 FROM note_tags x WHERE x.note_id = n.id AND x.tag_id = :tag))
    GROUP BY n.id ORDER BY n.created_at DESC, n.id DESC`).all({ like, sounds, tag: tagId })
    .map(({ learning_due, review_due, ...n }) => ({
      ...n,
      next_due: first(learning_due, review_due == null ? null : opensAt(2, review_due)),
      tags: n.tags ? n.tags.split(',').sort((a, b) => a.localeCompare(b)) : [],
    }));
}
