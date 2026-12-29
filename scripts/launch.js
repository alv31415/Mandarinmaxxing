// What the double-click launcher runs (start.command on a Mac): prepares the app
// the first time, starts it and opens it in the browser. It can also be run by hand:
//   node scripts/launch.js
// It is `npm install` (the first time, and again when an update changed the libraries) and
// `npm run setup` (once) followed by `npm start`, for someone who never uses a terminal.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureLibraries } from './libraries.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** The command that opens an address in the default browser on each system: [program, arguments]. */
export function openCommand(url, platform = process.platform) {
  if (platform === 'darwin') return ['open', [url]];
  if (platform === 'win32') return ['cmd', ['/c', 'start', '""', url]]; // "" is the window title `start` expects first
  return ['xdg-open', [url]];
}

/** Is this Node new enough? The app needs the SQLite that is built into Node 24. */
export const nodeOk = (version = process.versions.node) => Number(version.split('.')[0]) >= 24;

async function main() {
  if (!nodeOk()) {
    console.error(`Node.js 24 or newer is needed (you have ${process.versions.node}). Install it from https://nodejs.org and open the app again.`);
    process.exit(1);
  }
  // Installs the libraries the first time, and again when an update asks for other versions (scripts/libraries.js).
  // The app runs without the AI libraries (only the AI features need them), so carry on if it fails.
  const libraries = ensureLibraries();
  if (!libraries.ok) {
    console.warn(libraries.problem === 'missing'
      ? 'The installation could not finish (offline?). The app still opens; only the AI features will be missing.'
      : 'The newer libraries could not be installed (offline?). The app still opens with the ones it has; if an AI feature fails, open the app again when you are online.');
  }
  // Builds the dictionary if it is not there yet; does nothing otherwise. Run with this same Node.
  const built = spawnSync(process.execPath, ['scripts/setup.js', '--if-missing'], { cwd: ROOT, stdio: 'inherit' });
  if (built.status !== 0) console.warn('The dictionary could not be built (offline?). The app opens, but without pinyin, breakdowns or suggestions until it is: open the app again when you are online.');

  const { start } = await import('../server.js');
  const port = Number(process.env.PORT) || 4747;
  let server;
  try {
    server = await start(port); // fails with "address already in use" when the app is open already
  } catch (e) {
    if (e.code !== 'EADDRINUSE') throw e;
    console.log('The app was already open: showing it in the browser.');
  }
  const url = `http://localhost:${port}`;
  if (!process.env.MANDARIN_NO_BROWSER) {
    const [program, args] = openCommand(url);
    spawn(program, args, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).on('error', () => {
      console.log(`Open this address in your browser: ${url}`);
    }).unref();
  }
  if (!server) process.exit(0);
  console.log('\nTo switch the app off, close this window.');
}

// Run only when started directly, not when a test imports the helpers above.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
