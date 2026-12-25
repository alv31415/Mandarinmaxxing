// What you think of what the AI writes, and how the AI gets to know.
//
// A thumb up or down, with the reason in your words, on four things the AI writes to your taste:
//   suggestion   a word it suggested on the Discover page
//   example      the example sentences it wrote for a card
//   why          its sentence on why a character or word is built as it is
//   sentence     its account of how a sentence works
// (Pinyin, translations and the word split are not here: those are right or wrong, and a wrong one
// is fixed by editing the card.)
//
// The most recent opinions of a kind are added to the request the next time the AI writes that kind
// of thing, so it writes more of what worked and less of what did not. The list is short on
// purpose: every line is read, and paid for, on every request.
//
// They never change an answer that is already saved. A saved answer is found again by the question
// that was asked (see askJson in lib/ai.js), and the opinions are sent beside the question, not as
// part of it. So a new opinion does not make the app ask again about everything it had answers for.
// The one exception is asked for by you: "Write it again" replaces the saved answer of that one item
// (and the one it replaced can be put back: see undoRewrite in lib/ai.js).
import { openDb } from './db.js';
import { httpError } from './errors.js';

export const KINDS = ['suggestion', 'example', 'why', 'sentence'];
const PER_GROUP = 8; // how many liked and how many disliked ones of a kind are told to the AI
const cut = (text, max) => { const t = String(text ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? t.slice(0, max - 1) + '…' : t; };

/** Saves an opinion: { kind, verdict: 1 | -1, reason, text, context }. A new opinion on the same thing replaces the previous one. */
export function addOpinion(o, db = openDb()) {
  const kind = KINDS.includes(o?.kind) ? o.kind : null;
  const verdict = o?.verdict === 1 || o?.verdict === -1 ? o.verdict : null;
  const text = cut(o?.text, 1200);
  if (!kind || !verdict || !text) throw httpError(400, 'Say what you are judging and whether it helped.');
  db.prepare('DELETE FROM opinions WHERE kind = ? AND text = ?').run(kind, text);
  const { lastInsertRowid } = db.prepare('INSERT INTO opinions(kind, verdict, reason, text, context, created_at) VALUES(?, ?, ?, ?, ?, ?)')
    .run(kind, verdict, cut(o.reason, 500), text, cut(o.context, 300), Date.now());
  return db.prepare('SELECT * FROM opinions WHERE id = ?').get(Number(lastInsertRowid));
}

/** Every opinion, newest first. */
export const listOpinions = (db = openDb()) => db.prepare('SELECT * FROM opinions ORDER BY id DESC').all();

export function removeOpinion(id, db = openDb()) {
  db.prepare('DELETE FROM opinions WHERE id = ?').run(id);
  return { ok: true };
}

/** Your opinion on this exact text, or null. */
export const opinionOn = (kind, text, db = openDb()) =>
  db.prepare('SELECT * FROM opinions WHERE kind = ? AND text = ? ORDER BY id DESC LIMIT 1').get(kind, cut(text, 1200)) ?? null;

const WHAT = { suggestion: 'suggestions', example: 'example sentences', why: 'explanations of how a character or word is built', sentence: 'explanations of a sentence' };

/**
 * The paragraph added to a request of this kind: your most recent opinions, liked and disliked
 * apart, each with its reason. '' when you have given none.
 */
export function opinionSection(kind, db = openDb()) {
  const pick = (verdict) => db.prepare('SELECT * FROM opinions WHERE kind = ? AND verdict = ? ORDER BY id DESC LIMIT ?').all(kind, verdict, PER_GROUP);
  const line = (o) => `- "${cut(o.text, 280)}"${o.context ? ` (for: ${cut(o.context, 120)})` : ''}${o.reason ? ` — Their reason: ${o.reason}` : ''}`;
  const groups = [['Liked (more like these)', pick(1)], ['Did not like (avoid what they criticise)', pick(-1)]].filter(([, rows]) => rows.length);
  if (!groups.length) return '';
  return `WHAT THE LEARNER THOUGHT OF EARLIER ${WHAT[kind].toUpperCase()}\nThese are the learner's own verdicts on ${WHAT[kind]} written for them before, newest first. Take them seriously: they are this learner's taste. Learn from the reasons and do not copy the examples.\n`
    + groups.map(([title, rows]) => `${title}:\n${rows.map(line).join('\n')}`).join('\n');
}

/** What the AI is told for each kind you have opinions on, as it is sent: [{ kind, text }]. For Settings. */
export const opinionsTold = (db = openDb()) => KINDS.map((kind) => ({ kind, text: opinionSection(kind, db) })).filter((t) => t.text);

/**
 * What is sent beside the question for this kind of request: the opinions above and, when you asked
 * for something to be written again (`rewrite` is the text you have now), that text with what you
 * said of it.
 */
export function opinionsFor(kind, { rewrite = '' } = {}, db = openDb()) {
  const parts = [opinionSection(kind, db)];
  const current = cut(rewrite, 1200);
  if (current) {
    const said = opinionOn(kind, current, db);
    const verdict = !said ? 'They gave no opinion: they simply want another one.'
      : `${said.verdict > 0 ? 'It helped them' : 'It did NOT help them'}${said.reason ? `. Their reason: ${said.reason}` : ' (they did not say why)'}.`;
    parts.push(`THE LEARNER ASKED FOR THIS TO BE WRITTEN AGAIN\nWhat they have now: "${current}"\n${verdict}\nWrite a different one. If they said what is wrong, fix exactly that; if they said what they like, keep it. Do not repeat what they have now or a slight variation of it. Everything else in your instructions still holds.`);
  }
  return parts.filter(Boolean).join('\n\n');
}
