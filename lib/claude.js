// Optional Claude features: drafting translations/pinyin and semantic suggestions.
// Everything here is a bonus layer — if there is no API key, no network, or no credits,
// callers get { ok: false, reason } and fall back to the offline dictionary logic.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, rmSync, chmodSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { openDb, getSettings, ROOT } from './db.js';
import { httpError } from './errors.js';

// MANDARIN_ENV_FILE lets the tests write a key somewhere other than your real .env.
const envFile = process.env.MANDARIN_ENV_FILE || path.join(ROOT, '.env');
// The project's .env wins over any ANTHROPIC_API_KEY already exported in the shell, so the app
// always uses the key that was set up for it.
if (existsSync(envFile)) {
  const fromFile = parseEnv(readFileSync(envFile, 'utf8')).ANTHROPIC_API_KEY;
  if (fromFile && fromFile !== 'your-key-here') process.env.ANTHROPIC_API_KEY = fromFile; // not the placeholder from .env.example
}

// MANDARIN_NO_AI=1 switches Claude off for one run, whatever is in .env. The tests set it, and so
// does `npm run sandbox -- --no-ai`, so that trying things out can never spend credits.
// Read each time it is needed (not once at start-up) so it also works when set after this file loads.
// Only the exact value 1 counts: MANDARIN_NO_AI=0 or an empty value leaves Claude on.
const aiOff = () => process.env.MANDARIN_NO_AI === '1';

let _client, _sdk;
async function client() {
  if (aiOff()) return null;
  if (_client) return _client;
  if (!process.env.ANTHROPIC_API_KEY) return null;
  try { _sdk = (await import('@anthropic-ai/sdk')).default; } catch { return null; } // SDK not installed
  _client = new _sdk({ maxRetries: 1, timeout: 90_000 });
  return _client;
}
export const aiConfigured = () => !aiOff() && Boolean(process.env.ANTHROPIC_API_KEY);
/** True when MANDARIN_NO_AI=1 has switched Claude off for this run, key or no key. */
export const aiSwitchedOff = aiOff;
/** The end of the key in use, to show which one it is without showing it: "…aB3d". Null without a key. */
export const keyHint = () => (process.env.ANTHROPIC_API_KEY ? '…' + process.env.ANTHROPIC_API_KEY.slice(-4) : null);

/**
 * Saves the API key typed in Settings into .env and starts using it at once, with no restart.
 * An empty key removes it. Whatever else .env holds is kept. The file is made readable by you
 * only (mode 600), because whoever has the key can spend your credits.
 * The key must look like one: letters, digits, - and _ only. That also means a pasted value can
 * never smuggle a second line into .env.
 */
export function setApiKey(value) {
  if (process.env.MANDARIN_SANDBOX) throw httpError(403, 'The sandbox uses your real key. Change it in the real app.');
  if (value != null && typeof value !== 'string') throw httpError(400, 'The key must be text.');
  const key = (value ?? '').trim();
  if (key && !/^[A-Za-z0-9_-]{20,300}$/.test(key)) throw httpError(400, 'That does not look like a Claude API key (they usually start with "sk-ant-").');
  const rest = existsSync(envFile)
    ? readFileSync(envFile, 'utf8').split('\n').filter((line) => line.trim() && !/^\s*ANTHROPIC_API_KEY\s*=/.test(line))
    : [];
  const lines = key ? [...rest, `ANTHROPIC_API_KEY=${key}`] : rest;
  if (lines.some((line) => !line.startsWith('#'))) {
    writeFileSync(envFile, lines.join('\n') + '\n', { mode: 0o600 });
    chmodSync(envFile, 0o600); // mode above only applies to a new file; this covers one that existed
  } else if (existsSync(envFile)) rmSync(envFile); // nothing but comments left
  if (key) process.env.ANTHROPIC_API_KEY = key; else delete process.env.ANTHROPIC_API_KEY;
  _client = null; // the next request builds a client with the new key
}

const cacheKey = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Ask Claude for JSON matching `schema`. Results are cached in SQLite so the same question is
 * never paid for twice. Returns { ok: true, data } or { ok: false, reason }.
 */
async function askJson({ kind, system, user, schema, effort = 'low', cache = true }) {
  const db = openDb();
  const model = getSettings(db).model;
  const key = cacheKey(kind, model, system, user);
  if (cache) {
    const hit = db.prepare('SELECT response FROM ai_cache WHERE key = ?').get(key);
    if (hit) return { ok: true, data: JSON.parse(hit.response), cached: true };
  }
  const c = await client();
  if (!c) return { ok: false, reason: aiOff() ? 'Claude is switched off for this run.' : 'Claude is not set up: add your API key in Settings.' };
  try {
    const res = await c.beta.messages.create({
      model,
      max_tokens: 16000,
      system,
      messages: [{ role: 'user', content: user }],
      output_config: { effort, format: { type: 'json_schema', schema } },
      // If a safety classifier declines a request, let the API retry it on a fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
    if (res.stop_reason === 'refusal') return { ok: false, reason: 'Claude declined this request.' };
    if (res.stop_reason === 'max_tokens') return { ok: false, reason: 'Claude ran out of room before finishing.' };
    const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
    const data = JSON.parse(text);
    db.prepare('INSERT OR REPLACE INTO ai_cache(key, response, created_at) VALUES(?, ?, ?)').run(key, JSON.stringify(data), Date.now());
    return { ok: true, data };
  } catch (e) {
    const A = _sdk;
    if (A && e instanceof A.AuthenticationError) return { ok: false, reason: 'The API key was rejected.' };
    if (A && e instanceof A.RateLimitError) return { ok: false, reason: 'Rate limited — try again in a moment.' };
    if (A && e instanceof A.BadRequestError && /credit balance/i.test(e.message)) return { ok: false, reason: 'No API credits left this month.' };
    if (A && e instanceof A.APIConnectionError) return { ok: false, reason: 'Could not reach the Claude API (offline?).' };
    if (A && e instanceof A.APIError) return { ok: false, reason: `Claude API error ${e.status ?? ''}: ${e.message}`.trim() };
    if (e instanceof SyntaxError) return { ok: false, reason: 'Claude returned something unreadable.' };
    throw e;
  }
}

const PINYIN_RULES = `Pinyin format: lowercase, tone marks (not numbers), exactly one syllable per Chinese character, syllables separated by single spaces, no punctuation. Use the reading that is correct in this context, with neutral tones where they are actually spoken (吧 ba, 喜欢 xǐ huan, 的 de). Do not apply tone sandhi (write 你好 as nǐ hǎo, 不是 as bù shì). Skip Latin letters, digits and punctuation in the Chinese text.`;

const STR = { type: 'string' };
const obj = (properties) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });

/** Translation + pinyin for a phrase the learner just typed in. */
export function draftCard(hanzi) {
  return askJson({
    kind: 'draft',
    system: `You help an English-speaking learner of Mandarin write flashcards for phrases picked up in conversation with Chinese friends; many are colloquial, slang or internet speak. Given a Chinese phrase, return its pinyin and a natural English translation as a native speaker would mean it.\n\n${PINYIN_RULES}\n\n"english": short and natural, flashcard-sized. "literal": a word-for-word gloss only when it differs from the natural translation in a way that helps memory (like 没关系 → "no relation"), otherwise an empty string. "note": one short sentence on register or usage only if a learner would otherwise misuse it (vulgar, regional, internet slang, a pun), otherwise an empty string.`,
    user: hanzi,
    schema: obj({ pinyin: STR, english: STR, literal: STR, note: STR }),
  });
}

/** Context-aware pinyin for many notes at once (used after an import). */
export function polishPinyin(notes) {
  return askJson({
    kind: 'polish',
    system: `You are correcting machine-generated pinyin on a Mandarin learner's flashcards. For each card return the correct pinyin, and an English translation only when the given one is empty or marked as a guess.\n\n${PINYIN_RULES}\n\nReturn one item per input card, with the same id.`,
    user: JSON.stringify(notes),
    schema: obj({ cards: { type: 'array', items: obj({ id: { type: 'integer' }, pinyin: STR, english: STR }) } }),
    effort: 'medium',
  });
}

/** Pinyin and a translation for each line of a passage, translated as a whole so every line is read in context. */
export function translateLines(title, lines) {
  return askJson({
    kind: 'lines',
    system: `An English-speaking learner of Mandarin is memorising a passage line by line: a poem, song, speech, dialogue or story. You get its title and its lines in order. For each line return its pinyin and an English translation.\n\n${PINYIN_RULES}\n\n"english": a faithful, natural translation of that line alone, read in the context of the whole passage, and short enough for a flashcard. Stay close to the wording, because the learner uses the English to recall the exact Chinese; do not paraphrase freely or merge lines.\n\nReturn exactly one item per input line, in the same order.`,
    user: JSON.stringify({ title, lines }),
    schema: obj({ lines: { type: 'array', items: obj({ pinyin: STR, english: STR }) } }),
    effort: 'medium',
  });
}

/** A few example sentences for one word, showing its different uses, built mostly from words the learner has. */
export function exampleSentences({ word, pinyin, english, deck }) {
  return askJson({
    kind: 'examples',
    cache: false, // asking again should give different sentences
    system: `You write example sentences for one flashcard of an English-speaking learner of Mandarin, who learns informally from conversations with Chinese friends. You get the word or phrase, its pinyin, the meaning on their card, and some other words from their deck.

Write 3 short sentences that each contain the word exactly as given. Their purpose is to show the word in use, and how its meaning or function changes with context:
- If the word has clearly different senses or uses (打 in 打电话 and 打球; 还 as "still" and "even more"; 好 as "good" and as "very"), give each of the 3 sentences a different one, most common first.
- If it really has a single sense, vary the situation and the grammar around it instead (a statement, a question, a negative or a casual reply).

Keep them natural, the way people speak today, and short: 4 to 12 characters. Build them as far as you can from the deck words and very common words, so that the word being studied is the hard part.

For each: "hanzi" in simplified characters with normal punctuation; "english" a natural translation; "sense" at most 6 words saying what the word means or does in this sentence, which is what the learner compares across the three.

${PINYIN_RULES}`,
    user: JSON.stringify({ word, pinyin, meaning_on_card: english, deck }),
    schema: obj({ examples: { type: 'array', items: obj({ hanzi: STR, pinyin: STR, english: STR, sense: STR }) } }),
    effort: 'medium',
  });
}

/** What each word of a sentence is doing there, and the grammar patterns the sentence is built from. */
export function explainSentence({ sentence, pinyin, english, words }) {
  return askJson({
    kind: 'sentence',
    system: `An English-speaking learner of Mandarin is looking at one sentence or phrase on a flashcard and asks: why is it built this way? They can look every word up in a dictionary; what the dictionary cannot tell them is what each word is doing in THIS sentence, why it stands where it does, and what would be lost without it. You get the sentence, its pinyin and meaning when known, and the sentence already cut into words.

Return two things.

"words": exactly one item per input word, in the same order, with "text" copied exactly. "role" says, in at most 10 words, what the word means or does here, in context, in plain English. For a function word give its job, not a dictionary gloss: for 得 after a verb write something like "links the verb to how well it is done", never "to obtain". For a content word give the sense it has here.

"patterns": the 1 to 3 constructions a learner most needs in order to see why the sentence has this shape, most important first. Prefer the ones involving words that look unnecessary or whose position is surprising to an English speaker. For each, "pattern" is the general template in a few symbols (会 + verb; verb + 得 + description; 把 + object + verb), and "note" is one or two sentences, at most 40 words: what the pattern does, pointing at the words in this sentence, and what the sentence would mean or whether it would still work without it. If a word only adds tone (还 softening 挺好, a final 吧 or 呢), say what tone.

Be accurate over reassuring: if something is simply idiomatic or a fixed expression, say so instead of inventing a rule. Plain text, no markdown, no pinyin unless it settles an ambiguity.`,
    user: JSON.stringify({ sentence, pinyin, meaning: english, words }),
    schema: obj({
      words: { type: 'array', items: obj({ text: STR, role: STR }) },
      patterns: { type: 'array', items: obj({ pattern: STR, note: STR }) },
    }),
    effort: 'medium',
  });
}

/** Semantic suggestions: opposites, sets, related slang, words built from known characters. */
export function suggestWords({ deck, exclude, focus, tag, count = 12 }) {
  return askJson({
    kind: 'suggest',
    cache: false, // asking again should give new ideas
    system: `You suggest what a Mandarin learner should learn next. They learn informally, from conversations with Chinese friends, and collect phrases as flashcards — everyday words, food, slang, jokes, internet speak. You will get their whole deck.

Suggest ${count} new words or short phrases that connect to what they already know, because connected vocabulary sticks. Good connections:
- "opposite": the natural counterpart of something they know (小 → 大, 便宜 → 贵)
- "set": the missing members of a set they have started (school levels, colours, family members, fruit, days)
- "same-topic": a word they would need in the same conversation as one they know
- "same-character": a common word reusing a character they know, showing that character in a new light
- "register": a politer, ruder, more formal or more current way to say something they know

Favour things real people say in conversation today over textbook vocabulary, and match the register of their deck. Prefer suggestions where most characters are already known to them. Spread suggestions across different parts of the deck instead of clustering on one card. Never suggest anything already in the deck or in the excluded list.${focus ? '\n\nThe learner asked specifically for suggestions related to one card; make every suggestion connect to that card.' : ''}${tag ? '\n\nThe learner sorts cards into groups using tags of their own, and asked for suggestions to grow one group. You get the tag name and the cards that carry it. Work out what the group is about from the name and its cards together, then make every suggestion something that belongs in that group; filling in its obvious missing members comes first. "related_to" should be the card in the group that the suggestion sits closest to.' : ''}

For each suggestion: "hanzi" in simplified characters with no punctuation; "related_to" must be copied exactly from the deck; "reason" is one short sentence addressed to the learner explaining the link.

${PINYIN_RULES}`,
    user: JSON.stringify({ deck, excluded: exclude, ...(focus ? { focus } : {}), ...(tag ? { tag } : {}) }),
    schema: obj({
      suggestions: {
        type: 'array',
        items: obj({ hanzi: STR, pinyin: STR, english: STR, relation: { type: 'string', enum: ['opposite', 'set', 'same-topic', 'same-character', 'register'] }, related_to: STR, reason: STR }),
      },
    }),
    effort: 'medium',
  });
}

/** One or two sentences on why a character has these components, or a word these characters. */
export function explainWhy(facts) {
  return askJson({
    kind: 'why',
    system: `You write the reminder a Mandarin learner sees when they look inside a character or word: why it is built from these parts. The learner is an English speaker who learns by breaking characters into components. You get dictionary data: the item, its meaning, its parts with their meanings, and for characters the recorded etymology when there is one.

Write one or two sentences, at most about 40 words, that name each part with its meaning and connect the parts to the whole. Keep the Chinese parts inline, like "女 (woman)".

Stay truthful about what is history and what is a memory trick, because the learner will rely on this:
- Use the recorded etymology when it is given.
- When a part is there for its sound, say so plainly and show the two readings; do not invent a meaning for it.
- When the real origin is obscure, no longer matches the modern meaning, or the form is a modern simplification, say that in a few words, then offer a short memory aid and call it a memory aid.
- For a word, explain how the characters' meanings add up to the meaning, including when it is a transliteration, slang, or a pun where they do not.

Plain text only, no markdown, no preamble.`,
    user: JSON.stringify(facts),
    schema: obj({ why: STR }),
  });
}
