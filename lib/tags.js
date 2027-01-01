// Tags: labels you invent to group cards ("colours", "adjectives", "top 100"). A card can carry several.
//
// Two tables do the work (both defined in db.js):
//   tags       one row per label:            id, name
//   note_tags  one row per (card, label) pair: note_id, tag_id
// The second table is what lets one card have many tags AND one tag have many cards. A plain
// "tag" column on notes could only hold one. Databases call this a many-to-many relationship.
//
// A tag exists only while at least one card uses it: removing it from its last card deletes it.
import { openDb, tx } from './db.js';
import { httpError } from './errors.js';
import { visible } from '../public/shared/tidy.js';
import { gone } from '../public/shared/messages.js';

/** Tidies a tag name typed by the user. Returns '' if nothing usable is left. */
export const cleanTag = (name) => visible(name).replace(/[,\s]+/g, ' ').trim().slice(0, 40);

export function listTags(db = openDb()) {
  return db.prepare(`SELECT t.id, t.name, COUNT(nt.note_id) AS count FROM tags t
    LEFT JOIN note_tags nt ON nt.tag_id = t.id GROUP BY t.id ORDER BY t.name COLLATE NOCASE`).all();
}

export function tagsOf(noteId, db = openDb()) {
  return db.prepare(`SELECT t.name FROM note_tags nt JOIN tags t ON t.id = nt.tag_id
    WHERE nt.note_id = ? ORDER BY t.name COLLATE NOCASE`).all(noteId).map((r) => r.name);
}

/** The id of the tag with this name (capitals do not matter), or null if there is none. */
export const tagIdOf = (name, db = openDb()) => db.prepare('SELECT id FROM tags WHERE name = ?').get(name)?.id ?? null;

/** Removes tags that no card carries any more. */
export const dropUnusedTags = (db) => db.exec('DELETE FROM tags WHERE id NOT IN (SELECT tag_id FROM note_tags)');

/** Replaces a note's tags with `names`, creating any tag that does not exist yet. Call inside a transaction. */
export function setNoteTags(noteId, names, db = openDb()) {
  const wanted = [...new Set((Array.isArray(names) ? names : []).map(cleanTag).filter(Boolean))];
  db.prepare('DELETE FROM note_tags WHERE note_id = ?').run(noteId);
  for (const name of wanted) {
    // tags.name is case-insensitive, so "Colours" joins an existing "colours" instead of duplicating it
    db.prepare('INSERT OR IGNORE INTO tags(name) VALUES(?)').run(name);
    db.prepare('INSERT OR IGNORE INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(noteId, tagIdOf(name, db));
  }
  dropUnusedTags(db);
}

/** Gives a note one more tag, keeping the ones it has. Call inside a transaction. */
export function addNoteTag(noteId, name, db = openDb()) {
  setNoteTags(noteId, [...tagsOf(noteId, db), name], db);
}

export function renameTag(id, name, db = openDb()) {
  name = cleanTag(name);
  if (!name) throw httpError(400, 'A tag needs a name.');
  const clash = db.prepare('SELECT id FROM tags WHERE name = ? AND id != ?').get(name, id);
  if (clash) throw httpError(409, 'Another tag already has that name.');
  const old = db.prepare('SELECT name FROM tags WHERE id = ?').get(id);
  if (!old) throw httpError(404, gone('tag'));
  // A word list puts its tag on every card it makes. Another tag taking that name would join the list's cards,
  // and two lists would share one tag. The list may have made no card yet, so its tag need not exist: ask the lists.
  const list = db.prepare('SELECT title FROM word_lists WHERE tag = ? COLLATE NOCASE AND tag != ? COLLATE NOCASE').get(name, old.name);
  if (list) throw httpError(409, `The word list ${list.title} uses that name for its cards. Choose another name.`);
  tx(db, () => {
    db.prepare('UPDATE tags SET name = ? WHERE id = ?').run(name, id);
    db.prepare('UPDATE suggestions SET tag = ? WHERE tag = ? COLLATE NOCASE').run(name, old.name); // waiting ideas follow the rename
    db.prepare('UPDATE word_lists SET tag = ? WHERE tag = ? COLLATE NOCASE').run(name, old.name);  // and so does a word list's tag
    db.prepare('UPDATE texts SET tag = ? WHERE tag = ? COLLATE NOCASE').run(name, old.name);       // and a text's; its title stays
  });
  return { id, name };
}

/**
 * Deletes the tag itself. The cards that carried it are kept; they just lose the label.
 * The tag of a word list you have fetched cannot be deleted: the list puts it on every card it
 * makes, so it would come straight back on the next new word, with the earlier cards left out.
 */
export function deleteTag(id, db = openDb()) {
  const list = db.prepare('SELECT l.title FROM word_lists l JOIN tags t ON t.name = l.tag COLLATE NOCASE WHERE t.id = ?').get(id);
  if (list) throw httpError(409, `This tag belongs to the word list ${list.title}. To delete it, remove the list on Discover first. You’ll keep its cards.`);
  tx(db, () => {
    db.prepare("UPDATE suggestions SET tag = '' WHERE tag = (SELECT name FROM tags WHERE id = ?) COLLATE NOCASE").run(id);
    db.prepare("UPDATE texts SET tag = '' WHERE tag = (SELECT name FROM tags WHERE id = ?) COLLATE NOCASE").run(id); // the text stays, without a tag to review it by
    db.prepare('DELETE FROM note_tags WHERE tag_id = ?').run(id);
    db.prepare('DELETE FROM tags WHERE id = ?').run(id);
  });
}
