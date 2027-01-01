// Compares this app with its sibling (Mandarinmaxxing and Spanishmaxxing), file by file.
//
//   npm run compare                      the sibling is looked for in the folder beside this one
//   npm run compare -- /path/to/sibling  ...or where you say
//   npm run compare -- --done            after reading: remember that both apps were compared as they are now
//
// It only reads. Nothing in the other app is changed, and nothing here except, with --done, the
// small file scripts/last-comparison.json.
//
// What it prints, for the two lists in scripts/shared-files.js:
//   nearly identical files   every line that still differs once the app names, the language names
//                            and the port numbers are set aside. Read them: each is either a
//                            difference that is meant, or a fix one app has and the other lacks.
//   same-design files        which of them changed in either app since the last comparison, with
//                            the messages of the commits. How many lines differ says nothing for
//                            these files: they are written for each language. Somebody has to read
//                            the changes.
//
// It makes the comparison quick. It does not replace reading the changes.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEARLY_IDENTICAL, SAME_DESIGN } from './shared-files.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const APPS = ['Mandarinmaxxing', 'Spanishmaxxing'];
const MARK = path.join('scripts', 'last-comparison.json'); // { here, sibling }: the commit of each app at the last comparison

/**
 * The text with everything that is bound to differ between the two apps replaced by the same
 * word in both: the app's name, the language's name, and the port numbers (4747 here, 4757 there).
 * Two files that are "the same" then really are the same text.
 */
export function neutral(text) {
  return text
    .replace(/mandarinmaxxing|spanishmaxxing/gi, 'APP')
    .replace(/mandarin|spanish|chinese|hanzi/gi, 'LANG')
    .replace(/\b47[45]\d\b/g, 'PORT');
}

/**
 * The lines that differ between two texts: [{ side: 'here' | 'there', line, text }], in order.
 * It finds the longest run of lines the two have in common, in the same order (the "longest common
 * subsequence"), and everything outside it is a difference. That is what the `diff` program does;
 * it is written out here so the script needs no other program.
 */
export function diffLines(here, there) {
  const a = here.split('\n'), b = there.split('\n');
  // common[i][j]: how many lines the rest of a (from i) and the rest of b (from j) have in common
  const common = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i][j] = a[i] === b[j] ? common[i + 1][j + 1] + 1 : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; }
    else if (j >= b.length || (i < a.length && common[i + 1][j] >= common[i][j + 1])) { out.push({ side: 'here', line: i + 1, text: a[i] }); i++; }
    else { out.push({ side: 'there', line: j + 1, text: b[j] }); j++; }
  }
  return out;
}

/**
 * Runs git in a folder and gives back what it printed, or null if it failed (the folder is not a git repository, say).
 * `git status` normally also saves what it learnt in the repository's own index file. GIT_OPTIONAL_LOCKS=0
 * tells it not to: the other app is only read, and a commit being made there at that moment is not disturbed.
 */
function git(dir, ...args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } });
  return r.status === 0 ? r.stdout.trim() : null;
}

/** The code files git keeps track of in a folder, without the tests: the files one of the two lists should name. */
function codeFiles(dir) {
  const listed = git(dir, 'ls-files');
  if (listed === null) return null;
  return listed.split('\n').filter((f) => /\.(js|css|html|sh|command|json)$/.test(f)
    && !f.startsWith('test/') && f !== 'package-lock.json' && f !== MARK.split(path.sep).join('/'));
}

/**
 * What changed in one file of one app since a commit: { commits: ['abc1234 message', ...], uncommitted }.
 * With no commit to start from, the latest commit that touched the file.
 */
function changesTo(dir, file, since) {
  const log = since ? git(dir, 'log', '--format=%h %s', `${since}..HEAD`, '--', file) : git(dir, 'log', '-1', '--format=%h %s', '--', file);
  return { commits: log ? log.split('\n') : [], uncommitted: Boolean(git(dir, 'status', '--porcelain', '--', file)) };
}

/**
 * The comparison itself, as data (the printing is in report()):
 *   here, there   the two app folders
 *   nearly, design  the two lists of files (scripts/shared-files.js, unless a test hands over its own)
 *   mark          { here, sibling }: the commits of the last comparison, or null
 */
export function compare({ here, there, nearly = NEARLY_IDENTICAL, design = SAME_DESIGN, mark = null }) {
  const read = (dir, file) => (existsSync(path.join(dir, file)) ? readFileSync(path.join(dir, file), 'utf8') : null);
  const result = { identical: [], differing: [], missing: [], changed: [], unlisted: [], history: true, since: null };

  for (const file of nearly) {
    const mine = read(here, file), theirs = read(there, file);
    if (mine === null || theirs === null) { result.missing.push({ file, inHere: mine !== null, inThere: theirs !== null }); continue; }
    const lines = diffLines(neutral(mine), neutral(theirs));
    if (lines.length) result.differing.push({ file, lines }); else result.identical.push(file);
  }

  // A mark is only used if both commits still exist (a history that was rewritten loses them).
  const known = (dir, commit) => Boolean(commit) && git(dir, 'cat-file', '-e', `${commit}^{commit}`) !== null;
  const since = mark && known(here, mark.here) && known(there, mark.sibling) ? mark : null;
  result.since = since;
  result.history = git(here, 'rev-parse', 'HEAD') !== null && git(there, 'rev-parse', 'HEAD') !== null;
  for (const file of design) {
    const inHere = existsSync(path.join(here, file)), inThere = existsSync(path.join(there, file));
    if (!inHere || !inThere) { result.missing.push({ file, inHere, inThere }); continue; }
    if (!result.history) continue;
    const mine = changesTo(here, file, since?.here), theirs = changesTo(there, file, since?.sibling);
    // with a mark: only the files something happened to. Without one: every file, with its latest commit.
    if (!since || mine.commits.length || theirs.commits.length || mine.uncommitted || theirs.uncommitted) result.changed.push({ file, here: mine, there: theirs });
  }

  // A file both apps have that neither list names: the lists have fallen behind.
  const mine = codeFiles(here), theirs = codeFiles(there);
  if (mine && theirs) {
    const named = new Set([...nearly, ...design]);
    result.unlisted = mine.filter((f) => theirs.includes(f) && !named.has(f));
  }
  return result;
}

/** Prints the comparison for a person to read. */
function report(r, names) {
  const say = (text = '') => console.log(text);
  say(`here = ${names.here}, there = ${names.there}`);
  say();
  say(`Nearly identical files: ${r.identical.length} the same, ${r.differing.length} with differences`);
  for (const { file, lines } of r.differing) {
    say(`\n  ${file} (${lines.length} ${lines.length === 1 ? 'line' : 'lines'})`);
    for (const l of lines) say(`    ${l.side.padEnd(5)} ${String(l.line).padStart(4)}  ${l.text.trim().slice(0, 150)}`);
  }
  say();
  if (!r.history) say('Same-design files: the history of one of the apps could not be read (is git installed, and is each folder a git repository?).');
  else {
    say(r.since ? `Same-design files changed since the last comparison: ${r.changed.length}` : 'Same-design files, with the latest commit in each app (no comparison has been recorded yet):');
    for (const c of r.changed) {
      say(`\n  ${c.file}`);
      for (const [side, app] of [['here', c.here], ['there', c.there]]) {
        for (const commit of app.commits) say(`    ${side.padEnd(5)} ${commit}`);
        if (app.uncommitted) say(`    ${side.padEnd(5)} (changes not committed yet)`);
      }
    }
  }
  if (r.missing.length) {
    say('\nListed in scripts/shared-files.js, but not in both apps:');
    for (const m of r.missing) say(`  ${m.file}: ${m.inHere ? '' : `missing in ${names.here}`}${!m.inHere && !m.inThere ? ', ' : ''}${m.inThere ? '' : `missing in ${names.there}`}`);
  }
  if (r.unlisted.length) {
    say('\nIn both apps, but in neither list of scripts/shared-files.js (add each to one):');
    for (const f of r.unlisted) say(`  ${f}`);
  }
  say('\nThis shows where to look. It does not replace reading the changes.');
  say('When you have read them: npm run compare -- --done');
}

// Only when run as a script: the tests import the functions above without starting a comparison.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), done = args.includes('--done'), given = args.find((a) => !a.startsWith('--'));
  const hereName = APPS.find((a) => a.toLowerCase() === path.basename(ROOT).toLowerCase()) ?? path.basename(ROOT);
  const other = APPS.find((a) => a !== hereName) ?? APPS[1];
  const there = path.resolve(given ?? path.join(ROOT, '..', other));
  if (!existsSync(path.join(there, 'package.json'))) {
    console.error(`The other app was not found at ${there}.\nSay where it is: npm run compare -- /path/to/${other}`);
    process.exit(1);
  }
  const markFile = path.join(ROOT, MARK);
  if (done) {
    const mark = { here: git(ROOT, 'rev-parse', 'HEAD'), sibling: git(there, 'rev-parse', 'HEAD') };
    if (!mark.here || !mark.sibling) { console.error('The current commit of one of the apps could not be read, so nothing was recorded.'); process.exit(1); }
    writeFileSync(markFile, JSON.stringify(mark, null, 2) + '\n');
    console.log(`Recorded in ${MARK}: ${hereName} at ${mark.here.slice(0, 7)}, ${path.basename(there)} at ${mark.sibling.slice(0, 7)}.`);
  } else {
    let mark = null;
    try { mark = JSON.parse(readFileSync(markFile, 'utf8')); } catch { /* no comparison recorded yet, or the file is not readable: compare from the start */ }
    report(compare({ here: ROOT, there, mark }), { here: hereName, there: path.basename(there) });
  }
}
