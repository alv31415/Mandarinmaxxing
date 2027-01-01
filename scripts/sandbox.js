// A safe copy of the app for trying things out. It runs on its own port with its own data
// folder (data/sandbox/), so nothing you do here can touch your real deck in data/user.db.
//
//   npm run sandbox              start with whatever the sandbox held last time (empty the first time)
//   npm run sandbox -- --reset   wipe the sandbox first: see the app as a brand-new user would
//   npm run sandbox -- --copy    replace the sandbox with a copy of your real deck, to test on real data
//   npm run sandbox -- --no-ai   switch the AI off for this run, so nothing you try can spend credits
//                                (can be combined with --reset or --copy)
//
// It works by setting two environment variables that lib/db.js reads, then starting the normal server.
import { existsSync, mkdirSync, renameSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { throwawayInTests } from '../lib/throwaway.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL = path.join(ROOT, 'data');
// The tests put it in a temporary folder. One that did not would be stopped here: --reset and --copy delete the deck in this folder (lib/throwaway.js).
const BOX = throwawayInTests(process.env.MANDARIN_SANDBOX_DIR || path.join(REAL, 'sandbox'));
const args = process.argv.slice(2);
const unknown = args.filter((a) => !['--reset', '--copy', '--no-ai'].includes(a));
if (unknown.length) { console.error(`unknown option ${unknown.join(' ')}\nusage: npm run sandbox [-- --reset | --copy] [--no-ai]`); process.exit(1); }

process.env.PORT ||= '4748';
/** Can the sandbox's port be listened on? False when something already does, which is nearly always a sandbox left open. */
const portFree = (port) => new Promise((resolve) => {
  const probe = createServer();
  probe.once('error', () => resolve(false)).listen(port, '127.0.0.1', () => probe.close(() => resolve(true)));
});
// Asked before anything is wiped. A sandbox that is still open has the deck's files in use, and
// --reset or --copy would delete them from under it: it would go on showing cards that no longer
// exist anywhere, and this run would then fail to start on the busy port anyway.
if (!(await portFree(Number(process.env.PORT)))) {
  console.error(`Port ${process.env.PORT} is already in use: a sandbox is probably open already. Open http://localhost:${process.env.PORT}, or stop it first.`
    + (args.includes('--reset') || args.includes('--copy') ? ' Nothing was wiped or copied.' : ''));
  process.exit(1);
}

const wipe = () => { for (const f of ['user.db', 'user.db-wal', 'user.db-shm']) rmSync(path.join(BOX, f), { force: true }); };
mkdirSync(BOX, { recursive: true });
if (args.includes('--reset') && !args.includes('--copy')) wipe();
if (args.includes('--copy')) {
  if (!existsSync(path.join(REAL, 'user.db'))) { console.error('There is no real deck to copy yet.'); process.exit(1); }
  // VACUUM INTO writes a complete, consistent copy even while the real app is running. It goes under another
  // name first: only when it is complete does it take the place of what the sandbox held.
  const part = path.join(BOX, 'copy.part');
  rmSync(part, { force: true }); // VACUUM INTO refuses to write over a file, such as one left by a run that was cut off
  const real = new DatabaseSync(path.join(REAL, 'user.db'), { readOnly: true });
  real.prepare('VACUUM INTO ?').run(part);
  real.close();
  wipe();
  renameSync(part, path.join(BOX, 'user.db'));
  console.log('Sandbox now holds a copy of your real deck.');
}

process.env.MANDARIN_DATA_DIR = BOX;                             // the sandbox's own cards and reviews
process.env.MANDARIN_REF_DB = path.join(REAL, 'reference.db');   // share the dictionary instead of copying 14 MB
process.env.MANDARIN_SANDBOX = '1';                              // makes the page show a "sandbox" label
if (args.includes('--no-ai')) process.env.MANDARIN_NO_AI = '1';        // lib/ai.js then behaves as if there were no key
console.log('SANDBOX: changes here do not affect your real deck.'
  + (process.env.MANDARIN_NO_AI === '1' ? ' The AI is switched off.' : ' The AI still uses your real key and credits (add --no-ai to switch it off).'));
const { startInTerminal } = await import('../server.js'); // imported only now, so it sees the variables set above
await startInTerminal(); // if the port was taken in the moment since the check above, this says so in a sentence too
