// Setting up on a bad connection: what is kept of a download (scripts/download.js), and what happens
// to a file that arrived damaged (scripts/setup.js). The launcher's own tests are in server.test.js.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { createServer } from 'node:http';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { download } from '../scripts/download.js';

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
    await download(at('whole'), file, { quiet: 2000 });
    assert.equal(readFileSync(file, 'utf8'), '1234567890');
  } finally { server.closeAllConnections(); server.close(); }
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
