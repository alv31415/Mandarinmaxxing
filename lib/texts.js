// Texts: a passage you want to know by heart (a poem, a song, a dialogue), learned line by line.
//
// A text is not a new kind of thing to review. Each of its lines is an ordinary note, with the
// ordinary cards, so everything else in the app (search, tags, breakdowns, the schedule) works on
// it unchanged. What a text adds is:
//   texts, text_lines   two small tables that remember the title and which note is line 1, 2, 3…
//   a tag               every line carries the title as a tag, so Review can be narrowed to the text
//   a "next" card       per line: you are shown the lines before it and recall this one. Knowing
//                       each line separately is not knowing the text; this card links them up.
//
// Limit: a note has at most one "next" card. A line that occurs twice (a refrain) is asked about
// once, with the lines before its first occurrence as the cue.
import { openDb, tx } from './db.js';
import { createNote, freeKey } from './notes.js';
import { autoPinyin, autoEnglish, segment, lookupWord, hanChars, cardKey, checkedPinyin } from './dictionary.js';
import { addNoteTag, cleanTag, dropUnusedTags, tagIdOf } from './tags.js';
import { translateLines } from './prompts.js';
import { aiState } from './ai.js';
import { httpError } from './errors.js';
import { ENTER_CHINESE, aiFailed, gone } from '../public/shared/messages.js';
import { linesOf } from '../public/shared/text-split.js';
import { tidyLine } from '../public/shared/tidy.js';

const MAX_TYPED = 300; // letters of a translation you typed that are kept
const tidy = (s) => (typeof s === 'string' ? tidyLine(s) : '');
const MAX_LINES = 200;
const CUE_LINES = 2; // how many earlier lines a "next" card shows

/** Words in these lines that are in the dictionary but not in the deck, in order of first appearance. */
function missingWords(lines, db) {
  const have = new Set(db.prepare('SELECT card_key FROM notes').all().map((n) => n.card_key));
  const seen = new Map();
  for (const line of lines) {
    for (const part of segment(line)) {
      if (!part.han || have.has(part.text)) continue;
      const known = seen.get(part.text);
      if (known) { known.count++; continue; }
      const entry = lookupWord(part.text);
      if (!entry?.gloss) continue; // a name or a character the dictionary cannot explain
      seen.set(part.text, { text: part.text, pinyin: entry.pinyin.join(' '), gloss: entry.gloss, count: 1 });
    }
  }
  return [...seen.values()];
}

/**
 * What saving this text would create, without saving anything: each line with pinyin and English
 * filled in, and whether it is already one of your cards.
 * `ai` true asks the AI to translate (one request for the whole text); otherwise, or if the AI is
 * unavailable, the dictionary's pinyin and word-by-word gloss are used.
 * `typed`: the translations you typed in an earlier preview, one per line ('' where you typed none).
 * They are kept. The AI is shown them: it leaves the right ones as they are and corrects the others.
 * A line of yours comes back with `yours` (what you typed) and, after the AI saw it, `verdict`
 * ('kept' or 'changed') and for a changed one `why`.
 */
export async function previewText({ title = '', text = '', ai = false, typed = [] } = {}, { ask = translateLines, db = openDb() } = {}) {
  const raw = linesOf(text);
  if (!raw.length) throw httpError(400, ENTER_CHINESE);
  if (raw.length > MAX_LINES) throw httpError(400, `That is ${raw.length} lines; a text can have at most ${MAX_LINES}.`);
  const existing = db.prepare('SELECT id, pinyin, english FROM notes WHERE card_key = ?');
  const lines = raw.map((hanzi) => {
    const note = existing.get(cardKey(hanzi));
    if (note) return { hanzi, pinyin: note.pinyin, english: note.english, noteId: note.id, guessed: false };
    return { hanzi, pinyin: autoPinyin(hanzi), english: autoEnglish(hanzi).english, noteId: null, guessed: true };
  });
  // What you typed yourself stands, whatever else happens below: with no AI, or if the AI fails,
  // the line shows your wording. (`yours` also tells the page which lines these are.)
  const mine = lines.map((line, i) => (line.noteId ? '' : tidy(Array.isArray(typed) ? typed[i] : '').slice(0, MAX_TYPED)));
  lines.forEach((line, i) => {
    if (mine[i]) Object.assign(line, { english: mine[i], guessed: false, yours: mine[i] });
  });
  let aiError = null;
  if (ai) {
    const res = await ask(String(title), raw, mine);
    if (!res.ok) aiError = res.reason;
    else if (res.data.lines.length !== lines.length) { console.error('The AI returned a different number of lines.'); aiError = aiFailed(aiState().aiName); }
    else {
      lines.forEach((line, i) => {
        if (line.noteId) return; // your own card's wording wins
        const { pinyin, english, changed } = res.data.lines[i];
        line.pinyin = checkedPinyin(pinyin, line.hanzi, () => line.pinyin); // the AI's if it fits, otherwise the dictionary's, which the line has
        if (!english.trim()) return;
        line.english = english.trim();
        line.guessed = false;
        if (!mine[i]) return;
        // The AI was shown your translation. It either left it alone or replaced it; which of the
        // two is said on the line, with its reason, so that nothing of yours changes unseen.
        line.verdict = tidy(english) === mine[i] ? 'kept' : 'changed';
        if (line.verdict === 'kept') line.english = mine[i];
        else line.why = tidy(changed).slice(0, 200);
      });
    }
  }
  return { lines, missing: missingWords(raw, db), aiError };
}

/**
 * Saves a text: one note per line (an existing card with the same characters is reused), the
 * title as a tag on each, and a "next" card for each.  lines: [{ hanzi, pinyin, english, guessed }]
 * Notes are created in order, which is also the order new cards are introduced in, so the text
 * is learned from its first line onwards.
 */
export function createText({ title, lines } = {}, db = openDb()) {
  const name = cleanTag(title);
  if (!name) throw httpError(400, 'Give the text a title.');
  if (!Array.isArray(lines) || !lines.length) throw httpError(400, 'The text has no lines.');
  if (lines.length > MAX_LINES) throw httpError(400, `A text can have at most ${MAX_LINES} lines.`);
  for (const line of lines) {
    if (!line || typeof line.hanzi !== 'string' || !hanChars(line.hanzi).length) throw httpError(400, 'Every line needs some Chinese.');
  }
  return tx(db, () => {
    const now = Date.now();
    const textId = Number(db.prepare('INSERT INTO texts(title, tag, created_at) VALUES(?, ?, ?)').run(name, name, now).lastInsertRowid);
    const find = db.prepare('SELECT id FROM notes WHERE card_key = ?');
    const place = db.prepare('INSERT INTO text_lines(text_id, position, note_id) VALUES(?, ?, ?)');
    const link = db.prepare("INSERT OR IGNORE INTO cards(note_id, direction, due) VALUES(?, 'next', ?)");
    let created = 0;
    lines.forEach((line, i) => {
      let noteId = find.get(cardKey(line.hanzi))?.id;
      if (noteId) addNoteTag(noteId, name, db);
      else {
        // A translation nobody wrote is flagged for checking, as for any card: an empty one (filled
        // from the dictionary by createNote), and one the page says is still the dictionary's
        // word-by-word guess (`guessed`). Without the flag a guess would look like a finished translation.
        noteId = createNote({ hanzi: line.hanzi, pinyin: line.pinyin, english: line.english, needsCheck: line.guessed === true, tags: [name], source: 'text' }, db);
        created++;
      }
      place.run(textId, i, noteId);
      link.run(noteId, now);
    });
    return { id: textId, created };
  });
}

/** Every text, newest first, with how many of its lines you can already continue from memory. */
export function listTexts(db = openDb()) {
  return db.prepare(`
    SELECT t.id, t.title, t.created_at, COUNT(l.note_id) AS lines,
           COALESCE(SUM((SELECT c.state = 2 FROM cards c WHERE c.note_id = l.note_id AND c.direction = 'next')), 0) AS linked
    FROM texts t LEFT JOIN text_lines l ON l.text_id = t.id
    GROUP BY t.id ORDER BY t.created_at DESC, t.id DESC`).all();
}

const linesOfText = (textId, db) => db.prepare(`
  SELECT l.note_id, n.hanzi, n.pinyin, n.english, n.needs_check,
         (SELECT c.state FROM cards c WHERE c.note_id = l.note_id AND c.direction = 'next') AS next_state
  FROM text_lines l JOIN notes n ON n.id = l.note_id WHERE l.text_id = ? ORDER BY l.position`).all(textId);

/** One text with its lines in order, the words in it you have no card for, and its tag (to review just this text). */
export function getText(id, db = openDb()) {
  const found = db.prepare('SELECT id, title, tag, created_at FROM texts WHERE id = ?').get(id);
  if (!found) return null;
  // The tag is looked up by the name the text keeps for it (texts.tag), which follows a rename of
  // the tag; the title does not change. '' once the tag has been deleted.
  const lines = linesOfText(id, db);
  return { ...found, lines, missing: missingWords(lines.map((l) => l.hanzi), db), tagId: found.tag ? tagIdOf(found.tag, db) : null };
}

/**
 * Deletes a text. Its "next" cards go with it, since they have no meaning without the text.
 * The line cards stay unless `cards` is true; then the lines this text created are deleted too,
 * except any that another text also uses. Cards you had before the text are never deleted.
 */
export function deleteText(id, { cards = false } = {}, db = openDb()) {
  if (!db.prepare('SELECT 1 FROM texts WHERE id = ?').get(id)) throw httpError(404, gone('text'));
  tx(db, () => {
    const notes = db.prepare('SELECT DISTINCT note_id FROM text_lines WHERE text_id = ?').all(id).map((r) => r.note_id);
    const { tag } = db.prepare('SELECT tag FROM texts WHERE id = ?').get(id);
    db.prepare('DELETE FROM texts WHERE id = ?').run(id); // its text_lines rows go with it (ON DELETE CASCADE)
    // Kept cards keep the title as their tag, so they stay together as a group. When the cards
    // go, the tag comes off the ones that survive (cards you had before the text).
    const untag = db.prepare('DELETE FROM note_tags WHERE note_id = ? AND tag_id = (SELECT id FROM tags WHERE name = ?)');
    const elsewhere = db.prepare('SELECT 1 FROM text_lines WHERE note_id = ?');
    for (const noteId of notes) {
      if (elsewhere.get(noteId)) continue;
      db.prepare("DELETE FROM cards WHERE note_id = ? AND direction = 'next'").run(noteId);
      if (!cards) continue;
      untag.run(noteId, tag);
      const gone = db.prepare("DELETE FROM notes WHERE id = ? AND source = 'text' RETURNING card_key").get(noteId);
      if (gone) freeKey(gone.card_key, db); // an old look-alike of that card, if there is one, takes the key over (lib/notes.js)
    }
    dropUnusedTags(db);
  });
}

/**
 * What a "next" card shows as its question: the text's title, where the line sits, and the
 * one or two lines before it. Null if the note is not a line of any text.
 *
 * After a refrain those lines are not enough: a refrain ends the same way each time, and a different
 * verse follows it. When the same lines come before another line somewhere else in the text, `since`
 * is the last line before them that the text has only once, which tells the two places apart. It is
 * null when the lines before are enough, or when there is no such line; `since.skipped` counts the
 * lines left out between it and the lines shown.
 */
export function cueFor(noteId, db = openDb()) {
  const at = db.prepare(`SELECT l.text_id, l.position, t.title FROM text_lines l JOIN texts t ON t.id = l.text_id
    WHERE l.note_id = ? ORDER BY l.text_id, l.position LIMIT 1`).get(noteId);
  if (!at) return null;
  const all = db.prepare(`SELECT l.note_id AS id, l.position, n.hanzi, n.pinyin FROM text_lines l JOIN notes n ON n.id = l.note_id
    WHERE l.text_id = ? ORDER BY l.position`).all(at.text_id);
  const here = all.findIndex((l) => l.position === at.position); // its place in the list, not `position`: deleting a line's card leaves a gap in the positions
  const from = Math.max(0, here - CUE_LINES), before = all.slice(from, here);
  // is `end` a place in the text with these same lines right before it?
  const sameBefore = (end) => before.length > 0 && end >= before.length && before.every((l, k) => all[end - before.length + k].id === l.id);
  const elsewhere = all.some((l, end) => end !== here && l.id !== noteId && sameBefore(end));
  const once = (l) => all.filter((o) => o.id === l.id).length === 1;
  const line = (l) => (l ? { hanzi: l.hanzi, pinyin: l.pinyin } : null);
  const sinceAt = elsewhere ? all.slice(0, from).findLastIndex(once) : -1;
  // `skipped`: how many lines lie between it and the lines shown, so the page can mark the gap
  const since = sinceAt < 0 ? null : { ...line(all[sinceAt]), skipped: from - sinceAt - 1 };
  return { textId: at.text_id, title: at.title, line: here + 1, of: all.length, since, before: before.map(line) };
}
