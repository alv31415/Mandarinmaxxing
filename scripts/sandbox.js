// A safe copy of the app for trying things out. It runs on its own port with its own data
// folder (data/sandbox/), so nothing you do here can touch your real deck in data/user.db.
//
//   npm run sandbox              start with whatever the sandbox held last time (empty the first time)
//   npm run sandbox -- --reset   wipe the sandbox first: see the app as a brand-new user would
//   npm run sandbox -- --copy    replace the sandbox with a copy of your real deck, to test on real data
//   npm run sandbox -- --no-ai   switch Claude off for this run, so nothing you try can spend credits
//                                (can be combined with --reset or --copy)
//
// It works by setting two environment variables that lib/db.js reads, then starting the normal server.
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL = path.join(ROOT, 'data');
const BOX = path.join(REAL, 'sandbox');
const args = process.argv.slice(2);
const unknown = args.filter((a) => !['--reset', '--copy', '--no-ai'].includes(a));
if (unknown.length) { console.error(`unknown option ${unknown.join(' ')}\nusage: npm run sandbox [-- --reset | --copy] [--no-ai]`); process.exit(1); }

const wipe = () => { for (const f of ['user.db', 'user.db-wal', 'user.db-shm']) rmSync(path.join(BOX, f), { force: true }); };
mkdirSync(BOX, { recursive: true });
if (args.includes('--reset') || args.includes('--copy')) wipe();
if (args.includes('--copy')) {
  if (!existsSync(path.join(REAL, 'user.db'))) { console.error('There is no real deck to copy yet.'); process.exit(1); }
  // VACUUM INTO writes a complete, consistent copy even while the real app is running.
  const real = new DatabaseSync(path.join(REAL, 'user.db'), { readOnly: true });
  real.exec(`VACUUM INTO '${path.join(BOX, 'user.db').replaceAll("'", "''")}'`);
  real.close();
  console.log('Sandbox now holds a copy of your real deck.');
}

process.env.MANDARIN_DATA_DIR = BOX;                             // the sandbox's own cards and reviews
process.env.MANDARIN_REF_DB = path.join(REAL, 'reference.db');   // share the dictionary instead of copying 14 MB
process.env.MANDARIN_SANDBOX = '1';                              // makes the page show a "sandbox" label
process.env.PORT ||= '4748';
if (args.includes('--no-ai')) process.env.MANDARIN_NO_AI = '1';        // lib/claude.js then behaves as if there were no key
console.log('SANDBOX: changes here do not affect your real deck.'
  + (process.env.MANDARIN_NO_AI === '1' ? ' Claude is switched off.' : ' Claude still uses your real key and credits (add --no-ai to switch it off).'));
const { start } = await import('../server.js'); // imported only now, so it sees the variables set above
await start();
