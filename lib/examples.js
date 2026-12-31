// Words in context: sentences that use a card's word, shown on its answer side.
// A word learned alone is recognised alone. Seeing it inside sentences is what teaches how it is
// used, and how its meaning shifts with what is around it (打 in 打电话 "make a call", 打球 "play ball").
//
// Examples come from two places:
//   your own deck   any longer card containing the word, including the lines of a text you are
//                   memorising. Nothing is stored for these: they are found when asked for.
//   the AI          on request, a few sentences built mostly from words you already have. These
//                   are saved in the `examples` table, so each word is paid for once. They are
//                   listed first.
//
// A card that is a sentence already (isSentence in public/shared/limits.js: more than six
// characters) is not sent to the AI: a sentence containing your whole sentence teaches little.
// It still shows what is found by itself, which for a sentence is a line of a text that holds it.
import { openDb, tx } from './db.js';
import { checkedPinyin, cardKey } from './dictionary.js';
import { exampleSentences } from './prompts.js';
import { aiState } from './ai.js';
import { httpError } from './errors.js';
import { aiFailed, gone } from '../public/shared/messages.js';
import { opinionSection } from './opinions.js';
import { isSentence, REVIEW_SHOWS } from '../public/shared/limits.js';

const FROM_DECK = 4;      // at most this many examples taken from your own cards
const DECK_SAMPLE = 150;  // how many of your cards the AI is shown to pick familiar words from

/**
 * "Does this sentence contain the card's word?", for one card. A card like 不…了 is a pattern in
 * two pieces: each piece must be there, in order.
 */
function wordOf(hanzi) {
  const pieces = hanzi.split(/[^\p{Script=Han}]+/u).filter(Boolean);
  return (sentence) => {
    const text = cardKey(sentence);
    let from = 0;
    return pieces.length > 0 && pieces.every((piece) => { const at = text.indexOf(piece, from); from = at + piece.length; return at >= 0; });
  };
}

/**
 * The examples for one note: the saved ones from the AI first, then those from your deck, shortest first.
 * The AI's come first because a review shows only the first few (REVIEW_SHOWS, in public/shared/limits.js): sentences you asked
 * and paid for must not be pushed out of sight by cards that happen to contain the word.
 *
 * A saved sentence is shown only while it still contains the card's word. Change a card's characters
 * to another word and the sentences written for the old one no longer belong under it. They are
 * hidden, not deleted, so correcting a typo and changing it back loses nothing.
 */
export function examplesFor(noteId, db = openDb()) {
  const note = db.prepare('SELECT hanzi, card_key FROM notes WHERE id = ?').get(noteId);
  if (!note) return [];
  const hasWord = wordOf(note.hanzi);
  const saved = db.prepare('SELECT hanzi, pinyin, english, sense FROM examples WHERE note_id = ? ORDER BY id').all(noteId)
    .filter((e) => hasWord(e.hanzi))
    .map((e) => ({ ...e, noteId: null, title: null, source: 'ai' }));
  const written = new Set(saved.map((e) => cardKey(e.hanzi)));
  const own = db.prepare(`
    SELECT n.id AS noteId, n.hanzi, n.pinyin, n.english,
           (SELECT t.title FROM text_lines l JOIN texts t ON t.id = l.text_id WHERE l.note_id = n.id LIMIT 1) AS title
    FROM notes n
    WHERE n.id != :id AND length(n.card_key) > length(:key) AND instr(n.card_key, :key) > 0
    ORDER BY length(n.card_key), n.id LIMIT :limit`).all({ id: noteId, key: note.card_key, limit: FROM_DECK + written.size })
    .filter((e) => !written.has(cardKey(e.hanzi))) // one of the AI's sentences that you made a card of comes once
    .slice(0, FROM_DECK)
    .map((e) => ({ ...e, sense: '', source: e.title ? 'text' : 'card' }));
  return [...saved, ...own];
}

/**
 * Asks the AI for example sentences for one note and saves them, replacing the ones saved before
 * (asking again is how you get different ones). Returns { ok: true, examples } or { ok: false, reason }.
 */
export async function generateExamples(noteId, { ask = exampleSentences, db = openDb() } = {}) {
  const note = db.prepare('SELECT hanzi, pinyin, english, card_key FROM notes WHERE id = ?').get(noteId);
  if (!note) throw httpError(404, gone('card'));
  // The page offers no button for a sentence; this is the check itself, for a request made any other way.
  if (isSentence(note.hanzi)) throw httpError(409, 'This card is a sentence already. Examples are for words and short phrases.');
  // The words the AI is asked to build its sentences from: short cards only (words, not whole lines).
  // First the ones you have studied, newest first: those you know. Then, if there is room, cards
  // you made or brought in yourself and have not studied yet. Never a card that a word list or a
  // text made and you have not studied: it is in the deck only because the list put it there, and
  // a sentence built from it would be made of words you have never seen.
  const deck = db.prepare(`
    SELECT n.hanzi, EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0) AS studied
    FROM notes n
    WHERE n.id != ? AND length(n.card_key) <= 4 AND (studied OR n.source NOT IN ('list', 'text'))
    ORDER BY studied DESC, n.created_at DESC, n.id DESC LIMIT ?`).all(noteId, DECK_SAMPLE).map((n) => n.hanzi);
  const hasWord = wordOf(note.hanzi);
  const res = await ask({ word: note.hanzi, pinyin: note.pinyin, english: note.english, deck, opinions: opinionSection('example', db) });
  if (!res.ok) return res;
  const usable = res.data.examples
    .map((e) => ({ hanzi: e.hanzi.trim(), pinyin: e.pinyin, english: e.english.trim(), sense: e.sense.trim() }))
    .filter((e) => hasWord(e.hanzi) && e.english) // a sentence without the word is no example of it
    .map((e) => ({ ...e, pinyin: checkedPinyin(e.pinyin, e.hanzi) }));
  if (!usable.length) { console.error('The AI returned no usable example sentences.'); return { ok: false, reason: aiFailed(aiState().aiName) }; }
  tx(db, () => {
    db.prepare('DELETE FROM examples WHERE note_id = ?').run(noteId);
    const add = db.prepare('INSERT INTO examples(note_id, hanzi, pinyin, english, sense, created_at) VALUES(?, ?, ?, ?, ?, ?)');
    for (const e of usable) add.run(noteId, e.hanzi, e.pinyin, e.english, e.sense, Date.now());
  });
  return { ok: true, examples: examplesFor(noteId, db) };
}
