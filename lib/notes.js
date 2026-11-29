// Notes (one phrase/word/character you are learning) and their cards (one per review direction).
import { openDb, tx } from './db.js';
import { autoPinyin, autoEnglish, hanChars } from './hanzi.js';
import { setNoteTags, tagsOf, dropUnusedTags } from './tags.js';
import { httpError } from './errors.js';

export const DIRECTIONS = ['zh2en', 'en2zh'];

/** Chinese text as stored: trimmed, with runs of spaces collapsed. Used by both create and update so they agree. */
const tidyHanzi = (s) => String(s ?? '').trim().replace(/\s+/g, ' ');

/**
 * The id of a card that counts as "the same card" as this text, or undefined.
 * Two cards are the same when their Chinese characters match; punctuation and spaces are ignored,
 * so 你好 and 你好！ cannot both exist. This is the one rule for the whole app: the Add page's
 * "you already have this card" (deckIndex in hanzi.js) compares the same way.
 * It reads every note, which is fine for a personal deck (a few thousand short strings at most).
 */
function sameCardId(hanzi, exceptId, db) {
  const key = hanChars(hanzi).join('');
  return db.prepare('SELECT id, hanzi FROM notes').all().find((n) => n.id !== exceptId && hanChars(n.hanzi).join('') === key)?.id;
}

export function createNote({ hanzi, pinyin, english, notes = '', source = 'manual', needsCheck = 0, tags = [] }, db = openDb()) {
  hanzi = tidyHanzi(hanzi);
  if (!hanChars(hanzi).length) throw httpError(400, 'The card needs at least one Chinese character.');
  const existing = sameCardId(hanzi, null, db);
  if (existing) throw httpError(409, 'That card already exists.', { noteId: existing });
  pinyin = (pinyin || '').trim() || autoPinyin(hanzi);
  english = (english || '').trim();
  if (!english) { english = autoEnglish(hanzi).english; needsCheck = 1; }
  return tx(db, () => {
    const now = Date.now();
    const { lastInsertRowid: id } = db.prepare(
      'INSERT INTO notes(hanzi, pinyin, english, notes, source, needs_check, created_at) VALUES(?, ?, ?, ?, ?, ?, ?)')
      .run(hanzi, pinyin, english, notes.trim(), source, needsCheck ? 1 : 0, now);
    const ins = db.prepare('INSERT INTO cards(note_id, direction, due) VALUES(?, ?, ?)');
    for (const d of DIRECTIONS) ins.run(id, d, now);
    setNoteTags(Number(id), tags, db);
    db.prepare("UPDATE suggestions SET status = 'added' WHERE hanzi = ?").run(hanzi);
    return Number(id);
  });
}

export function updateNote(id, patch, db = openDb()) {
  const cur = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!cur) throw httpError(404, 'No such card.');
  const next = {
    hanzi: tidyHanzi(patch.hanzi ?? cur.hanzi), pinyin: (patch.pinyin ?? cur.pinyin).trim(),
    english: (patch.english ?? cur.english).trim(), notes: (patch.notes ?? cur.notes).trim(),
    needs_check: patch.needs_check ?? 0,
  };
  if (!hanChars(next.hanzi).length) throw httpError(400, 'The card needs at least one Chinese character.');
  const clash = sameCardId(next.hanzi, id, db);
  if (clash) throw httpError(409, 'Another card already has that text.', { noteId: clash });
  tx(db, () => {
    db.prepare('UPDATE notes SET hanzi = ?, pinyin = ?, english = ?, notes = ?, needs_check = ? WHERE id = ?')
      .run(next.hanzi, next.pinyin, next.english, next.notes, next.needs_check ? 1 : 0, id);
    if (Array.isArray(patch.tags)) setNoteTags(id, patch.tags, db); // tags left out of the request stay as they are
  });
  return getNote(id, db);
}

export function deleteNote(id, db = openDb()) {
  tx(db, () => {
    db.prepare('DELETE FROM notes WHERE id = ?').run(id); // its cards, reviews and tag links go with it (ON DELETE CASCADE)
    dropUnusedTags(db);
  });
}

export function getNote(id, db = openDb()) {
  const note = db.prepare('SELECT * FROM notes WHERE id = ?').get(id);
  if (!note) return null;
  note.cards = db.prepare(`
    SELECT c.*, (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id) AS attempts,
           (SELECT COUNT(*) FROM reviews r WHERE r.card_id = c.id AND r.rating = 1) AS failures
    FROM cards c WHERE note_id = ? ORDER BY direction DESC`).all(id);
  note.tags = tagsOf(id, db);
  return note;
}

/** Notes matching a search, optionally only those carrying one tag. Each comes with its tag names. */
export function listNotes(q = '', tagId = null, db = openDb()) {
  const like = `%${q.trim()}%`;
  return db.prepare(`
    SELECT n.id, n.hanzi, n.pinyin, n.english, n.needs_check, n.created_at,
           MIN(c.state) AS min_state, MAX(c.state) AS max_state, MIN(c.due) AS next_due,
           SUM(c.reps) AS reps, SUM(c.lapses) AS lapses,
           (SELECT group_concat(t.name, ',') FROM note_tags nt JOIN tags t ON t.id = nt.tag_id WHERE nt.note_id = n.id) AS tags
    FROM notes n JOIN cards c ON c.note_id = n.id
    WHERE (? = '%%' OR n.hanzi LIKE ? OR n.english LIKE ? OR n.pinyin LIKE ?)
      AND (? IS NULL OR EXISTS (SELECT 1 FROM note_tags x WHERE x.note_id = n.id AND x.tag_id = ?))
    GROUP BY n.id ORDER BY n.created_at DESC, n.id DESC`).all(like, like, like, like, tagId, tagId)
    .map((n) => ({ ...n, tags: n.tags ? n.tags.split(',').sort((a, b) => a.localeCompare(b)) : [] }));
}
