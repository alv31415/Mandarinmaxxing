// Optional AI features: which provider is used, its API key, and sending it a question.
// What is asked is in lib/prompts.js. Everything here is a bonus layer: if there is no API key, no
// network, or no credits, callers get { ok: false, reason } and fall back to the dictionary.
//
// The Vercel AI SDK (the `ai` package and one @ai-sdk/… package per provider) turns one kind of
// request into what each provider expects. The requests go straight to the provider.
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import path from 'node:path';
import { openDb, getSettings, ROOT } from './db.js';
import { httpError } from './errors.js';

/**
 * The providers offered in Settings. To add one: install its @ai-sdk package, describe it here, and
 * give it a default model in lib/db.js.
 *   connect  makes the SDK's provider from a key; loaded only when first needed
 *   options  how hard to think, and whatever is particular to this provider
 *   models   suggestions for the model box; any other name can be typed
 */
const PROVIDERS = {
  anthropic: {
    name: 'Claude', company: 'Anthropic', env: 'ANTHROPIC_API_KEY',
    keyUrl: 'https://platform.claude.com', placeholder: 'sk-ant-…',
    models: ['claude-opus-5-5', 'claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'],
    connect: async (apiKey) => (await import('@ai-sdk/anthropic')).createAnthropic({ apiKey }),
    // fallbacks: if a safety classifier declines a request, let the API retry it on another model
    options: (effort) => ({ providerOptions: { anthropic: { effort, structuredOutputMode: 'outputFormat', fallbacks: 'default' } } }),
  },
  openai: {
    name: 'OpenAI', company: 'OpenAI', env: 'OPENAI_API_KEY',
    keyUrl: 'https://platform.openai.com/api-keys', placeholder: 'sk-…',
    models: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    connect: async (apiKey) => (await import('@ai-sdk/openai')).createOpenAI({ apiKey }),
    options: (effort) => ({ reasoning: effort, providerOptions: { openai: { store: false } } }), // store: do not keep the answers at OpenAI
  },
  google: {
    name: 'Gemini', company: 'Google', env: 'GEMINI_API_KEY',
    keyUrl: 'https://aistudio.google.com/apikey', placeholder: 'Paste your Gemini key',
    models: ['gemini-helium', 'gemini-4-carbon', 'gemini-4-neon', 'gemini-3.5-flash-lite'],
    connect: async (apiKey) => (await import('@ai-sdk/google')).createGoogle({ apiKey }),
    options: (effort) => ({ reasoning: effort }),
  },
};

// ---------- keys ----------
const envFile = process.env.MANDARIN_ENV_FILE || path.join(ROOT, '.env'); // MANDARIN_ENV_FILE: so that tests write elsewhere
// The project's .env wins over a key already exported in the shell, so the app always uses the key
// that was set up for it.
if (existsSync(envFile)) {
  const file = parseEnv(readFileSync(envFile, 'utf8'));
  for (const { env } of Object.values(PROVIDERS)) {
    if (file[env] && file[env] !== 'your-key-here') process.env[env] = file[env];
  }
}

// MANDARIN_NO_AI=1 switches the AI off for one run, whatever is in .env. The tests set it, and so
// does `npm run sandbox -- --no-ai`, so that trying things out can never spend credits.
// Read each time it is needed (not once at start-up) so it also works when set after this file loads.
// Only the exact value 1 counts: MANDARIN_NO_AI=0 or an empty value leaves the AI on.
const aiOff = () => process.env.MANDARIN_NO_AI === '1';

/** What the page needs to know. Of each key it only learns the last characters: "…aB3d", or null without a key. */
export function aiState() {
  const chosen = PROVIDERS[getSettings().provider];
  return {
    ai: !aiOff() && Boolean(process.env[chosen.env]),
    aiOff: aiOff(),
    aiName: chosen.name,
    providers: Object.entries(PROVIDERS).map(([id, { name, company, keyUrl, placeholder, models, env }]) => ({
      id, name, company, keyUrl, placeholder, models,
      keyHint: process.env[env] ? '…' + process.env[env].slice(-4) : null,
    })),
  };
}

/**
 * Saves the API key pasted in Settings into .env (readable only by you) and starts using it at once.
 * Each provider has its own line, so several keys can be kept. An empty key removes that provider's.
 * Whatever else .env holds is kept.
 */
export function setApiKey(provider, value) {
  // the sandbox shares the real .env, and nothing done there may change the real app
  if (process.env.MANDARIN_SANDBOX) throw httpError(403, 'Keys can only be changed in the real app, not in the sandbox.');
  if (!Object.hasOwn(PROVIDERS, provider)) throw httpError(400, 'Unknown provider.');
  if (typeof value !== 'string') throw httpError(400, 'The key must be text.');
  const { env, name } = PROVIDERS[provider], key = value.trim();
  if (key && !/^[A-Za-z0-9_.-]{20,300}$/.test(key)) throw httpError(400, `That does not look like an API key for ${name}.`);
  const own = new RegExp(`^\\s*(export\\s+)?${env}\\s*=`);
  const rest = existsSync(envFile) ? readFileSync(envFile, 'utf8').split('\n').filter((l) => l.trim() && !own.test(l)) : [];
  const lines = key ? [...rest, `${env}=${key}`] : rest;
  if (lines.some((l) => !l.startsWith('#'))) {
    writeFileSync(envFile, lines.join('\n') + '\n', { mode: 0o600 });
    chmodSync(envFile, 0o600); // mode above only applies to a new file
  } else if (existsSync(envFile)) rmSync(envFile);
  if (key) process.env[env] = key; else delete process.env[env];
}

// ---------- asking ----------
const cacheKey = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');

/**
 * Ask the chosen provider for JSON matching `schema`. Results are cached in SQLite so the same question
 * is never paid for twice. Returns { ok: true, data } or { ok: false, reason }.
 *   extra   more instructions for this request only (your opinions of earlier answers: lib/opinions.js).
 *           It is sent, but it is not part of what the saved answer is filed under. So an answer
 *           is found again whatever opinions were given since.
 *   fresh   true: ask even if an answer is saved, and save the new one in its place ("Write it again").
 *           The answer it replaced is kept aside while the app runs, and the result carries `undo`,
 *           the key to give undoRewrite() to put it back. 'again' is another try at the same
 *           rewrite: what is kept aside stays the answer from before the first try.
 *   savedOnly  true: answer only from what is saved; never send a request. Without a saved answer the
 *           result is { ok: false, unasked: true }. (The sentence explanation is asked for on request only.)
 */
export async function askJson({ kind, system, user, schema, effort = 'low', cache = true, extra = '', fresh = false, savedOnly = false }) {
  const db = openDb();
  const settings = getSettings(db);
  const provider = PROVIDERS[settings.provider], model = settings.models[settings.provider];
  const key = cacheKey(kind, model, system, user);
  if (cache && !fresh) {
    const hit = db.prepare('SELECT response FROM ai_cache WHERE key = ?').get(key);
    if (hit) return { ok: true, data: JSON.parse(hit.response), cached: true };
  }
  if (savedOnly) return { ok: false, unasked: true, reason: '' };
  if (aiOff()) return { ok: false, reason: 'The AI is switched off for this run.' };
  if (!process.env[provider.env]) return { ok: false, reason: `${provider.name} is not set up (add an API key in Settings).` };
  let sdk, connection;
  try {
    sdk = await import('ai');
    connection = await provider.connect(process.env[provider.env]);
  } catch { return { ok: false, reason: 'The AI packages are not installed (run npm install in the app folder).' }; }
  try {
    const res = await sdk.generateText({
      model: connection(model),
      instructions: extra ? `${system}\n\n${extra}` : system,
      prompt: user,
      output: sdk.Output.object({ schema: sdk.jsonSchema(schema, { validate: (value) => checkShape(schema, value) }) }),
      maxOutputTokens: 16000,
      maxRetries: 1,
      timeout: 180_000,
      ...provider.options(effort),
    });
    if (res.finishReason === 'content-filter') return { ok: false, reason: `${provider.name} declined this request.` };
    if (res.finishReason === 'length') return { ok: false, reason: `${provider.name} ran out of room before finishing.` };
    const data = res.output;
    if (fresh) {
      const old = db.prepare('SELECT response FROM ai_cache WHERE key = ?').get(key);
      if (old && !(fresh === 'again' && replaced.has(key))) replaced.set(key, old.response);
    }
    db.prepare('INSERT OR REPLACE INTO ai_cache(key, response, created_at) VALUES(?, ?, ?)').run(key, JSON.stringify(data), Date.now());
    return fresh && replaced.has(key) ? { ok: true, data, undo: key } : { ok: true, data };
  } catch (e) {
    const reason = explain(e, provider, model, sdk);
    if (reason) return { ok: false, reason };
    throw e;
  }
}

// The saved answers that "Write it again" took the place of, by the key they were saved under, so
// that you can go back to one if the new one is worse. Kept only while the app runs: it is a way
// to undo, not a history.
const replaced = new Map();

/** Puts back the saved answer that a rewrite replaced. False when there is none to go back to. */
export function undoRewrite(key, db = openDb()) {
  const old = replaced.get(key);
  if (old === undefined) return false;
  db.prepare('INSERT OR REPLACE INTO ai_cache(key, response, created_at) VALUES(?, ?, ?)').run(key, old, Date.now());
  replaced.delete(key);
  return true;
}

/** Does `value` have the fields `schema` asks for? Not every provider guarantees it. (Covers what lib/prompts.js uses.) */
function checkShape(schema, value) {
  const fits = (s, v) => (s.type === 'object' ? v !== null && typeof v === 'object' && s.required.every((k) => fits(s.properties[k], v[k]))
    : s.type === 'array' ? Array.isArray(v) && v.every((x) => fits(s.items, x))
      : s.type === 'integer' ? Number.isInteger(v)
        : typeof v === 'string' && (!s.enum || s.enum.includes(v)));
  return fits(schema, value) ? { success: true, value } : { success: false, error: new Error('not the shape that was asked for') };
}

/** A failed request in words for the learner; null for something unexpected, which is a bug to be seen. */
function explain(error, { name }, model, sdk) {
  const e = sdk.RetryError.isInstance(error) ? error.lastError : error; // tried twice: the last failure is the telling one
  if (sdk.NoObjectGeneratedError.isInstance(e) || sdk.NoOutputGeneratedError.isInstance(e)) return `${name} returned something unreadable.`;
  if (e?.name === 'TimeoutError' || e?.name === 'AbortError') return `${name} took too long to answer.`;
  if (!sdk.APICallError.isInstance(e)) return null;
  const status = e.statusCode, text = `${e.message} ${e.responseBody ?? ''}`;
  if (!status) return `Could not reach ${name} (offline?).`;
  if (status === 401 || /api key not valid|invalid.{0,10}api.?key/i.test(text)) return `${name} rejected the API key.`;
  if (/credit balance|insufficient_quota/i.test(text)) return `No ${name} API credits left.`;
  // a free plan often allows only a few requests a day for each model; another model has its own allowance
  if (status === 429 && /per day/i.test(text)) return `${name}'s daily limit for the model "${model}" was reached. Choose another model in Settings, or try again tomorrow.`;
  if (status === 429) return `${name}'s limit was reached. Try again in a while.`;
  if (status === 404) return `${name} does not know the model "${model}". Change it in Settings.`;
  return `${name} API error ${status}: ${e.message}`;
}
