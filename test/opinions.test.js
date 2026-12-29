// Opinions on what the AI wrote: saving them, how they are told to the AI, and that they never
// make the app ask again for an answer it already has. Nothing here reaches a real AI.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync } from 'node:fs';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { addOpinion, listOpinions, removeOpinion, opinionOn, opinionSection, opinionsFor, opinionsTold } from '../lib/opinions.js';
import { undoRewrite } from '../lib/ai.js';
import { why } from '../lib/lookup.js';
import { sentenceNotes } from '../lib/grammar.js';
import { generateExamples } from '../lib/examples.js';
import { suggestionPrompt } from '../lib/suggest.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { openDb } from '../lib/db.js';

const clear = () => openDb().exec('DELETE FROM opinions');

test('an opinion is saved, replaced by a newer one on the same text, listed and removed', () => {
  try {
    const first = addOpinion({ kind: 'why', verdict: -1, reason: '  too   long ', text: 'A woman and a child.', context: '好' });
    assert.deepEqual([first.kind, first.verdict, first.reason, first.context], ['why', -1, 'too long', '好']);
    addOpinion({ kind: 'why', verdict: 1, reason: '', text: 'A woman  and a child.' }); // the same text, spaced differently
    assert.equal(listOpinions().length, 1);
    assert.equal(opinionOn('why', 'A woman and a child.').verdict, 1);
    assert.equal(opinionOn('sentence', 'A woman and a child.'), null); // per kind
    for (const bad of [{ kind: 'pinyin', verdict: 1, text: 'x' }, { kind: 'why', verdict: 0, text: 'x' }, { kind: 'why', verdict: 1, text: ' ' }, null]) {
      assert.throws(() => addOpinion(bad), /Say what you are judging/);
    }
    removeOpinion(listOpinions()[0].id);
    assert.deepEqual(listOpinions(), []);
  } finally { clear(); }
});

test('what the AI is told: liked and disliked apart, newest first, at most 8 of each, per kind', () => {
  try {
    assert.equal(opinionSection('example'), '');
    assert.equal(opinionsFor('example'), '');
    for (let i = 1; i <= 10; i++) addOpinion({ kind: 'example', verdict: -1, reason: `reason ${i}`, text: `sentence ${i}` });
    addOpinion({ kind: 'example', verdict: 1, reason: 'short and casual', text: '你吃了吗', context: '吃' });
    addOpinion({ kind: 'why', verdict: -1, reason: 'not for examples', text: 'other kind' });
    const told = opinionSection('example');
    assert.match(told, /Liked \(more like these\):\n- "你吃了吗" \(for: 吃\) — Their reason: short and casual\nDid not like/);
    assert.ok(told.indexOf('sentence 10') < told.indexOf('sentence 3'), 'newest first');
    assert.ok(!told.includes('sentence 2"') && !told.includes('other kind'));
    // asking for a rewrite adds what you have now and what you said of it
    const again = opinionsFor('why', { rewrite: 'other kind' });
    assert.match(again, /WRITTEN AGAIN\nWhat they have now: "other kind"\nIt did NOT help them\. Their reason: not for examples\./);
    assert.match(opinionsFor('why', { rewrite: 'never judged' }), /They gave no opinion/);
  } finally { clear(); }
});

/** Lets the AI code run against `answer(request)` instead of the internet, with a made-up key. */
async function withFakeAi(answer, work) {
  const real = globalThis.fetch, before = process.env.ANTHROPIC_API_KEY, sent = [];
  globalThis.fetch = async (url, init) => {
    sent.push(init.body);
    const text = JSON.stringify(answer(init.body, sent.length));
    const json = { id: 'm', type: 'message', role: 'assistant', model: 'm', content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
    return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  process.env.ANTHROPIC_API_KEY = 'test-key-' + 'x'.repeat(30);
  process.env.MANDARIN_NO_AI = '0';
  try { await work(sent); } finally {
    globalThis.fetch = real;
    process.env.MANDARIN_NO_AI = '1';
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before;
    rmSync(process.env.MANDARIN_ENV_FILE, { force: true });
  }
}

test('a new opinion never makes the app ask again; "Write it again" asks once and replaces the saved answer', async () => {
  try {
    await withFakeAi((body, n) => ({ why: `answer number ${n}` }), async (sent) => {
      assert.deepEqual(await why('好'), { why: 'answer number 1', source: 'ai' });
      assert.equal(sent.length, 1);
      assert.ok(!sent[0].includes('THE LEARNER'), 'no opinions yet, so nothing is added');

      addOpinion({ kind: 'why', verdict: -1, reason: 'I want a picture to remember', text: 'answer number 1', context: '好' });
      assert.equal((await why('好')).why, 'answer number 1');
      assert.equal(sent.length, 1, 'the saved answer is still found after an opinion was given');

      // something not asked about before: the opinions go along
      assert.equal((await why('妈')).why, 'answer number 2');
      assert.match(sent[1], /WHAT THE LEARNER THOUGHT OF EARLIER EXPLANATIONS/);
      assert.match(sent[1], /I want a picture to remember/);
      assert.ok(!sent[1].includes('WRITTEN AGAIN'));

      // written again: one request, told what there is and why it did not help
      const rewritten = await why('好', { rewrite: 'answer number 1' });
      assert.equal(rewritten.why, 'answer number 3');
      assert.equal(sent.length, 3);
      assert.match(sent[2], /WRITTEN AGAIN\\nWhat they have now: \\"answer number 1\\"\\nIt did NOT help them\. Their reason: I want a picture to remember/);
      // and the new answer is the saved one from now on, whatever is said of it
      addOpinion({ kind: 'why', verdict: 1, reason: 'better', text: 'answer number 3', context: '好' });
      assert.equal((await why('好')).why, 'answer number 3');
      assert.equal((await why('妈')).why, 'answer number 2');
      assert.equal(sent.length, 3);

      // what Settings shows is the very text that is sent, for the kinds that have opinions
      assert.deepEqual(opinionsTold(), [{ kind: 'why', text: opinionSection('why') }]);

      // the answer a rewrite replaced can be put back, also after another try at it; once only
      const another = await why('好', { rewrite: 'answer number 3', again: true });
      assert.equal(another.why, 'answer number 4');
      assert.equal(another.undo, rewritten.undo);
      assert.equal(undoRewrite(another.undo), true);
      assert.deepEqual(await why('好'), { why: 'answer number 1', source: 'ai' });
      assert.equal(undoRewrite(another.undo), false);
      assert.equal(sent.length, 4);
    });
  } finally { clear(); openDb().exec('DELETE FROM ai_cache'); }
});

test('opinions reach the sentence explanation, the examples and the suggestions (also the copied prompt)', async () => {
  const id = createNote({ hanzi: '打', pinyin: 'dǎ', english: 'to hit' });
  try {
    addOpinion({ kind: 'sentence', verdict: -1, reason: 'too many chunks', text: 'Two halves. 他会: he can', context: '他会说中文' });
    addOpinion({ kind: 'example', verdict: -1, reason: 'too formal', text: '我打电话' });
    addOpinion({ kind: 'suggestion', verdict: 1, reason: 'food words are great', text: '饺子 (dumpling)' });

    const reply = { ok: true, data: { overview: 'x', steps: [{ chunk: '他会', pinyin: 'tā huì', text: 'He can.', without: '' }], reuse: [], words: [] } };
    let got;
    await sentenceNotes('他会说中文', { ask: async (q, how) => { got = how; return reply; } });
    assert.equal(got.fresh, false);
    assert.match(got.extra, /too many chunks/);
    assert.ok(!got.extra.includes('too formal'), 'only opinions of the same kind');
    await sentenceNotes('他会说中文', { rewrite: 'Two halves. 他会: he can', ask: async (q, how) => { got = how; return reply; } });
    assert.equal(got.fresh, true);
    assert.match(got.extra, /WRITTEN AGAIN[^]*It did NOT help them\. Their reason: too many chunks/);

    let asked;
    await generateExamples(id, { ask: async (q) => { asked = q; return { ok: false, reason: 'stop here' }; } });
    assert.match(asked.opinions, /too formal/);

    assert.match(suggestionPrompt(), /WHAT THE LEARNER THOUGHT OF EARLIER SUGGESTIONS[^]*饺子 \(dumpling\)[^]*food words are great[^]*For each suggestion:/);
  } finally { deleteNote(id); clear(); }
});

test('a sentence is explained by the AI only when asked; a saved explanation is shown without asking', async () => {
  const answer = { overview: 'Two halves.', steps: [{ chunk: '你吃了', pinyin: 'nǐ chī le', text: 'You ate.', without: '' }], reuse: [], words: [] };
  try {
    await withFakeAi(() => answer, async (sent) => {
      // what the page asks when it opens: nothing is sent, and the built-in notes come back
      const first = await sentenceNotes('你吃了吗', { ai: 'saved' });
      assert.deepEqual([first.source, first.aiError, sent.length], ['dictionary', undefined, 0]);
      assert.ok(first.patterns.some((p) => p.pattern === 'sentence + 吗'));
      // the button: one request
      assert.equal((await sentenceNotes('你吃了吗', { ai: true })).source, 'ai');
      assert.equal(sent.length, 1);
      // opening the page again: the saved explanation, and still one request
      const later = await sentenceNotes('你吃了吗', { ai: 'saved' });
      assert.deepEqual([later.source, later.overview, sent.length], ['ai', 'Two halves.', 1]);
    });
  } finally { openDb().exec('DELETE FROM ai_cache'); openDb().exec('DELETE FROM splits'); }
});

test('why: "saved only" never asks, and says so; a saved answer is given either way', async () => {
  const { why } = await import('../lib/lookup.js');
  const { setSettings, getSettings } = await import('../lib/db.js');
  const asked = [];
  const ask = (answer) => async (facts, options) => { asked.push(options.savedOnly); return answer; };
  // nothing saved: the dictionary's line, marked as "not asked" (the panel then offers its button)
  const offline = await why('好', { saved: true, ask: ask({ ok: false, unasked: true, reason: '' }) });
  assert.deepEqual([offline.source, offline.unasked, 'aiError' in offline], ['dictionary', true, false]);
  assert.ok(offline.why.length > 0);
  // something saved: it is returned as the AI's
  const saved = await why('好', { saved: true, ask: ask({ ok: true, cached: true, data: { why: 'woman + child' } }) });
  assert.deepEqual([saved.source, saved.why], ['ai', 'woman + child']);
  assert.deepEqual(asked, [true, true]);
  // the setting that makes the panel ask by itself is off to start with, and only true or false
  assert.equal(getSettings().autoWhy, false);
  assert.throws(() => setSettings({ autoWhy: 'yes' }), { status: 400 });
});
