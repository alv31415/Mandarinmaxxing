// The tests can never use your real cards or keys (lib/throwaway.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const url = (file) => new URL(file, import.meta.url).href;
/** Loads a file of the app in a program of its own, as `node --test` would, with these settings. Loading opens nothing by itself. */
function load(file, settings, { as = 'test' } = {}) {
  const env = { ...process.env, ...settings };
  for (const name of ['MANDARIN_DATA_DIR', 'MANDARIN_ENV_FILE', 'MANDARIN_SANDBOX_DIR', 'NODE_TEST_CONTEXT']) if (!(name in settings)) delete env[name];
  if (as === 'test') env.NODE_TEST_CONTEXT = 'child-v8';
  return spawnSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url(file))}); console.log('loaded');`], { env, encoding: 'utf8', timeout: 20000 });
}

test('a test that would use a deck, an .env or a sandbox outside the temporary folder is stopped before it does', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'mandarin-throwaway-'));
  try {
    const safe = { MANDARIN_DATA_DIR: dir, MANDARIN_ENV_FILE: path.join(dir, '.env') };
    for (const [why, file, settings] of [
      ['nothing was named, so the real deck', '../lib/db.js', {}],
      ['another folder of yours', '../lib/db.js', { MANDARIN_DATA_DIR: path.join(path.dirname(process.execPath), 'my-cards') }],
      ['the temporary folder left again', '../lib/db.js', { MANDARIN_DATA_DIR: path.join(dir, '..', '..', 'my-cards') }],
      ['the real .env', '../lib/ai.js', { MANDARIN_DATA_DIR: dir }],
      ['the real sandbox, whose deck --reset deletes', '../scripts/sandbox.js', { ...safe, PORT: '0', MANDARIN_NO_BROWSER: '1' }],
    ]) {
      const r = load(file, settings);
      assert.equal(r.status, 1, why);
      assert.match(r.stderr, /Stopped: a test was about to use/, why);
      assert.equal(r.stdout, '', `${why}: stopped before anything else was done`); // the sandbox script would have said that it starts, after its wiping
    }
    assert.match(load('../lib/ai.js', safe).stdout, /loaded/);
    assert.match(load('../lib/db.js', {}, { as: 'app' }).stdout, /loaded/, 'the app itself is not stopped');
    // a test file run by itself, without `node --test`
    const alone = path.join(dir, 'alone.test.js');
    writeFileSync(alone, `await import(${JSON.stringify(url('../lib/db.js'))});`);
    const env = { ...process.env }; delete env.NODE_TEST_CONTEXT; delete env.MANDARIN_DATA_DIR;
    assert.match(spawnSync(process.execPath, [alone], { env, encoding: 'utf8', timeout: 20000 }).stderr, /Stopped: a test/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
