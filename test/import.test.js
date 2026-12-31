// The import script (scripts/import-deck.js), run the way you run it: as a program of its own,
// given a file. It writes into the same throwaway deck as this test, which then looks at the result.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { crc32, deflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDb, setSettings } from '../lib/db.js';

const SCRIPT = fileURLToPath(new URL('../scripts/import-deck.js', import.meta.url));
/** Runs the script on a file; the program inherits MANDARIN_DATA_DIR, so it opens this test's deck. */
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const file = (name, bytes) => { const at = path.join(process.env.MANDARIN_DATA_DIR, name); writeFileSync(at, bytes); return at; };
const notes = () => openDb().prepare('SELECT hanzi, english, source, needs_check FROM notes ORDER BY id').all().map((n) => ({ ...n }));

/**
 * A zip archive, built by hand so the test needs no zip program. files: [[name, text, compress?], …]
 * A zip is each file's bytes behind a small header, then a table of contents ("central directory")
 * with one entry per file saying where it starts, then a closing record saying where the table is.
 */
function zip(files) {
  const parts = [], table = [];
  let offset = 0;
  for (const [name, text, compress = false] of files) {
    const raw = Buffer.from(text), data = compress ? deflateRawSync(raw) : raw, nameBytes = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(compress ? 8 : 0, 8);
    header.writeUInt32LE(crc32(raw), 14); header.writeUInt32LE(data.length, 18); header.writeUInt32LE(raw.length, 22);
    header.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0); entry.writeUInt16LE(20, 4); entry.writeUInt16LE(20, 6); entry.writeUInt16LE(compress ? 8 : 0, 10);
    entry.writeUInt32LE(crc32(raw), 16); entry.writeUInt32LE(data.length, 20); entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28); entry.writeUInt32LE(offset, 42);
    parts.push(header, nameBytes, data);
    table.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const tableBytes = Buffer.concat(table), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(tableBytes.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, tableBytes, end]);
}

const card = (chinese, text) => `<card><chinese lang="zh">${chinese}</chinese><text>${text}</text></card>`;
const DECK = `<?xml version="1.0"?><deck>
  ${card('你好', 'hello &amp; welcome')}
  ${card('&#x732B;', '  a   &quot;cat&quot; ')}
  ${card('谢谢', '')}
  ${card('你好！', 'the same card again')}
  ${card('no chinese here', 'x')}
</deck>`;

test('importing a deck: from a zip with other files in it, or from the bare .xml; running it twice adds nothing', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  // as a Mac zips a folder: its own extras first, another file, and the deck compressed
  const archive = file('deck.zip', zip([['__MACOSX/._deck.xml', 'junk'], ['notes/readme.txt', 'not the deck'], ['notes/deck.xml', DECK, true]]));
  const first = run(archive);
  assert.equal(first.status, 0, first.stderr);
  assert.match(first.stdout, /imported 3 notes \(1 had no translation and were auto-filled; flagged to check\), skipped 2/);
  const made = notes();
  assert.deepEqual(made.map((n) => [n.hanzi, n.source]), [['你好', 'import'], ['猫', 'import'], ['谢谢', 'import']]);
  assert.equal(made[0].english, 'hello & welcome', '&amp; is read back as &');
  assert.equal(made[1].english, 'a "cat"', 'spaces tidied, and 猫 written as &#x732B; is read');
  assert.deepEqual(made.map((n) => n.needs_check), [0, 0, 1], 'only the card whose translation the dictionary had to guess is flagged');
  assert.ok(made[2].english.length > 0);
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM cards').get().n, 9, 'three cards for each');

  assert.match(run(archive).stdout, /imported 0 notes .* skipped 5/, 'what you already have is left alone');
  assert.equal(notes().length, 3);

  // the same deck as a plain file, with one more card; and a zip whose files are not compressed
  const more = DECK.replace('</deck>', card('再见', 'goodbye') + '</deck>');
  assert.match(run(file('deck.xml', more)).stdout, /imported 1 notes .* skipped 5/);
  assert.match(run(file('stored.zip', zip([['deck.xml', more.replace('再见', '明天')]]))).stdout, /imported 1 notes/);
  assert.deepEqual(notes().slice(3).map((n) => n.hanzi), ['再见', '明天']);
});

test('importing: no file, or a zip without a deck, says so and changes nothing', () => {
  const none = run();
  assert.equal(none.status, 1);
  assert.match(none.stderr, /usage: npm run import/);
  const empty = run(file('empty.zip', zip([['folder/', '']])));
  assert.equal(empty.status, 1);
  assert.match(empty.stderr, /holds no deck/);
  assert.equal(notes().length, 0);
});
