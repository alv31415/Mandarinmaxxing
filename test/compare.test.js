// The comparison with the sibling app (scripts/compare-sibling.js) and its two lists of files
// (scripts/shared-files.js). The real sibling is never read here: the tests build two small pretend
// apps in a temporary folder, each with its own git history, and compare those.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { neutral, diffLines, compare } from '../scripts/compare-sibling.js';
import { NEARLY_IDENTICAL, SAME_DESIGN } from '../scripts/shared-files.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Runs git in a folder, as a made-up person (so the test does not depend on the computer's git settings). */
function git(dir, ...args) {
  const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  assert.equal(r.status, 0, `git ${args.join(' ')} failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** Writes files ({ 'lib/a.js': 'text', ... }) into a folder and commits them. Returns the commit. */
function commit(dir, files, message) {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
}

/** Two pretend apps, each a git repository with one commit. `t.after` removes them when the test ends. */
function twoApps(t, hereFiles, thereFiles) {
  const base = mkdtempSync(path.join(os.tmpdir(), 'compare-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const here = path.join(base, 'Mandarinmaxxing'), there = path.join(base, 'Spanishmaxxing');
  const start = {};
  for (const [name, dir, files] of [['here', here, hereFiles], ['sibling', there, thereFiles]]) {
    mkdirSync(dir);
    git(dir, 'init', '-q');
    start[name] = commit(dir, files, 'first');
  }
  return { here, there, start };
}

test('the app’s name, the language’s name and the port are the same word in both apps', () => {
  assert.equal(neutral('Mandarinmaxxing opens on 4747 with your Chinese cards'), neutral('Spanishmaxxing opens on 4757 with your Spanish cards'));
  assert.equal(neutral('note.hanzi'), neutral('note.spanish'));
  assert.equal(neutral('const MANDARIN_DATA_DIR'), neutral('const SPANISH_DATA_DIR'));
  // a number that only looks like a port, and any other word, stay as they are
  assert.equal(neutral('wait 14747 ms for pinyin'), 'wait 14747 ms for pinyin');
  assert.notEqual(neutral('tones'), neutral('stress'));
});

test('the line comparison names each differing line, its side and its number', () => {
  assert.deepEqual(diffLines('a\nb\nc', 'a\nb\nc'), []);
  assert.deepEqual(diffLines('a\nb\nc', 'a\nX\nc'), [{ side: 'here', line: 2, text: 'b' }, { side: 'there', line: 2, text: 'X' }]);
  assert.deepEqual(diffLines('a\nc', 'a\nb\nc'), [{ side: 'there', line: 2, text: 'b' }]);
  assert.deepEqual(diffLines('a\nb\nc', 'a\nc'), [{ side: 'here', line: 2, text: 'b' }]);
  // a line added at the top does not make every line after it count as different
  assert.deepEqual(diffLines('a\nb\nc', 'new\na\nb\nc'), [{ side: 'there', line: 1, text: 'new' }]);
});

test('every file in the two lists exists, and none is in both', () => {
  for (const file of [...NEARLY_IDENTICAL, ...SAME_DESIGN]) assert.ok(existsSync(path.join(ROOT, file)), `${file} is listed in scripts/shared-files.js but does not exist`);
  const both = NEARLY_IDENTICAL.filter((f) => SAME_DESIGN.includes(f));
  assert.deepEqual(both, []);
  assert.equal(new Set(NEARLY_IDENTICAL).size, NEARLY_IDENTICAL.length, 'a file is listed twice under "nearly identical"');
  assert.equal(new Set(SAME_DESIGN).size, SAME_DESIGN.length, 'a file is listed twice under "same design"');
});

test('a nearly identical file that differs only by the app’s own words counts as the same', (t) => {
  const { here, there } = twoApps(t,
    { 'lib/a.js': '// Mandarinmaxxing on 4747\nexport const x = 1;\n', 'lib/b.js': 'const one = 1;\nconst two = 2;\n' },
    { 'lib/a.js': '// Spanishmaxxing on 4757\nexport const x = 1;\n', 'lib/b.js': 'const one = 1;\nconst two = 3;\n' });
  const r = compare({ here, there, nearly: ['lib/a.js', 'lib/b.js'], design: [] });
  assert.deepEqual(r.identical, ['lib/a.js']);
  assert.deepEqual(r.differing, [{ file: 'lib/b.js', lines: [{ side: 'here', line: 2, text: 'const two = 2;' }, { side: 'there', line: 2, text: 'const two = 3;' }] }]);
});

test('a listed file that one app lacks is reported, and so is a shared file neither list names', (t) => {
  const { here, there } = twoApps(t,
    { 'lib/a.js': 'a', 'lib/only-here.js': 'b', 'lib/new.js': 'c', 'test/new.test.js': 'd', 'README.md': 'e' },
    { 'lib/a.js': 'a', 'lib/new.js': 'c', 'test/new.test.js': 'd', 'README.md': 'e' });
  const r = compare({ here, there, nearly: ['lib/a.js', 'lib/only-here.js'], design: ['lib/gone.js'] });
  assert.deepEqual(r.missing, [{ file: 'lib/only-here.js', inHere: true, inThere: false }, { file: 'lib/gone.js', inHere: false, inThere: false }]);
  // lib/new.js is code both apps have; the test file and the README are not code the lists cover
  assert.deepEqual(r.unlisted, ['lib/new.js']);
});

test('with no comparison recorded, every same-design file is shown with its latest commit', (t) => {
  const { here, there } = twoApps(t, { 'lib/a.js': 'a', 'lib/b.js': 'b' }, { 'lib/a.js': 'a', 'lib/b.js': 'b' });
  const r = compare({ here, there, nearly: [], design: ['lib/a.js', 'lib/b.js'] });
  assert.equal(r.since, null);
  assert.deepEqual(r.changed.map((c) => c.file), ['lib/a.js', 'lib/b.js']);
  assert.match(r.changed[0].here.commits[0], /^[0-9a-f]{7,} first$/);
});

test('after a comparison is recorded, only the same-design files changed since are shown, with who changed them', (t) => {
  const { here, there, start } = twoApps(t, { 'lib/a.js': 'a', 'lib/b.js': 'b', 'lib/c.js': 'c' }, { 'lib/a.js': 'a', 'lib/b.js': 'b', 'lib/c.js': 'c' });
  const design = ['lib/a.js', 'lib/b.js', 'lib/c.js'];
  assert.deepEqual(compare({ here, there, nearly: [], design, mark: start }).changed, []);

  commit(there, { 'lib/a.js': 'a2' }, 'sibling changes a');           // committed in the other app
  writeFileSync(path.join(here, 'lib/b.js'), 'b2');                    // changed here, not committed yet
  const r = compare({ here, there, nearly: [], design, mark: start });
  assert.deepEqual(r.since, start);
  assert.equal(r.changed.length, 2);
  const [a, b] = r.changed;
  assert.equal(a.file, 'lib/a.js');
  assert.deepEqual(a.here, { commits: [], uncommitted: false });
  assert.equal(a.there.commits.length, 1);
  assert.match(a.there.commits[0], / sibling changes a$/);
  assert.equal(b.file, 'lib/b.js');
  assert.deepEqual(b.here, { commits: [], uncommitted: true });
  assert.deepEqual(b.there, { commits: [], uncommitted: false });
});

test('a recorded comparison whose commit no longer exists is ignored, not trusted', (t) => {
  const { here, there, start } = twoApps(t, { 'lib/a.js': 'a' }, { 'lib/a.js': 'a' });
  const r = compare({ here, there, nearly: [], design: ['lib/a.js'], mark: { here: start.here, sibling: '0'.repeat(40) } });
  assert.equal(r.since, null);
  assert.equal(r.changed.length, 1); // back to showing every file
});

test('comparing writes nothing in the other app, not even in its git folder', (t) => {
  const { here, there } = twoApps(t, { 'lib/a.js': 'a' }, { 'lib/a.js': 'a' });
  // the same text with a new date: an ordinary `git status` would note that in .git/index
  utimesSync(path.join(there, 'lib/a.js'), new Date(2020, 0, 1), new Date(2020, 0, 1));
  const index = () => readFileSync(path.join(there, '.git', 'index'));
  const before = index();
  compare({ here, there, nearly: [], design: ['lib/a.js'] });
  assert.ok(index().equals(before));
});

test('a folder that is not a git repository still gets its nearly identical files compared', (t) => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'compare-test-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const here = path.join(base, 'a'), there = path.join(base, 'b');
  for (const [dir, text] of [[here, 'one\n'], [there, 'two\n']]) { mkdirSync(path.join(dir, 'lib'), { recursive: true }); writeFileSync(path.join(dir, 'lib/a.js'), text); }
  const r = compare({ here, there, nearly: ['lib/a.js'], design: ['lib/a.js'] });
  assert.equal(r.history, false);
  assert.equal(r.differing.length, 1);
  assert.deepEqual(r.changed, []);
});
