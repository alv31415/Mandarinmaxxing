// The app's libraries (the folder node_modules/): are the installed ones the ones this version of
// the app asks for? Used by the launcher (scripts/launch.js) every time the app is opened, and by
// the installer (install.sh), so both go by the same rule.
//
// The list of libraries and their exact versions is in package.json and package-lock.json. After a
// successful `npm install` a fingerprint of those two files is written to node_modules/.installed-for.
// (A fingerprint, or hash, is a short code worked out from a file's contents: change one letter of
// the file and the code is different.) Later, if the fingerprint of the files no longer matches the
// one written down, an update has changed the list, and the libraries are installed again.
// Looking only at whether the folders exist would miss that: the folder of an old version is still a folder.
//
// Run by hand:  node scripts/libraries.js   (installs if needed; exits with 1 if that failed)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const marker = (root) => path.join(root, 'node_modules', '.installed-for');
const read = (file) => (existsSync(file) ? readFileSync(file, 'utf8') : '');

/** The fingerprint of the list of libraries this copy of the app asks for. */
export function fingerprint(root = ROOT) {
  return createHash('sha256').update(read(path.join(root, 'package.json'))).update('\n').update(read(path.join(root, 'package-lock.json'))).digest('hex');
}

/** What is wrong with the installed libraries: 'missing' (one is not there), 'outdated' (installed for another version of the app), or null. */
export function librariesProblem(root = ROOT) {
  const { dependencies = {} } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  if (Object.keys(dependencies).some((name) => !existsSync(path.join(root, 'node_modules', name)))) return 'missing';
  return read(marker(root)).trim() === fingerprint(root) ? null : 'outdated';
}

// Without the internet, npm on its own settings keeps trying for over a minute before it gives up,
// and that wait would come back on every start until the install succeeds. So it is told to try
// again once only, and soon (it then gives up in about a second when the internet cannot be found),
// and the whole install is stopped after TOO_LONG: a connection that accepts requests and never
// answers (some hotel and café networks) must not keep the app from opening.
const QUICK = '--fetch-retries=1 --fetch-retry-mintimeout=1000 --fetch-retry-maxtimeout=3000';
const TOO_LONG = { missing: 10 * 60 * 1000, outdated: 2 * 60 * 1000 }; // the first install may be slow; an update's is small, and the app works without it
const npmInstall = (root, problem = 'missing') => spawnSync(`npm install --no-audit --no-fund ${QUICK}`, {
  cwd: root, stdio: 'inherit', shell: true, timeout: TOO_LONG[problem], killSignal: 'SIGKILL',
}).status === 0;

/**
 * Installs the libraries if they are missing or outdated. Returns { problem, ok }:
 * `problem` is what was found (null: nothing to do), `ok` whether the libraries are right now.
 * `install` and `log` are replaceable so the tests need neither npm nor the internet.
 */
export function ensureLibraries(root = ROOT, { install = npmInstall, log = console.log } = {}) {
  const problem = librariesProblem(root);
  if (!problem) return { problem, ok: true };
  log(problem === 'missing' ? 'Preparing the app (first time only)…' : 'This version of the app uses newer libraries: installing them…');
  if (!install(root, problem)) return { problem, ok: false };
  // Written only after success, and worked out after the install (npm may tidy package-lock.json):
  // a failed install is simply tried again the next time.
  writeFileSync(marker(root), fingerprint(root) + '\n');
  return { problem, ok: true };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(ensureLibraries().ok ? 0 : 1);
}
