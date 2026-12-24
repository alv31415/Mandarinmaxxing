// What the double-click launcher runs (start.command on a Mac): prepares the app
// the first time, starts it and opens it in the browser. It can also be run by hand:
//   node scripts/launch.js
// It is `npm install` and `npm run setup` (each once) followed by `npm start`, for someone who
// never uses a terminal.
import { existsSync, readFileSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  const { dependencies } = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  if (Object.keys(dependencies).some((name) => !existsSync(path.join(ROOT, 'node_modules', name)))) {
    console.log('Preparing the app (first time only)…');
    const r = spawnSync('npm install --no-audit --no-fund', { cwd: ROOT, stdio: 'inherit', shell: true });
    // The app runs without the AI libraries (only the AI features need them), so carry on.
    if (r.status !== 0) console.warn('The installation could not finish (offline?). The app still opens; only the AI features will be missing.');
  }
  // Builds the dictionary if it is not there yet; does nothing otherwise. Run with this same Node.
  const built = spawnSync(process.execPath, ['scripts/setup.js', '--if-missing'], { cwd: ROOT, stdio: 'inherit' });
  if (built.status !== 0) console.warn('The dictionary could not be built (offline?). The app opens, but without pinyin, breakdowns or suggestions until it is: open the app again when you are online.');

  const { start } = await import('../server.js');
  const port = Number(process.env.PORT) || 4747;
  let server;
  try {
    server = await new Promise((resolve, reject) => {
      process.once('uncaughtException', reject); // "address already in use" arrives this way
      start(port).then((s) => { process.removeListener('uncaughtException', reject); resolve(s); });
    });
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
