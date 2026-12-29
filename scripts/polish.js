// One-off helper: asks the AI to correct the dictionary-guessed pinyin on your notes (context matters:
// 得 is de/dé/děi) and to translate notes flagged as guesses.
// Usage: node scripts/polish.js          asks before sending anything
//        node scripts/polish.js --yes    no question (for use from another script)
// Only pinyin that is still exactly the dictionary's guess is sent: pinyin you corrected by hand,
// or that an AI or a word list already gave, is left alone.
import { createInterface } from 'node:readline/promises';
import { openDb, tx, getSettings } from '../lib/db.js';
import { polishPinyin } from '../lib/prompts.js';
import { pinyinFits, autoPinyin } from '../lib/dictionary.js';

const db = openDb();
const all = db.prepare('SELECT id, hanzi, pinyin, english, needs_check FROM notes ORDER BY id').all();
const notes = all.filter((n) => n.needs_check || n.pinyin === autoPinyin(n.hanzi));
if (!notes.length) { console.log('Nothing to polish: no card still has the dictionary\'s guessed pinyin or a guessed translation.'); process.exit(0); }
const settings = getSettings(db), requests = Math.ceil(notes.length / 60);
console.log(`${notes.length} of your ${all.length} cards would be sent to the AI (${settings.models[settings.provider]}) in ${requests} request${requests === 1 ? '' : 's'}. This uses your API credits and changes your real deck.`);
if (!process.argv.includes('--yes')) {
  const ask = createInterface({ input: process.stdin, output: process.stdout });
  const reply = await ask.question('Go ahead? Type yes to continue: ');
  ask.close();
  if (reply.trim().toLowerCase() !== 'yes') { console.log('Nothing was sent.'); process.exit(0); }
}
let changed = 0, translated = 0;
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
  tx(db, () => {
    for (const c of res.data.cards) {
      const n = batch.find((x) => x.id === c.id);
      if (!n) continue;
      const py = c.pinyin.trim().toLowerCase();
      if (pinyinFits(py, n.hanzi) && py !== n.pinyin && n.pinyin === autoPinyin(n.hanzi)) { // never over pinyin that is not the dictionary's guess
        db.prepare('UPDATE notes SET pinyin = ? WHERE id = ?').run(py, n.id); changed++;
        console.log(`  ${n.hanzi}: ${n.pinyin} → ${py}`);
      }
      if (n.needs_check && c.english.trim()) {
        db.prepare('UPDATE notes SET english = ? WHERE id = ?').run(c.english.trim(), n.id); translated++;
        console.log(`  ${n.hanzi}: translated as "${c.english.trim()}"`);
      }
    }
  });
}
console.log(`pinyin corrected on ${changed} notes, ${translated} translations filled in`);
