// The HTTP layer (server.js): what is refused, and with which status.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { setSettings } from '../lib/db.js';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('malformed requests are answered as client errors, not crashes', () => withServer(async ({ base }) => {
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
  } finally { console.error = realError; }
}));

test("the API only answers this computer's own pages, and ids must be whole numbers", () => withServer(async ({ port }) => {
  const http = await import('node:http');
  // fetch() will not let a program choose the Host header, so these requests are made by hand
  const get = (path, headers = {}, method = 'GET', body = null) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path, method, headers }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject);
    req.end(body);
  });
  const json = { 'content-type': 'application/json' };
  assert.equal(await get('/api/state'), 200);
  assert.equal(await get('/api/state', { host: `localhost:${port}` }), 200);
  assert.equal(await get('/api/state', { host: 'evil.example' }), 403);                       // DNS rebinding
  assert.equal(await get('/api/state', { host: 'evil.example', origin: 'http://evil.example' }), 403);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'cross-site' }), 403);             // another website
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-site' }), 403);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await get('/api/state', { 'sec-fetch-site': 'none' }), 200);                   // typed into the address bar
  // the app's own page says where it is (Origin), and that is this very address: accepted, also when it changes something
  const own = `http://127.0.0.1:${port}`;
  assert.equal(await get('/api/state', { origin: own, 'sec-fetch-site': 'same-origin' }), 200);
  assert.equal(await get('/api/state', { host: `localhost:${port}`, origin: `http://localhost:${port}` }), 200);
  assert.equal(await get('/api/settings', { ...json, origin: own, 'sec-fetch-site': 'same-origin' }, 'PUT', '{}'), 200);
  assert.equal(await get('/api/state', { origin: `http://localhost:${port}` }), 403, 'a page at another name than the one asked');
  assert.equal(await get('/api/state', { origin: `http://127.0.0.1:${port + 1}` }), 403, 'a page of another program on this computer');
  assert.equal(await get('/api/state', { origin: 'null' }), 403);
  assert.equal(await get('/', { host: 'evil.example' }), 200);                                // the page itself holds no data
  for (const id of ['true', '0x1', '%201', '1.5', '-1']) assert.equal(await get(`/api/notes/${id}`), 400, id);
  for (const cardId of [true, [2], '0x1', null, 1.5]) {
    assert.equal(await get('/api/review/answer', json, 'POST', JSON.stringify({ cardId, rating: 3 })), 400, JSON.stringify(cardId));
  }
  assert.equal(await get('/api/suggestions/dismiss', json, 'POST', '{}'), 400);
  assert.equal(await get('/api/notes', json, 'POST', '{"hanzi":"类型二","english":5}'), 400);
  assert.equal(await get('/api/settings', json, 'PUT', '{"__proto__":1,"toString":2}'), 200); // ignored, not stored
}));

test('/api/review/counts gives the same numbers as /api/review/next, without the card', () => withServer(async ({ base }) => {
  const get = async (path) => (await fetch(base + path)).json();
  const { card, ...rest } = await get('/api/review/next');
  const numbers = await get('/api/review/counts');
  assert.equal('card' in numbers, false);
  assert.deepEqual(numbers, rest);
  assert.equal((await get('/api/review/counts?tag=999999')).tag, null, 'an unknown tag falls back to all cards');
  // when today ends (04:00 tomorrow): the "done" screen looks again then, for the new cards of the next day
  const { dayEnd } = await import('../lib/scheduler.js');
  assert.equal(numbers.dayEnds, dayEnd(Date.now()));
}));

test('a remembered tag is only that tag while it still has the name it was remembered with', () => withServer(async ({ base }) => {
  const get = async (path) => (await fetch(base + path)).json();
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const first = createNote({ hanzi: '红', english: 'red', tags: ['Colours'] });
  const id = (await get('/api/tags'))[0].id;
  for (const path of ['/api/review/next', '/api/review/counts']) {
    assert.equal((await get(`${path}?tag=${id}`)).tag, id, 'no name sent: the number is taken at its word');
    assert.equal((await get(`${path}?tag=${id}&name=Colours`)).tag, id);
    assert.equal((await get(`${path}?tag=${id}&name=colours`)).tag, id, 'capitals do not matter, as for tags everywhere');
  }
  // the tag goes with its last card, and the next tag created is given its number
  deleteNote(first);
  createNote({ hanzi: '猫', english: 'cat', tags: ['animals'] });
  assert.equal((await get('/api/tags'))[0].id, id, 'the database reuses the number');
  for (const path of ['/api/review/next', '/api/review/counts']) {
    assert.equal((await get(`${path}?tag=${id}&name=Colours`)).tag, null, 'another tag now: back to all cards');
    assert.equal((await get(`${path}?tag=${id}&name=animals`)).tag, id);
  }
}));

test('the launcher knows how to open a browser on each system and which Node is new enough', async () => {
  const { openCommand, nodeOk } = await import('../scripts/launch.js'); // importing it must not start the app
  assert.deepEqual(openCommand('http://localhost:4747', 'darwin'), ['open', ['http://localhost:4747']]);
  assert.deepEqual(openCommand('http://x', 'linux'), ['xdg-open', ['http://x']]);
  assert.equal(openCommand('http://x', 'win32')[0], 'cmd');
  assert.deepEqual(['24.0.0', '26.4.0', '22.19.0', '18.1.0'].map(nodeOk), [true, true, false, false]);
});

test('libraries are installed when one is missing or when an update changed the list, and not otherwise', async () => {
  const { librariesProblem, ensureLibraries } = await import('../scripts/libraries.js');
  const root = mkdtempSync(path.join(tmpdir(), 'mm-libs-'));
  try {
    const list = (version) => writeFileSync(path.join(root, 'package.json'), JSON.stringify({ dependencies: { ai: version } }));
    const calls = [], quiet = () => {};
    const install = (ok) => (dir) => { calls.push(dir); if (ok) mkdirSync(path.join(dir, 'node_modules', 'ai'), { recursive: true }); return ok; };
    list('1.0.0');
    assert.equal(librariesProblem(root), 'missing');
    assert.deepEqual(ensureLibraries(root, { install: install(false), log: quiet }), { problem: 'missing', ok: false }); // offline
    assert.equal(librariesProblem(root), 'missing', 'a failed install is tried again next time');
    assert.deepEqual(ensureLibraries(root, { install: install(true), log: quiet }), { problem: 'missing', ok: true });
    assert.deepEqual(ensureLibraries(root, { install: install(true), log: quiet }), { problem: null, ok: true });
    assert.equal(calls.length, 2, 'nothing is installed when the libraries are right');
    list('2.0.0'); // an update asks for another version: the folder is there, but it is the old one
    assert.equal(librariesProblem(root), 'outdated');
    assert.deepEqual(ensureLibraries(root, { install: install(false), log: quiet }), { problem: 'outdated', ok: false });
    assert.equal(librariesProblem(root), 'outdated');
    assert.deepEqual(ensureLibraries(root, { install: install(true), log: quiet }), { problem: 'outdated', ok: true });
    assert.equal(librariesProblem(root), null);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the backup is a complete database file, offered as a download', () => withServer(async ({ base }) => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const { DatabaseSync } = await import('node:sqlite');
  const { mkdtempSync, writeFileSync, readdirSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const path = await import('node:path');
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const noteId = createNote({ hanzi: '备份', english: 'backup' }); // just written: still only in the side file (WAL)
  try {
    const res = await fetch(`${base}/api/backup`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /^attachment; filename="mandarinmaxxing-backup-\d{4}-\d\d-\d\d\.db"$/);
    const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-backup-'));
    writeFileSync(path.join(dir, 'copy.db'), Buffer.from(await res.arrayBuffer()));
    const copy = new DatabaseSync(path.join(dir, 'copy.db'));
    assert.equal(copy.prepare("SELECT english FROM notes WHERE hanzi = '备份'").get().english, 'backup');
    assert.equal(copy.prepare('SELECT COUNT(*) n FROM cards WHERE note_id = ?').get(noteId).n, 3);
    copy.close();
    rmSync(dir, { recursive: true });
    // nothing is left behind in the data folder
    assert.deepEqual(readdirSync(process.env.MANDARIN_DATA_DIR).filter((f) => f.endsWith('.tmp')), []);
  } finally { deleteNote(noteId); }
}));

test('addresses that can spend AI credits answer only the app\'s own pages; every answer says its type is not to be guessed', () => withServer(async ({ base, port }) => {
  const page = { 'x-mandarinmaxxing': 'page' };                             // what public/ui/api.js adds to every request
  const why = '/api/why?text=' + encodeURIComponent('好'), grammar = '/api/grammar?text=' + encodeURIComponent('我很好');
  const status = async (path, headers) => (await fetch(base + path, { headers })).status;
  assert.equal(await status(why), 403);                                   // a link in a mail, or an address typed by hand
  assert.equal(await status(why, page), 200);
  assert.equal(await status(why + '&ai=saved'), 200);                     // saved answers only: nothing can be spent
  assert.equal(await status(grammar), 403);                               // would ask the AI
  assert.equal(await status(grammar, page), 200);
  assert.equal(await status(grammar + '&ai=saved'), 200);                 // these two never send a request, so anyone local may look
  assert.equal(await status(grammar + '&ai=0'), 200);
  // the addresses that ask the AI through a button want the mark as well; what does not ask the AI does not
  const post = async (path, body, headers = {}) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })).status;
  const asking = [
    ['/api/draft', { hanzi: '你好' }], ['/api/texts/preview', { title: 't', text: '你好', ai: true }],
    ['/api/why/rewrite', { text: '好', current: 'x' }], ['/api/grammar/rewrite', { text: '我很好', current: 'x' }],
    ['/api/suggestions/generate', {}], ['/api/notes/1/examples', {}],
  ];
  for (const [path, body] of asking) assert.equal(await post(path, body), 403, path);
  // with the mark they get past the check (what they answer then depends on the AI, which the tests have none of)
  for (const [path, body] of asking) assert.notEqual(await post(path, body, page), 403, path);
  assert.equal(await post('/api/draft', { hanzi: '你好', ai: false }), 200, 'the dictionary\'s draft spends nothing');
  assert.equal(await post('/api/texts/preview', { title: 't', text: '你好' }), 200, 'so does the dictionary\'s translation');
  assert.equal(await status('/api/stats'), 200);                          // reading your data by hand still works
  for (const path of ['/api/stats', '/', '/api/nope', '/api/backup']) {
    assert.equal((await fetch(base + path)).headers.get('x-content-type-options'), 'nosniff', path);
  }
  // a port that is taken is reported as such, not as a crash
  const { start } = await import('../server.js');
  await assert.rejects(start(port), { code: 'EADDRINUSE' });
}));

test('a word the lists cannot turn into a card does not take the pages down', () => withServer(async ({ base }) => {
  const { openDb, setSettings } = await import('../lib/db.js');
  const { fetchList, removeList } = await import('../lib/wordlists.js');
  const db = openDb();
  setSettings({ listNewPerDay: 5 });
  // a look-alike kept from an old version: its characters are 的, but it is filed under another key,
  // so the list thinks 的 is still waiting and the database then refuses a second card with those characters
  db.prepare("INSERT INTO notes(hanzi, card_key, created_at) VALUES('的', '的#99', 0)").run();
  await fetchList('hsk-1', { download: async () => 'No.,Word,Pinyin,Meaning\n1,的,de,of\n' }, db);
  const errors = [], realError = console.error;
  console.error = (...a) => errors.push(a);
  try {
      for (const path of ['/api/state', '/api/review/next', '/api/review/counts', '/api/lists']) assert.equal((await fetch(base + path)).status, 200, path);
    assert.match(String(errors[0]?.[0]), /word lists could not add/);       // printed for debugging …
    // … and said on the pages, since nobody watches the terminal
    const lists = await (await fetch(base + '/api/lists')).json(), next = await (await fetch(base + '/api/review/next')).json();
    assert.match(lists.problem, /could not be added.*UNIQUE/);
    assert.equal(next.listProblem, lists.problem);
    // once the cause is gone, so is the message
    db.prepare("DELETE FROM notes WHERE card_key = '的#99'").run();
    assert.equal((await (await fetch(base + '/api/lists')).json()).problem, null);
  } finally {
    console.error = realError;
    removeList('hsk-1', db); db.prepare("DELETE FROM notes WHERE card_key = '的#99'").run();
  }
}));

test('reviewing one tag: the numbers say how many cards wait outside it', () => withServer(async ({ base }) => {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { listTags } = await import('../lib/tags.js');
  const inTag = createNote({ hanzi: '标签里', english: 'inside the tag', tags: ['scope-test'] });
  const outside = [createNote({ hanzi: '标签外', english: 'outside' }), createNote({ hanzi: '也在外', english: 'outside too' })];
  try {
    const get = async (path) => (await fetch(`${base}${path}`)).json();
    const tag = listTags().find((t) => t.name === 'scope-test').id;
    const all = await get('/api/review/counts'), scoped = await get('/api/review/counts?tag=' + tag);
    assert.equal(all.elsewhere, 0);                                         // not reviewing a tag: nothing is "outside"
    assert.equal(scoped.counts.new, 1);
    assert.equal(scoped.elsewhere, all.counts.new - 1);                     // every other new card that could be shown now
    assert.ok(scoped.elsewhere >= 2);
  } finally { [inTag, ...outside].forEach((id) => deleteNote(id)); }
}));

test('answering over HTTP: a bad grade, an unknown card and a card already answered are refused, each in its own way', () => withServer(async ({ base }) => {
  const { createNote } = await import('../lib/notes.js');
  const { openDb } = await import('../lib/db.js');
  const noteId = createNote({ hanzi: '回答', english: 'to answer' });
  const card = () => ({ ...openDb().prepare("SELECT id, reps, state FROM cards WHERE note_id = ? AND direction = 'zh2en'").get(noteId) });
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, ...(await res.json()) };
  };
  const { id } = card();
  assert.deepEqual(await post('/api/review/answer', { cardId: id, rating: 5, reps: 0 }), { status: 400, error: 'rating must be 1-4' });
  assert.equal((await post('/api/review/answer', { cardId: id, reps: 0 })).status, 400, 'no grade at all');
  assert.deepEqual(await post('/api/review/answer', { cardId: 999999, rating: 3 }), { status: 404, error: 'This card no longer exists.' });
  assert.equal(card().reps, 0, 'none of the refused answers changed the card');

  assert.deepEqual(await post('/api/review/answer', { cardId: id, rating: 3, reps: 0, mode: 'type', durationMs: 1200 }), { status: 200, ok: true });
  assert.equal(card().reps, 1);
  // the same press arriving twice (a double click, a second tab): the page saw the card at reps 0
  assert.deepEqual(await post('/api/review/answer', { cardId: id, rating: 3, reps: 0 }), { status: 409, error: 'You’ve already answered this.' });
  assert.equal(card().reps, 1, 'counted once');
  assert.equal(openDb().prepare('SELECT mode, duration_ms FROM reviews').get().mode, 'type');

  assert.deepEqual(await post('/api/review/undo'), { status: 200, cardId: id });
  assert.deepEqual(card(), { id, reps: 0, state: 0 }, 'undo puts the card back');
  assert.deepEqual(await post('/api/review/undo'), { status: 200, cardId: null }, 'nothing left to undo');
}));

test('a changed word list over the routes: counted in the state, shown, set aside or taken in, and recorded', () => withServer(async ({ base }) => {
  const { fetchList, removeList } = await import('../lib/wordlists.js');
  const { checkLists } = await import('../lib/list-updates.js');
  const db = (await import('../lib/db.js')).openDb();
  const get = async (path) => (await fetch(base + path)).json();
  const post = async (path, body = {}) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const V1 = 'No.,Word,Pinyin,Meaning\n1,橙子,chéngzi,orange\n', V2 = 'No.,Word,Pinyin,Meaning\n1,橙子,chéngzi,orange (the fruit)\n', V3 = V2 + '2,柠檬,níngméng,lemon\n';
  const source = (text, etag) => async (entry, known) => (known === etag ? { unchanged: true } : { text, etag });
  await fetchList('hsk-1', { download: source(V1, '"1"') }, db);
  try {
    assert.equal((await get('/api/state')).listUpdates, 0);
    assert.equal((await get('/api/lists/hsk-1/update')).update, null);
    assert.equal((await post('/api/lists/hsk-1/update')).status, 409, 'nothing is waiting');
    await checkLists({ download: source(V2, '"2"'), force: true }, db);
    assert.equal((await get('/api/state')).listUpdates, 1);
    assert.deepEqual(await get('/api/lists/waiting'), { listUpdates: 1 });
    const { update } = await get('/api/lists/hsk-1/update');
    assert.deepEqual(update.items.map((i) => [i.hanzi, i.kind, i.card]), [['橙子', 'changed', 'none']]);
    // set aside
    const aside = await post('/api/lists/hsk-1/update', { ignore: true });
    assert.deepEqual([aside.status, aside.list.update, aside.list.changesRecorded], [200, null, 1]);
    assert.equal((await get('/api/state')).listUpdates, 0);
    // a further change: taken in
    await checkLists({ download: source(V3, '"3"'), force: true }, db);
    const taken = await post('/api/lists/hsk-1/update');
    assert.deepEqual([taken.status, taken.applied, taken.list.total], [200, 2, 2]);
    assert.equal((await post('/api/lists/hsk-1/update')).status, 409, 'a second press finds nothing waiting');
    const { changes } = await get('/api/lists/hsk-1/changes');
    assert.deepEqual(changes.map((c) => [c.hanzi, c.kind, c.applied]), [['柠檬', 'added', true], ['橙子', 'changed', true], ['橙子', 'changed', false]]);
    assert.equal((await post('/api/lists/no-such-list/update')).status, 404);
  } finally {
    removeList('hsk-1', db);
    db.exec('DELETE FROM list_changes');
    for (const n of db.prepare("SELECT id FROM notes WHERE hanzi IN ('橙子', '柠檬')").all()) (await import('../lib/notes.js')).deleteNote(n.id, db);
  }
}));

test('many cards from a file over the routes; only those routes accept a request larger than the usual limit', () => withServer(async ({ base }) => {
  const db = (await import('../lib/db.js')).openDb();
  const post = async (path, body) => { const r = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const text = 'Word,Meaning\n橙子,orange\n柠檬,\n';
  try {
    const seen = await post('/api/notes/file/preview', { text });
    assert.deepEqual([seen.status, seen.counts.new, seen.counts.guessed], [200, 2, 1]);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM notes WHERE hanzi IN ('橙子', '柠檬')").get().n, 0, 'looking adds nothing');
    assert.equal((await post('/api/notes/file/preview', {})).status, 400);
    assert.equal((await post('/api/notes/file/preview', { text: 'no Chinese here' })).status, 400);
    const done = await post('/api/notes/file', { text, tags: ['citrus'] });
    assert.deepEqual([done.status, done.added], [200, 2]);
    assert.equal((await post('/api/notes/file', { text })).status, 409, 'nothing new the second time');
    // a file of 1.5 MB: more than an ordinary request may be, and fine here
    const big = 'Word,Meaning\n' + '橙子,orange and a long explanation that fills the line up to a fair length\n'.repeat(20000);
    assert.ok(Buffer.byteLength(big) > 1.5e6);
    const bigSeen = await post('/api/notes/file/preview', { text: big });
    assert.deepEqual([bigSeen.status, bigSeen.counts.rows, bigSeen.counts.have, bigSeen.counts.twice], [200, 20000, 1, 19999]);
    assert.equal((await post('/api/notes', { hanzi: '大', english: big })).status, 413, 'every other route keeps the usual limit');
  } finally {
    const { deleteNote } = await import('../lib/notes.js');
    for (const n of db.prepare("SELECT id FROM notes WHERE hanzi IN ('橙子', '柠檬')").all()) deleteNote(n.id, db);
  }
}));

test('the launcher tells the app from another program on its port', async () => {
  const { isOurs } = await import('../scripts/launch.js');
  const { createServer } = await import('node:http');
  await withServer(async ({ base }) => {
    assert.equal((await (await fetch(base + '/api/state')).json()).app, 'mandarinmaxxing');
    assert.equal(await isOurs(base), true);
  });
  // another program answering on the port: a web page, some other JSON, another app of the same family
  const other = async (answer, type = 'application/json') => {
    const server = createServer((req, res) => { res.writeHead(200, { 'content-type': type }); res.end(answer); });
    await new Promise((done) => server.listen(0, '127.0.0.1', done));
    try { return await isOurs(`http://127.0.0.1:${server.address().port}`); } finally { await new Promise((done) => server.close(done)); }
  };
  assert.equal(await other('<html>hello</html>', 'text/html'), false);
  assert.equal(await other('{"starterCount": 16}'), false, 'a sibling app has the same fields, but not our name');
  assert.equal(await other('{"app": "spanishmaxxing"}'), false);
  assert.equal(await other('null'), false);
  // nothing answers at all, or it takes too long
  assert.equal(await isOurs('http://127.0.0.1:1'), false);
  assert.equal(await isOurs('http://x', { ask: () => new Promise((_, no) => setTimeout(() => no(new Error('timed out')), 20)) }), false);
});

test('a busy port is said in one sentence by npm start and by the sandbox, which wipes nothing before it has looked', async () => {
  const { createServer } = await import('node:http');
  const { spawnSync } = await import('node:child_process');
  const { existsSync, readFileSync } = await import('node:fs');
  const holder = createServer((req, res) => res.end('busy'));
  await new Promise((done) => holder.listen(0, '127.0.0.1', done));
  const port = String(holder.address().port);
  const box = mkdtempSync(path.join(tmpdir(), 'mandarin-sandbox-'));
  writeFileSync(path.join(box, 'user.db'), 'the deck of a sandbox that is still open');
  const root = new URL('../', import.meta.url);
  const run = (script, args = []) => spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8', timeout: 20000,
    env: { ...process.env, PORT: port, MANDARIN_SANDBOX_DIR: box, MANDARIN_NO_BROWSER: '1' } });
  const plain = (r) => r.status === 1 && r.stderr.includes(`Port ${port} is already in use`) && !/\n\s+at /.test(r.stderr); // a sentence, not a page of error text
  try {
    const started = run('server.js');
    assert.ok(plain(started), started.stderr);
    assert.ok(started.stderr.includes(`http://localhost:${port}`), 'with the address to open');
    for (const option of ['--reset', '--copy']) {
      const sandbox = run('scripts/sandbox.js', [option]);
      assert.ok(plain(sandbox) && sandbox.stderr.includes('Nothing was wiped or copied.'), `${option}: ${sandbox.stderr}`);
      assert.equal(readFileSync(path.join(box, 'user.db'), 'utf8'), 'the deck of a sandbox that is still open', `${option}: the open sandbox keeps its deck`);
    }
    const again = run('scripts/sandbox.js');
    assert.ok(plain(again) && !again.stderr.includes('wiped'), again.stderr);
    assert.ok(existsSync(path.join(box, 'user.db')));
  } finally {
    await new Promise((done) => holder.close(done));
    rmSync(box, { recursive: true, force: true });
  }
});
