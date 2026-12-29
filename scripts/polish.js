// One-off helper: asks the AI to correct the dictionary-guessed pinyin on your notes (context matters:
// 得 is de/dé/děi) and to translate notes flagged as guesses.
// Usage: node scripts/polish.js          asks before sending anything
//        node scripts/polish.js --yes    no question (for use from another script)
// Only pinyin that is still exactly the dictionary's guess is sent: pinyin you corrected by hand,
// or that an AI or a word list already gave, is left alone.
// A card is sent once. Which cards the AI has been through is remembered in the deck (the row
// "polished" of the settings table: card id -> its Chinese), so running this again only sends cards
// that are new or whose Chinese changed since. Without that, a card whose guessed pinyin the AI
// agreed with would look unpolished for ever and be paid for on every run.
// Before the first change, a complete copy of the deck is saved next to it.
import { createInterface } from 'node:readline/promises';
import path from 'node:path';
import { openDb, tx, getSettings, DATA_DIR } from '../lib/db.js';
import { polishPinyin } from '../lib/prompts.js';
import { pinyinFits, autoPinyin } from '../lib/dictionary.js';

const db = openDb();
const all = db.prepare('SELECT id, hanzi, pinyin, english, needs_check, source FROM notes ORDER BY id').all();
let polished = {};
try { polished = JSON.parse(db.prepare("SELECT value FROM settings WHERE key = 'polished'").get()?.value ?? '{}'); } catch { /* unreadable: start again */ }
// A list card's pinyin came with the list. It often equals the dictionary's guess, but it is not one.
const guessed = (n) => n.source !== 'list' && n.pinyin === autoPinyin(n.hanzi);
const notes = all.filter((n) => (n.needs_check || guessed(n)) && polished[n.id] !== n.hanzi);
if (!notes.length) { console.log('Nothing to polish: every card with guessed pinyin or a guessed translation has been through the AI already.'); process.exit(0); }
const settings = getSettings(db), requests = Math.ceil(notes.length / 60);
console.log(`${notes.length} of your ${all.length} cards would be sent to the AI (${settings.models[settings.provider]}) in ${requests} request${requests === 1 ? '' : 's'}. This uses your API credits and changes your real deck.`);
if (!process.argv.includes('--yes')) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const reply = await ask.question('Go ahead? Type yes to continue: ');
  ask.close();
  if (reply.trim().toLowerCase() !== 'yes') { console.log('Nothing was sent.'); process.exit(0); }
}
const copy = path.join(DATA_DIR, `user.before-polish-${new Date().toISOString().replace(/[:.]/g, '-')}.db`);
let changed = 0, translated = 0, saved = false;
for (let i = 0; i < notes.length; i += 60) {
  const batch = notes.slice(i, i + 60);
  const res = await polishPinyin(batch.map((n) => ({
    id: n.id,
    hanzi: n.hanzi,
    pinyin_guess: n.pinyin,
    english: n.needs_check ? '' : n.english, // an auto-filled translation is not sent as if it were trusted
    english_is_guess: Boolean(n.needs_check),
  })));
  if (!res.ok) { console.error('stopped:', res.reason); process.exit(1); }
  if (!saved) { // VACUUM INTO writes a complete copy, also of changes not yet in user.db itself
    db.prepare('VACUUM INTO ?').run(copy);
    saved = true;
    console.log(`A copy of your deck as it was: ${copy}`);
  }
  tx(db, () => {
    for (const c of res.data.cards) {
      const n = batch.find((x) => x.id === c.id);
      if (!n) continue;
      const py = c.pinyin.trim().toLowerCase();
      if (pinyinFits(py, n.hanzi) && py !== n.pinyin && guessed(n)) { // never over pinyin that is not the dictionary's guess
        db.prepare('UPDATE notes SET pinyin = ? WHERE id = ?').run(py, n.id); changed++;
        console.log(`  ${n.hanzi}: ${n.pinyin} → ${py}`);
      }
      if (n.needs_check && c.english.trim()) {
        // no longer a dictionary guess, so the "check this" mark comes off
        db.prepare('UPDATE notes SET english = ?, needs_check = 0 WHERE id = ?').run(c.english.trim(), n.id); translated++;
        console.log(`  ${n.hanzi}: translated as "${c.english.trim()}"`);
      }
      polished[n.id] = n.hanzi;
    }
    // saved with each batch, so a run that stops half-way does not pay for the finished batches again
    db.prepare("INSERT INTO settings(key, value) VALUES('polished', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(polished));
  });
}
console.log(`pinyin corrected on ${changed} notes, ${translated} translations filled in`);
