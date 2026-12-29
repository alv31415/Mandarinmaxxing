// Imports a flashcard export (.zip containing a <deck> XML, or the .xml itself) into your notes.
// Usage: npm run import -- "/path/to/deck.zip"
// Existing notes are left alone, so it is safe to re-run.
import { readFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';
import { openDb } from '../lib/db.js';
import { createNote } from '../lib/notes.js';

const file = process.argv[2];
if (!file) { console.error('usage: npm run import -- <deck.zip | deck.xml>'); process.exit(1); }

/**
 * Minimal zip reader: returns the bytes of the deck inside the archive.
 * A zip ends with a table of contents (the "central directory"): one entry per file, with its name,
 * its size and where in the archive it starts. The deck is the first .xml file listed there, or
 * failing that the first real file; the "__MACOSX" extras a Mac adds to a zip are skipped.
 */
function firstZipEntry(buf) {
  if (buf.length < 4 || buf.readUInt32LE(0) !== 0x04034b50) return buf; // not a zip: assume raw xml
  const entries = [];
  let at = buf.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])); // the first entry of the table of contents
  while (at >= 0 && at + 46 <= buf.length && buf.readUInt32LE(at) === 0x02014b50) {
    const nameLen = buf.readUInt16LE(at + 28), extraLen = buf.readUInt16LE(at + 30), commentLen = buf.readUInt16LE(at + 32);
    entries.push({
      method: buf.readUInt16LE(at + 10), size: buf.readUInt32LE(at + 20), offset: buf.readUInt32LE(at + 42),
      name: buf.toString('utf8', at + 46, at + 46 + nameLen),
    });
    at += 46 + nameLen + extraLen + commentLen;
  }
  const files = entries.filter((e) => !e.name.endsWith('/') && !e.name.startsWith('__MACOSX/') && e.size > 0);
  const entry = files.find((e) => e.name.toLowerCase().endsWith('.xml')) ?? files[0];
  if (!entry) { console.error('That zip holds no deck.'); process.exit(1); }
  // the file's bytes follow a small header of its own, whose length is written inside it
  const start = entry.offset + 30 + buf.readUInt16LE(entry.offset + 26) + buf.readUInt16LE(entry.offset + 28);
  const data = buf.subarray(start, start + entry.size);
  return entry.method === 0 ? data : inflateRawSync(data);
}

const unescapeXml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&amp;/g, '&');

const xml = firstZipEntry(readFileSync(file)).toString('utf8');
const db = openDb();
let added = 0, skipped = 0, blank = 0;
for (const m of xml.matchAll(/<card>\s*<chinese[^>]*>([\s\S]*?)<\/chinese>\s*<text[^>]*>([\s\S]*?)<\/text>\s*<\/card>/g)) {
  const hanzi = unescapeXml(m[1]).trim(), english = unescapeXml(m[2]).trim().replace(/\s+/g, ' ');
  try {
    createNote({ hanzi, english, source: 'import', needsCheck: english ? 0 : 1 }, db);
    added++; if (!english) blank++;
  } catch (e) { if (e.status === 409 || e.status === 400) skipped++; else throw e; }
}
console.log(`imported ${added} notes (${blank} had no translation and were auto-filled; flagged to check), skipped ${skipped}`);
