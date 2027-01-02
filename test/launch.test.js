// Setting up on a bad connection: what is kept of a download (scripts/download.js), and what happens
// to a file that arrived damaged (scripts/setup.js). Also the scripts around the app: the sandbox's --copy,
// a Chrome that never starts (scripts/browser.js) and install.sh. The launcher's own tests are in server.test.js.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { download } from '../scripts/download.js';
import { openBrowser } from '../scripts/browser.js';

const folder = (name) => mkdtempSync(path.join(process.env.MANDARIN_DATA_DIR, name + '-'));

test('a download is kept only when complete, and a silent connection is given up', async () => {
  const dir = folder('download'), file = path.join(dir, 'words.txt');
  const server = createServer((req, res) => {
    if (req.url === '/missing') { res.writeHead(404); res.end(); return; }
    res.writeHead(200, { 'content-length': 10 });
    res.write('12345');
    if (req.url === '/whole') setTimeout(() => res.end('67890'), 60);
    if (req.url === '/cut') setTimeout(() => res.destroy(), 20);
    // '/silent': the other half never comes
  });
  await new Promise((ready) => server.listen(0, '127.0.0.1', ready));
  const at = (name) => `http://127.0.0.1:${server.address().port}/${name}`;
  try {
    await assert.rejects(download(at('missing'), file), /404/);
    await assert.rejects(download(at('cut'), file), /Could not download/);
    await assert.rejects(download(at('silent'), file, { quiet: 100 }), /nothing arrived/);
    assert.deepEqual(readdirSync(dir), [], 'nothing is left behind that looks like a file');
    await assert.rejects(download(at('whole'), file, { most: 9 }), /larger than/);
    assert.deepEqual(readdirSync(dir), []);
    await download(at('whole'), file, { quiet: 2000, most: 10 });
    assert.equal(readFileSync(file, 'utf8'), '1234567890');
  } finally { server.closeAllConnections(); server.close(); }
});

test('--copy leaves the sandbox as it was when there is no deck to copy, and replaces it when there is', () => {
  // The script alone in a folder of its own: it looks for the real deck beside itself, and must not find yours.
  const app = folder('sandbox-copy'), box = path.join(app, 'box'), deck = path.join(box, 'user.db'), real = path.join(app, 'data', 'user.db');
  for (const dir of ['scripts', 'lib', 'data', 'box']) mkdirSync(path.join(app, dir));
  writeFileSync(path.join(app, 'package.json'), '{"type":"module"}');
  for (const file of ['scripts/sandbox.js', 'lib/throwaway.js']) writeFileSync(path.join(app, file), readFileSync(new URL('../' + file, import.meta.url)));
  writeFileSync(path.join(app, 'server.js'), 'export const startInTerminal = async () => {};');
  const run = () => spawnSync(process.execPath, [path.join(app, 'scripts', 'sandbox.js'), '--copy'], { env: { ...process.env, PORT: '0', MANDARIN_SANDBOX_DIR: box }, encoding: 'utf8', timeout: 20000 });
  writeFileSync(deck, 'what the sandbox held');
  assert.match(run().stderr, /no real deck to copy/);
  assert.equal(readFileSync(deck, 'utf8'), 'what the sandbox held');
  writeFileSync(real, 'not a deck');
  assert.notEqual(run().status, 0);
  assert.equal(readFileSync(deck, 'utf8'), 'what the sandbox held', 'nor is it wiped when the copying fails');
  rmSync(real);
  const db = new DatabaseSync(real); db.exec("CREATE TABLE t(x); INSERT INTO t VALUES('mine')"); db.close();
  assert.equal(run().status, 0);
  const copy = new DatabaseSync(deck, { readOnly: true });
  assert.equal(copy.prepare('SELECT x FROM t').get().x, 'mine'); copy.close();
  assert.deepEqual(readdirSync(box), ['user.db']);
});

test('a Chrome that starts but never says where it listens is given up, not waited for', async () => {
  const dir = folder('chrome'), mute = path.join(dir, 'chrome');
  writeFileSync(mute, '#!/bin/sh\nexec sleep 20\n'); chmodSync(mute, 0o755);
  await assert.rejects(openBrowser({ chrome: mute, dir, width: 1, height: 1, patience: 200 }), /Chrome did not start/);
  await assert.rejects(openBrowser({ chrome: path.join(dir, 'none'), dir, width: 1, height: 1 }), /ENOENT/);
});

test('setup: a damaged download is deleted, and the dictionary you had stays', async () => {
  const { REF_SCHEMA } = await import('../lib/db.js');
  const dir = folder('setup'), raw = path.join(dir, 'raw'), dictionary = path.join(dir, 'reference.db');
  mkdirSync(raw);
  // the dictionary you had: one word, so that it shows whether a failed run emptied it
  const entries = () => {
    const db = new DatabaseSync(dictionary);
    try { return db.prepare('SELECT COUNT(*) AS n FROM dict').get().n; } finally { db.close(); }
  };
  const db = new DatabaseSync(dictionary);
  db.exec(REF_SCHEMA.replaceAll('ref.', ''));
  db.exec("INSERT INTO dict(simp, trad, pinyin, defs) VALUES('好', '好', 'hao3', 'good')");
  db.close();
  const files = { cedict: path.join(raw, 'cedict.txt.gz'), hanzi: path.join(raw, 'makemeahanzi.txt'), hsk: path.join(raw, 'hsk.json') };
  const run = () => spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/setup.js', import.meta.url))],
    { env: { ...process.env, MANDARIN_DATA_DIR: dir, MANDARIN_REF_DB: dictionary }, encoding: 'utf8' });

  // Pretend files with the shape of the real ones, and enough rows to pass for them.
  const many = (n, make) => Array.from({ length: n }, (_, i) => make(i));
  const good = {
    cedict: gzipSync(many(60000, (i) => `詞${i} 词${i} [ci2] /word ${i}/`).join('\n')),
    hanzi: many(6000, (i) => JSON.stringify({ character: `字${i}`, definition: 'character', pinyin: ['zì'] })).join('\n'),
    hsk: JSON.stringify(many(6000, (i) => ({ simplified: `词${i}`, level: ['new-1'], frequency: i + 1, forms: [{ transcriptions: { pinyin: 'cí' }, meanings: ['word'] }] }))),
  };
  // [which file is damaged, what is in it]
  for (const [bad, content] of [
    ['cedict', '<html>Log in to the café network</html>'],              // not compressed at all
    ['cedict', good.cedict.subarray(0, good.cedict.length - 20)],      // cut short
    ['cedict', gzipSync('詞 词 [ci2] /word/\n'.repeat(500))],            // readable, but far too few entries
    ['hanzi', good.hanzi + '\n{"character": '],                        // a line that makes no sense
    ['hanzi', many(6000, () => '"a line that is not a character"').join('\n')], // lines that make sense, but are not characters
    ['hanzi', good.hanzi.split('\n').slice(0, 500).join('\n')],        // far too few characters
    ['hsk', '<html>Log in to the café network</html>'],
    ['hsk', '{"message": "Not Found"}'],                                // not a list
    ['hsk', JSON.stringify(many(6000, (i) => ({ word: i })))],          // a list, but not of these words
    ['hsk', JSON.stringify(JSON.parse(good.hsk).slice(0, 500))],       // far too few words
  ]) {
    for (const name of Object.keys(files)) writeFileSync(files[name], name === bad ? content : good[name]);
    const r = run();
    assert.equal(r.status, 1, `${bad}: ${r.stdout}`);
    assert.match(r.stderr, /could not be read .* It was deleted/);
    assert.deepEqual(Object.keys(files).filter((name) => !existsSync(files[name])), [bad], 'only the damaged one is deleted');
    assert.equal(entries(), 1, 'the dictionary is as it was');
  }

  // and with three good files the same script builds the dictionary, so the runs above failed for the reason given
  for (const name of Object.keys(files)) writeFileSync(files[name], good[name]);
  const built = run();
  assert.equal(built.status, 0, built.stderr);
  assert.equal(entries(), 60000);
});

// install.sh is run for real, but its download is a small made-up app (MANDARIN_TARBALL), and everything happens in a throwaway folder.
test('install.sh: a first installation, an update that keeps what is yours, a download that is cut short, and one cut off half-way that resumes', { skip: process.platform === 'win32' }, () => {
  const dir = folder('install'), app = path.join(dir, 'app'), script = readFileSync(new URL('../install.sh', import.meta.url));
  const at = (...names) => path.join(app, ...names), has = (...names) => existsSync(at(...names)), read = (...names) => readFileSync(at(...names), 'utf8');
  /** Packs these files as GitHub does: inside one folder. The two scripts install.sh runs only say that they ran. */
  const pack = (name, files) => {
    const from = path.join(dir, name);
    for (const [file, text] of Object.entries({ 'package.json': '{ "name": "mandarinmaxxing" }', 'scripts/libraries.js': "console.log('LIBRARIES checked');",
      'scripts/setup.js': "console.log('DICTIONARY ' + process.argv[2]);", ...files })) {
      mkdirSync(path.dirname(path.join(from, file)), { recursive: true });
      writeFileSync(path.join(from, file), text);
    }
    execFileSync('tar', ['-czf', `${from}.tar.gz`, '-C', dir, name]);
    return `${from}.tar.gz`;
  };
  // given through standard input, as `curl … | bash` does; HOME is the throwaway folder too, in case anything goes there
  const install = (tarball) => spawnSync('bash', [], { input: script, cwd: dir, encoding: 'utf8', timeout: 20000,
    env: { PATH: `${path.dirname(process.execPath)}:${process.env.PATH}`, HOME: dir, MANDARIN_DIR: app, MANDARIN_TARBALL: `file://${tarball}` } });

  const first = install(pack('one', { 'lib/a.js': 'old', 'lib/gone.js': 'x', 'server.js': '1' }));
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /LIBRARIES checked[^]*DICTIONARY --if-missing/);
  assert.deepEqual([read('lib', 'a.js'), has('lib', 'gone.js')], ['old', true]);

  mkdirSync(at('data')); writeFileSync(at('data', 'user.db'), 'my cards'); writeFileSync(at('.env'), 'my key'); writeFileSync(at('mine.txt'), 'my file');
  const mine = () => [read('data', 'user.db'), read('.env'), read('mine.txt')];
  const two = pack('two', { 'lib/a.js': 'new', 'server.js': '2', 'data/user.db': 'theirs', '.env': 'theirs' }), half = path.join(dir, 'half.tar.gz');
  writeFileSync(half, readFileSync(two).subarray(0, 120));
  const cut = install(half);
  assert.equal(cut.status, 1);
  assert.match(cut.stderr, /download is incomplete. Nothing was changed/);
  assert.deepEqual([read('lib', 'a.js'), ...mine()], ['old', 'my cards', 'my key', 'my file']);

  const update = install(two);
  assert.equal(update.status, 0, update.stderr);
  assert.deepEqual([read('lib', 'a.js'), has('lib', 'gone.js'), read('server.js')], ['new', false, '2'], 'a file the new version no longer has is gone');
  assert.deepEqual(mine(), ['my cards', 'my key', 'my file']);
  assert.equal(has('.update.part'), false);

  rmSync(app, { recursive: true }); mkdirSync(app); writeFileSync(at('thesis.txt'), 'x');
  const taken = install(two);
  assert.equal(taken.status, 1);
  assert.match(taken.stderr, /already exists and holds something else/);
  assert.deepEqual(readdirSync(app), ['thesis.txt']);

  // A first installation that was cut off while its files were being moved into place: some are there, package.json
  // (which goes last) is not, and .update.part says the folder is ours. Running it again finishes the job.
  rmSync(app, { recursive: true }); mkdirSync(at('lib'), { recursive: true }); mkdirSync(at('.update.part'));
  writeFileSync(at('lib', 'a.js'), 'half');
  const resumed = install(two);
  assert.equal(resumed.status, 0, resumed.stderr);
  assert.deepEqual([read('lib', 'a.js'), read('server.js'), has('package.json'), has('.update.part')], ['new', '2', true, false]);
});

test('every environment variable the app reads is explained in the guide', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const read = (file) => readFileSync(path.join(root, file), 'utf8');
  const code = ['server.js', 'install.sh', 'start.command',
    ...['lib', 'scripts'].flatMap((dir) => readdirSync(path.join(root, dir)).filter((f) => f.endsWith('.js')).map((f) => path.join(dir, f)))];
  // how a variable is read: process.env.NAME or process.env['NAME'] in JavaScript, $NAME or ${NAME} in a shell script,
  // and env: 'NAME' for an AI provider's key
  const names = new Set(code.flatMap((file) => [...read(file).matchAll(/process\.env(?:\.|\[')([A-Z][A-Z_0-9]*)|\$\{?(MANDARIN_[A-Z_]+)|env: '([A-Z_]+)'/g)].map((m) => m[1] || m[2] || m[3])));
  assert.ok(names.size >= 15, 'the variables were found: ' + [...names].join(' '));
  // The section is the part of the guide between its heading and the next one. Only the first column of its table
  // counts (what is between the first two | of a row): a name that is merely mentioned in another row explains nothing.
  const section = read('docs/HOW_IT_WORKS.md').split('### Environment variables')[1].split('\n### ')[0];
  const firstColumn = section.split('\n').filter((line) => line.startsWith('| ')).map((line) => line.split('|')[1]).join('\n');
  const missing = [...names].filter((name) => !new RegExp('`' + name + '(=1)?`').test(firstColumn));
  assert.deepEqual(missing, []);
});
