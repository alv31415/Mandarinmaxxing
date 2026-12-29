// Words in context: sentences that use a card's word, shown on its answer side.
// A word learned alone is recognised alone. Seeing it inside sentences is what teaches how it is
// used, and how its meaning shifts with what is around it (打 in 打电话 "make a call", 打球 "play ball").
//
// Examples come from two places:
//   your own deck   any longer card containing the word, including the lines of a text you are
//                   memorising. Nothing is stored for these: they are found when asked for.
//   the AI          on request, a few sentences built mostly from words you already have. These
//                   are saved in the `examples` table, so each word is paid for once.
import { openDb, tx } from './db.js';
import { autoPinyin, pinyinFits, cardKey } from './dictionary.js';
import { exampleSentences } from './prompts.js';
import { httpError } from './errors.js';
import { opinionSection } from './opinions.js';

const FROM_DECK = 4;      // at most this many examples taken from your own cards
const DECK_SAMPLE = 150;  // how many of your cards the AI is shown to pick familiar words from

/** The examples for one note: from your deck first (shortest first), then the saved ones from the AI. */
export function examplesFor(noteId, db = openDb()) {
  const note = db.prepare('SELECT card_key FROM notes WHERE id = ?').get(noteId);
  if (!note) return [];
  const own = db.prepare(`
    SELECT n.id AS noteId, n.hanzi, n.pinyin, n.english,
           (SELECT t.title FROM text_lines l JOIN texts t ON t.id = l.text_id WHERE l.note_id = n.id LIMIT 1) AS title
    FROM notes n
    WHERE n.id != :id AND length(n.card_key) > length(:key) AND instr(n.card_key, :key) > 0
    ORDER BY length(n.card_key), n.id LIMIT :limit`).all({ id: noteId, key: note.card_key, limit: FROM_DECK })
    .map((e) => ({ ...e, sense: '', source: e.title ? 'text' : 'card' }));
  const saved = db.prepare('SELECT hanzi, pinyin, english, sense FROM examples WHERE note_id = ? ORDER BY id').all(noteId)
    .map((e) => ({ ...e, noteId: null, title: null, source: 'ai' }));
  return [...own, ...saved];
}

/**
 * Asks the AI for example sentences for one note and saves them, replacing the ones saved before
 * (asking again is how you get different ones). Returns { ok: true, examples } or { ok: false, reason }.
 */
export async function generateExamples(noteId, { ask = exampleSentences, db = openDb() } = {}) {
  const note = db.prepare('SELECT hanzi, pinyin, english, card_key FROM notes WHERE id = ?').get(noteId);
  if (!note) throw httpError(404, 'No such card.');
  // Short cards only (words, not whole lines), newest first: recent words are the ones worth rehearsing.
  const deck = db.prepare('SELECT hanzi FROM notes WHERE id != ? AND length(card_key) <= 4 ORDER BY created_at DESC, id DESC LIMIT ?')
    .all(noteId, DECK_SAMPLE).map((n) => n.hanzi);
  // Does a sentence contain the card's word? A card like 不…了 is a pattern in two pieces: each
  // piece must be there, in order.
  const pieces = note.hanzi.split(/[^\p{Script=Han}]+/u).filter(Boolean);
  const hasWord = (sentence) => {
    const text = cardKey(sentence);
    let from = 0;
    return pieces.every((piece) => { const at = text.indexOf(piece, from); from = at + piece.length; return at >= 0; });
  };
  const res = await ask({ word: note.hanzi, pinyin: note.pinyin, english: note.english, deck, opinions: opinionSection('example', db) });
  if (!res.ok) return res;
  const usable = res.data.examples
    .map((e) => ({ hanzi: e.hanzi.trim(), pinyin: e.pinyin.trim().toLowerCase(), english: e.english.trim(), sense: e.sense.trim() }))
    .filter((e) => hasWord(e.hanzi) && e.english) // a sentence without the word is no example of it
    .map((e) => ({ ...e, pinyin: pinyinFits(e.pinyin, e.hanzi) ? e.pinyin : autoPinyin(e.hanzi) }));
  if (!usable.length) return { ok: false, reason: 'The AI returned no usable sentences.' };
  tx(db, () => {
    db.prepare('DELETE FROM examples WHERE note_id = ?').run(noteId);
    const add = db.prepare('INSERT INTO examples(note_id, hanzi, pinyin, english, sense, created_at) VALUES(?, ?, ?, ?, ?, ?)');
    for (const e of usable) add.run(noteId, e.hanzi, e.pinyin, e.english, e.sense, Date.now());
  });
  return { ok: true, examples: examplesFor(noteId, db) };
}
