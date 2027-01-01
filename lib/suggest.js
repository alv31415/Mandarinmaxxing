// What to learn next.
//   offlineSuggestions(): pure dictionary logic, always available.
//   aiSuggestions():      semantic links (opposites, sets, slang), needs an API key; or, without one,
//   suggestionPrompt() gives a text to paste into any chatbot and pasteSuggestions() reads its answer.
// Both are ranked by the same idea: a good next word is common, and mostly made of characters
// you already know — ideally with exactly one new character ("one new thing at a time").
import { openDb, getSettings } from './db.js';
import { hanChars, autoPinyin, lookupWord, cardKey, checkedPinyin } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { DAY } from './fsrs.js';
import { httpError } from './errors.js';
import { gone } from '../public/shared/messages.js';
import { parseSuggestions, suggestPromptText, suggestWords } from './prompts.js';
import { opinionSection } from './opinions.js';

function novelty(hanzi, idx) {
  const chars = [...new Set(hanChars(hanzi))];
  const unknown = chars.filter((c) => !idx.byChar.has(c));
  return { known: chars.length - unknown.length, unknown, total: chars.length };
}

export function offlineSuggestions(limit = 24, db = openDb()) {
  const idx = deckIndex();
  // compared without punctuation (cardKey), like everything else that asks "do I have this already?"
  const hidden = new Set(db.prepare("SELECT hanzi FROM suggestions WHERE status != 'new'").all().map((r) => cardKey(r.hanzi)));
  const allText = db.prepare('SELECT hanzi FROM notes').all().map((r) => cardKey(r.hanzi)).join('\n');
  // a word of a list you fetched arrives as a card by itself (lib/wordlists.js): no need to suggest it
  const inLists = new Set(db.prepare('SELECT key FROM list_words').all().map((r) => r.key));
  const scored = [];
  for (const w of db.prepare('SELECT simp, level, freq, pinyin, meaning FROM ref.hsk WHERE freq IS NOT NULL').all()) {
    if (idx.exact.has(w.simp) || hidden.has(w.simp) || inLists.has(w.simp)) continue;
    if (allText.includes(w.simp)) continue;                    // already inside one of your phrases
    const nv = novelty(w.simp, idx);
    if (nv.total < 2) continue;                              // single characters you meet inside phrases anyway
    if (nv.known === 0 || nv.unknown.length > 1) continue;
    const commonness = 1 / Math.log2(2 + w.freq / 150);      // 1.0 for the most frequent words, falling slowly
    const anchor = hanChars(w.simp).find((c) => idx.byChar.has(c));
    scored.push({ w, nv, anchor, score: commonness });
  }
  scored.sort((a, b) => b.score - a.score);
  // Two lists — words with exactly one new character (the sweet spot) and words made only of
  // known characters — interleaved, so each batch teaches something new without being all new.
  const perAnchor = new Map();
  const take = (wantNew) => {
    const picked = [];
    for (const s of scored) {
      if ((s.nv.unknown.length === 1) !== wantNew) continue;
      const n = perAnchor.get(s.anchor) || 0;
      if (n >= 2) continue;                                  // at most two ideas hanging off one known character
      perAnchor.set(s.anchor, n + 1);
      picked.push(s);
      if (picked.length >= Math.ceil(limit / 2)) break;
    }
    return picked;
  };
  const withNew = take(true), allKnown = take(false), out = [];
  for (let i = 0; i < Math.max(withNew.length, allKnown.length); i++) for (const s of [withNew[i], allKnown[i]]) {
    if (!s) continue;
    const from = idx.byChar.get(s.anchor).map((n) => n.hanzi).sort((a, b) => a.length - b.length)[0];
    out.push({
      hanzi: s.w.simp, pinyin: (s.w.pinyin || autoPinyin(s.w.simp)).toLowerCase(), english: s.w.meaning,
      relation: '', related_to: from,
      reason: s.nv.unknown.length
        ? `Reuses ${s.anchor} from ${from}; the only new character is ${s.nv.unknown[0]}.`
        : `Built entirely from characters you have seen (${s.anchor} is in ${from}).`,
      source: 'offline', level: s.w.level, newChars: s.nv.unknown,
    });
  }
  return out;
}

export function storedSuggestions(db = openDb()) {
  const idx = deckIndex();
  return db.prepare("SELECT * FROM suggestions WHERE status = 'new' AND source = 'ai' ORDER BY id DESC").all()
    .map((s) => ({ ...s, newChars: novelty(s.hanzi, idx).unknown }));
}

// ---------- which cards the AI is shown ----------
// Not the whole deck: at a few thousand cards that is tens of thousands of tokens on every click,
// and more text than many chatbots accept. The AI needs the deck for two things only: to see what
// you collect and at what level, and to have cards to hang its ideas on. A selection does both.
// (Leaving out what you already have needs no AI: store() below drops those.)
const DECK_BUDGET = 150;      // cards sent with one request
const RECENT_DAYS = 30;       // "added lately" …
const RECENT_MAX = 50;        // … and how many of those go first, so one big import cannot fill the budget
const NEIGHBOURS_MAX = 40;    // around a focus card: cards sharing a character with it
const LEVEL_SAMPLE = 30;      // with a tag: at least this many cards from outside it, to show your level
const EXCLUDED_MAX = 200;     // earlier ideas the AI is told not to repeat

/**
 * Picks the cards to send, at most `budget`. In this order, until the budget is full:
 *   1. with a focus card: that card and the cards sharing a character with it
 *   2. your own cards added in the last month, newest first: the best sign of what you want now
 *   3. your own cards you have studied, then 4. your other own cards, then 5. list cards and lines of texts you have studied
 * "Your own" is every card that did not come from a word list or a text. A list card says nothing
 * about your taste (HSK 1 is the same for everyone), a line of a poem is a sentence and not a word
 * you collected, and one you have not studied yet is not something you know. So those are never
 * sent before you have studied them: the AI is given the name of the list instead.
 *
 * Inside 3, 4 and 5, when not all of a group fits, its cards are taken two ways in turn:
 *   - the least explored one: a card that shares characters with few other cards, and that few
 *     earlier suggestions were hung on. This pulls ideas towards the corners of the deck nothing
 *     has grown from yet, and it shifts by itself as suggestions pile up around a card;
 *   - one drawn at random, so the selection also looks like the deck as a whole, and two requests
 *     in a row do not show the AI exactly the same cards.
 * `skip` holds ids to leave out (the cards of the tag, which are sent separately). `random` can
 * be replaced in tests, to make the draw predictable.
 */
export function deckSelection({ focusNoteId = null, budget = DECK_BUDGET, skip = new Set(), now = Date.now(), random = Math.random } = {}, db = openDb()) {
  const notes = db.prepare(`
    SELECT n.id, n.hanzi, n.english, n.source NOT IN ('list', 'text') AS own, n.created_at,
           EXISTS (SELECT 1 FROM cards c WHERE c.note_id = n.id AND c.state != 0) AS studied
    FROM notes n ORDER BY n.id`).all();
  // character -> the cards containing it, to count how many other cards each card touches
  const byChar = new Map();
  for (const n of notes) {
    n.chars = [...new Set(hanChars(n.hanzi))];
    for (const c of n.chars) { if (!byChar.has(c)) byChar.set(c, []); byChar.get(c).push(n); }
  }
  const neighbours = (n) => new Set(n.chars.flatMap((c) => byChar.get(c)).filter((other) => other !== n));
  const hung = new Map(); // card -> how many earlier suggestions name it as what they relate to
  for (const { related_to } of db.prepare("SELECT related_to FROM suggestions WHERE related_to != ''").all()) {
    const key = cardKey(related_to);
    hung.set(key, (hung.get(key) || 0) + 1);
  }
  const explored = new Map(notes.map((n) => [n, neighbours(n).size + 3 * (hung.get(cardKey(n.hanzi)) || 0)]));
  /** The group's cards in the order they are taken: least explored, random, least explored, random, … */
  const inTurns = (group) => {
    const corners = [...group].sort((a, b) => explored.get(a) - explored.get(b) || b.id - a.id);
    const drawn = [...group];
    for (let i = drawn.length - 1; i > 0; i--) { // a shuffle: each card swaps places with a random earlier one
      const j = Math.floor(random() * (i + 1));
      [drawn[i], drawn[j]] = [drawn[j], drawn[i]];
    }
    return corners.flatMap((card, i) => [card, drawn[i]]); // a card met twice is only counted once (the Set below)
  };

  const focus = focusNoteId ? notes.find((n) => n.id === focusNoteId) : null;
  const around = focus ? [focus, ...[...neighbours(focus)].sort((a, b) => b.id - a.id).slice(0, NEIGHBOURS_MAX)] : [];
  const recent = notes.filter((n) => n.own && n.created_at >= now - RECENT_DAYS * DAY).reverse().slice(0, RECENT_MAX);
  const groups = [
    around, recent,
    inTurns(notes.filter((n) => n.own && n.studied)),
    inTurns(notes.filter((n) => n.own && !n.studied)),
    inTurns(notes.filter((n) => !n.own && n.studied)),
  ];
  const picked = new Set();
  for (const n of groups.flat()) {
    if (picked.size >= budget) break;
    if (!skip.has(n.id)) picked.add(n);
  }
  return {
    cards: [...picked].sort((a, b) => a.id - b.id).map((n) => ({ hanzi: n.hanzi, english: n.english })),
    total: notes.length, focus,
  };
}

/** What the AI is told: for the whole deck, around one card (focusNoteId), or to extend one tag (tagId). */
function requestFor({ focusNoteId = null, tagId = null }, db) {
  if (!db.prepare('SELECT 1 FROM notes LIMIT 1').get()) throw httpError(400, 'Add a few cards first.');
  const { interests, suggestPrompt } = getSettings(db);
  let tag = null, skip = new Set(), budget = DECK_BUDGET;
  if (tagId) {
    // the tag's cards, newest first if there are more than the budget (a word list's tag can hold hundreds)
    const cards = db.prepare(`
      SELECT n.id, n.hanzi, n.english FROM note_tags nt JOIN notes n ON n.id = nt.note_id
      WHERE nt.tag_id = ? ORDER BY n.id DESC LIMIT ?`).all(tagId, DECK_BUDGET).reverse();
    tag = { name: tagNameOf(tagId, db), cards: cards.map((n) => ({ hanzi: n.hanzi, english: n.english })) };
    skip = new Set(cards.map((n) => n.id));
    budget = Math.max(LEVEL_SAMPLE, DECK_BUDGET - cards.length);
  }
  const { cards: deck, total, focus } = deckSelection({ focusNoteId, budget, skip }, db);
  return {
    deck, total,
    // Ideas still waiting on the Discover page and ones you dismissed. Not the ones you added: those are cards.
    exclude: db.prepare("SELECT hanzi FROM suggestions WHERE status != 'added' ORDER BY id DESC LIMIT ?").all(EXCLUDED_MAX).map((r) => r.hanzi),
    // The ready-made lists you have, by name: every word of them reaches you anyway. Not when the request is to grow that very list's tag.
    // A list from a link is left out: its name is yours, it tells the AI nothing about which words it holds, and it is not the AI company's to know.
    lists: db.prepare("SELECT title, tag FROM word_lists WHERE url = '' ORDER BY added_at").all().filter((l) => l.tag !== tag?.name).map((l) => l.title),
    focus: focus ? { hanzi: focus.hanzi, english: focus.english } : null, tag,
    interests: interests.trim(), instructions: suggestPrompt.trim(),
    opinions: opinionSection('suggestion', db), // which earlier suggestions you liked or not, and why
  };
}

function tagNameOf(tagId, db) {
  const row = db.prepare('SELECT name FROM tags WHERE id = ?').get(tagId);
  if (!row) throw httpError(404, gone('tag'));
  return row.name;
}

/** Keeps the ideas that are new to you. Returns how many. */
function store(ideas, tag, db) {
  // What you have, what was suggested before, and the words of your lists, which arrive by themselves.
  // The AI is shown only part of the deck, so this is where "not something you already have" is enforced.
  const have = new Set(db.prepare('SELECT hanzi FROM notes UNION SELECT hanzi FROM suggestions UNION SELECT key FROM list_words').all().map((r) => cardKey(r.hanzi)));
  const ins = db.prepare(`INSERT OR IGNORE INTO suggestions(hanzi, pinyin, english, relation, related_to, reason, source, tag, created_at)
                          VALUES(?, ?, ?, ?, ?, ?, 'ai', ?, ?)`);
  let added = 0;
  for (const s of ideas) {
    const hanzi = hanChars(s.hanzi).join('');
    if (!hanzi || have.has(hanzi)) continue; // already known or already suggested
    have.add(hanzi);
    // Keep the model's pinyin unless it has the wrong number of syllables; then use the dictionary's.
    const n = [...hanzi].length;
    const dict = n > 1 ? lookupWord(hanzi) : null;
    const pinyin = checkedPinyin(s.pinyin, hanzi, () => (dict?.pinyin.length === n ? dict.pinyin.join(' ').toLowerCase() : autoPinyin(hanzi)));
    ins.run(hanzi, pinyin, s.english.trim(), s.relation, s.related_to.trim(), s.reason.trim(), tag, Date.now());
    added++;
  }
  return added;
}

/** Asks the AI for ideas. */
export async function aiSuggestions({ focusNoteId = null, tagId = null, ask = suggestWords } = {}, db = openDb()) {
  const request = requestFor({ focusNoteId, tagId }, db);
  const res = await ask(request);
  return res.ok ? { ok: true, added: store(res.data.suggestions, request.tag?.name ?? '', db) } : res;
}

/** The same request as a text to paste into any chatbot, for use without an API key. */
export const suggestionPrompt = (target = {}, db = openDb()) => suggestPromptText(requestFor(target, db));

/** Takes the chatbot's answer, pasted back. */
export function pasteSuggestions(text, { tagId = null } = {}, db = openDb()) {
  const ideas = parseSuggestions(text);
  if (!ideas) throw httpError(400, 'No suggestions found. Make sure you copied the chatbot’s whole answer.');
  return { added: store(ideas, tagId ? tagNameOf(tagId, db) : '', db) };
}

export function dismissSuggestion(hanzi, db = openDb()) {
  if (typeof hanzi !== 'string' || !hanChars(hanzi).length) throw httpError(400, 'Nothing to dismiss.');
  db.prepare(`INSERT INTO suggestions(hanzi, source, status, created_at) VALUES(?, 'offline', 'dismissed', ?)
              ON CONFLICT(hanzi) DO UPDATE SET status = 'dismissed'`).run(hanzi, Date.now());
}
