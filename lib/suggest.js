// What to learn next.
//   offlineSuggestions(): pure dictionary logic, always available.
//   aiSuggestions():      semantic links (opposites, sets, slang), needs an API key; or, without one,
//   suggestionPrompt() gives a text to paste into any chatbot and pasteSuggestions() reads its answer.
// Both are ranked by the same idea: a good next word is common, and mostly made of characters
// you already know — ideally with exactly one new character ("one new thing at a time").
import { openDb, getSettings } from './db.js';
import { hanChars, autoPinyin, lookupWord, cardKey, pinyinFits } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { httpError } from './errors.js';
import { parseSuggestions, suggestPromptText, suggestWords } from './prompts.js';
import { opinionSection } from './opinions.js';

function novelty(hanzi, idx) {
  const chars = [...new Set(hanChars(hanzi))];
  const unknown = chars.filter((c) => !idx.byChar.has(c));
  return { known: chars.length - unknown.length, unknown, total: chars.length };
}

export function offlineSuggestions(limit = 24, db = openDb()) {
  const idx = deckIndex();
  // compared by characters only (cardKey), like everything else that asks "do I have this already?"
  const hidden = new Set(db.prepare("SELECT hanzi FROM suggestions WHERE status != 'new'").all().map((r) => cardKey(r.hanzi)));
  const allText = db.prepare('SELECT hanzi FROM notes').all().map((r) => cardKey(r.hanzi)).join('\n');
  const scored = [];
  for (const w of db.prepare('SELECT simp, level, freq, pinyin, meaning FROM ref.hsk WHERE freq IS NOT NULL').all()) {
    if (idx.exact.has(w.simp) || hidden.has(w.simp)) continue;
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

/** What the AI is told: for the whole deck, around one card (focusNoteId), or to extend one tag (tagId). */
function requestFor({ focusNoteId = null, tagId = null }, db) {
  const notes = db.prepare('SELECT id, hanzi, english FROM notes ORDER BY id').all();
  if (!notes.length) throw httpError(400, 'Add a few cards first.');
  const focus = focusNoteId ? notes.find((n) => n.id === focusNoteId) : null;
  const { interests, suggestPrompt } = getSettings(db);
  let tag = null;
  if (tagId) {
    tag = { name: tagNameOf(tagId, db), cards: db.prepare(`
      SELECT n.hanzi, n.english FROM note_tags nt JOIN notes n ON n.id = nt.note_id
      WHERE nt.tag_id = ? ORDER BY n.id`).all(tagId) };
  }
  return {
    deck: notes.map((n) => ({ hanzi: n.hanzi, english: n.english })),
    exclude: db.prepare('SELECT hanzi FROM suggestions').all().map((r) => r.hanzi),
    focus: focus ? { hanzi: focus.hanzi, english: focus.english } : null, tag,
    interests: interests.trim(), instructions: suggestPrompt.trim(),
    opinions: opinionSection('suggestion', db), // which earlier suggestions you liked or not, and why
  };
}

function tagNameOf(tagId, db) {
  const row = db.prepare('SELECT name FROM tags WHERE id = ?').get(tagId);
  if (!row) throw httpError(404, 'That tag no longer exists.');
  return row.name;
}

/** Keeps the ideas that are new to you. Returns how many. */
function store(ideas, tag, db) {
  const have = new Set(db.prepare('SELECT hanzi FROM notes UNION SELECT hanzi FROM suggestions').all().map((r) => cardKey(r.hanzi)));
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
    let pinyin = s.pinyin.trim().toLowerCase();
    if (!pinyinFits(pinyin, hanzi)) pinyin = dict?.pinyin.length === n ? dict.pinyin.join(' ').toLowerCase() : autoPinyin(hanzi);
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
  if (!ideas) throw httpError(400, 'No suggestions found in that text. Copy the chatbot\'s whole answer and paste it again.');
  return { added: store(ideas, tagId ? tagNameOf(tagId, db) : '', db) };
}

export function dismissSuggestion(hanzi, db = openDb()) {
  if (typeof hanzi !== 'string' || !hanChars(hanzi).length) throw httpError(400, 'Nothing to dismiss.');
  db.prepare(`INSERT INTO suggestions(hanzi, source, status, created_at) VALUES(?, 'offline', 'dismissed', ?)
              ON CONFLICT(hanzi) DO UPDATE SET status = 'dismissed'`).run(hanzi, Date.now());
}
