// Keeps the tests away from your real cards and keys.
//
// The tests empty the deck after every test, so they must only ever run on a throwaway one. test/helpers.js sees to
// that by naming a temporary folder before the app is loaded. But that depends on the order in which files are
// loaded, which one careless import can change without anybody noticing. This is the check that does not depend
// on it: every file that decides where your data is (db.js, ai.js and scripts/sandbox.js) asks it before it touches anything.
import { realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Is this program a test, or started by one? `node --test` says so in NODE_TEST_CONTEXT; a test file can also be run by itself. */
const testing = () => Boolean(process.env.NODE_TEST_CONTEXT) || /\.test\.js$/.test(process.argv[1] ?? '');

/** Returns `place` (a file or folder) as it is, but stops a test that would use one outside the computer's temporary folder. */
export function throwawayInTests(place) {
  if (!testing()) return place;
  const inside = [tmpdir(), realpathSync(tmpdir())].some((temporary) => path.resolve(place).startsWith(temporary + path.sep));
  if (!inside) throw new Error(`Stopped: a test was about to use ${place}, which is not a throwaway place. Import test/helpers.js first, and nothing in it that loads the app.`);
  return place;
}
