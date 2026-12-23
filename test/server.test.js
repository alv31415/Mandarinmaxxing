// The HTTP layer (server.js): what is refused, and with which status.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('malformed requests are answered as client errors, not crashes', async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const json = { 'content-type': 'application/json' };
  const errors = [], realError = console.error;
  console.error = (...a) => errors.push(a);                                // a 500 would be logged here
  try {
    const status = async (path, init) => (await fetch(base + path, init)).status;
    assert.equal(await status('/api/state'), 200);
    assert.equal(await status('/api/char/%'), 400);                        // stray % in the URL
    assert.equal(await status('/%E0%A4%A'), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: 'null' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '[1]' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{oops' }), 400);
    assert.equal(await status('/api/settings', { method: 'PUT', headers: json, body: '{"retention":0}' }), 400);
    assert.equal(await status('/api/state', { headers: { origin: 'null' } }), 403);
    assert.equal(await status('/api/state', { headers: { origin: 'https://evil.example' } }), 403);
    assert.equal(await status('/api/notes/abc'), 400);
    assert.equal(await status('/api/nope'), 404);
    assert.equal(await status('/no-such-file.js'), 404);
    assert.equal(await status('/..%2f..%2fpackage.json'), 403);            // cannot escape public/
    assert.equal(await status('/shared/pinyin.js'), 200);
    assert.deepEqual(errors, []);
  } finally { console.error = realError; server.close(); }
});

test("the API only answers this computer's own pages, and ids must be whole numbers", async () => {
  const http = await import('node:http');
  const { start } = await import('../server.js');
  const server = await start(0);
  const port = server.address().port;
  // fetch() will not let a program choose the Host header, so these requests are made by hand
  const get = (path, headers = {}, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
  const json = { 'content-type': 'application/json' };
  try {
    assert.equal(await get('/api/state'), 200);
    assert.equal(await get('/api/state', { host: `localhost:${port}` }), 200);
    assert.equal(await get('/api/state', { host: 'evil.example' }), 403);                       // DNS rebinding
    assert.equal(await get('/api/state', { host: 'evil.example', origin: 'http://evil.example' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);             // another website
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-site' }), 403);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-origin' }), 200);
    assert.equal(await get('/api/state', { 'sec-fetch-site': 'none' }), 200);                   // typed into the address bar
    assert.equal(await get('/', { host: 'evil.example' }), 200);                                // the page itself holds no data
    for (const id of ['true', '0x1', '%201', '1.5', '-1']) assert.equal(await get(`/api/notes/${id}`), 400, id);
    for (const cardId of [true, [2], '0x1', null, 1.5]) {
      assert.equal(await get('/api/review/answer', json, 'POST', JSON.stringify({ cardId, rating: 3 })), 400, JSON.stringify(cardId));
    }
    assert.equal(await get('/api/suggestions/dismiss', json, 'POST', '{}'), 400);
    assert.equal(await get('/api/notes', json, 'POST', '{"hanzi":"类型二","english":5}'), 400);
    assert.equal(await get('/api/settings', json, 'PUT', '{"__proto__":1,"toString":2}'), 200); // ignored, not stored
  } finally { server.close(); }
});

test('/api/review/counts gives the same numbers as /api/review/next, without the card', async () => {
  const { start } = await import('../server.js');
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const get = async (path) => (await fetch(base + path)).json();
    const { card, ...rest } = await get('/api/review/next');
    const numbers = await get('/api/review/counts');
    assert.equal('card' in numbers, false);
    assert.deepEqual(numbers, rest);
    assert.equal((await get('/api/review/counts?tag=999999')).tag, null, 'an unknown tag falls back to all cards');
  } finally {
    server.close();
  }
});

test('MANDARIN_NO_AI switches Claude off even when a key is present', async () => {
  const { aiConfigured, draftCard } = await import('../lib/claude.js');
  const realKey = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'a-key-that-must-never-be-used';
  try {
    assert.equal(process.env.MANDARIN_NO_AI, '1', 'test/helpers.js sets it for every test');
    assert.equal(aiConfigured(), false, 'the page hides its Claude buttons');
    // 好好好好 is not in any cache, so this would have to go to Claude; it must come straight back instead
    assert.deepEqual(await draftCard('好好好好'), { ok: false, reason: 'Claude is switched off for this run.' });
    process.env.MANDARIN_NO_AI = '0';
    assert.equal(aiConfigured(), true, 'only the value 1 switches it off');
    delete process.env.MANDARIN_NO_AI;
    assert.equal(aiConfigured(), true, 'without the switch, a key means Claude is available');
  } finally {
    process.env.MANDARIN_NO_AI = '1';
    if (realKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = realKey;
  }
});

test('an API key typed in Settings is stored in .env, used at once, and never sent back', async () => {
  const { start } = await import('../server.js');
  const { readFileSync, writeFileSync, existsSync, statSync } = await import('node:fs');
  const envFile = process.env.MANDARIN_ENV_FILE;
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  const put = async (key) => {
    const res = await fetch(base + '/api/key', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key }) });
    return { status: res.status, text: await res.text() };
  };
  const before = process.env.ANTHROPIC_API_KEY;
  try {
    writeFileSync(envFile, '# my notes\nOTHER=1\nANTHROPIC_API_KEY=old\n');
    const key = 'sk-ant-test-' + 'x'.repeat(30) + 'wxyz';
    const saved = await put(`  ${key}\n`);                                 // pasted with stray spaces
    assert.equal(saved.status, 200);
    assert.equal(JSON.parse(saved.text).keyHint, '…wxyz');
    assert.ok(!saved.text.includes(key));
    assert.equal(readFileSync(envFile, 'utf8'), `# my notes\nOTHER=1\nANTHROPIC_API_KEY=${key}\n`); // other lines kept, old key replaced
    assert.equal(statSync(envFile).mode & 0o777, 0o600);                   // readable by you only
    assert.equal(process.env.ANTHROPIC_API_KEY, key);
    const state = await (await fetch(base + '/api/state')).text();
    assert.ok(!state.includes(key) && JSON.parse(state).keyHint === '…wxyz');
    assert.equal(JSON.parse(state).ai, false);                             // the tests run with Claude switched off
    assert.equal((await put('not a key')).status, 400);
    assert.equal((await put('line1\nEVIL=1')).status, 400);                // cannot add other lines to .env
    assert.equal((await put(12345)).status, 400);                          // not text
    assert.equal(process.env.ANTHROPIC_API_KEY, key);                      // a refused key changes nothing
    assert.equal((await put('')).status, 200);                             // empty removes it, keeping the other lines
    assert.equal(readFileSync(envFile, 'utf8'), '# my notes\nOTHER=1\n');
    assert.equal(process.env.ANTHROPIC_API_KEY, undefined);
    writeFileSync(envFile, '# only a comment\n');
    await put(key);
    assert.equal(JSON.parse((await put('')).text).keyHint, null);          // empty removes it…
    assert.ok(!existsSync(envFile));                                       // …and a file with nothing left is deleted
    process.env.MANDARIN_SANDBOX = '1';
    assert.equal((await put(key)).status, 403);                            // the sandbox may not change the real key
  } finally {
    delete process.env.MANDARIN_SANDBOX;
    if (before === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = before;
    await new Promise((r) => server.close(r));
  }
});

test('the launcher knows how to open a browser on each system and which Node is new enough', async () => {
  const { openCommand, nodeOk } = await import('../scripts/launch.js'); // importing it must not start the app
  assert.deepEqual(openCommand('http://localhost:4747', 'darwin'), ['open', ['http://localhost:4747']]);
  assert.deepEqual(openCommand('http://x', 'linux'), ['xdg-open', ['http://x']]);
  assert.equal(openCommand('http://x', 'win32')[0], 'cmd');
  assert.deepEqual(['24.0.0', '26.4.0', '22.19.0', '18.1.0'].map(nodeOk), [true, true, false, false]);
});
