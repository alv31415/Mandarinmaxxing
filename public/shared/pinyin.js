// Pinyin and answer-checking helpers used by BOTH the server (lib/hanzi.js) and the page.
// The browser can only load files inside public/, so code that both sides need lives here and
// the server imports it from this folder. One copy means the tests cover the code that really runs.
// Nothing in this file touches the page or the database: plain functions, text in, text out.

export const HAN = /\p{Script=Han}/u;
/** Just the Chinese characters of a string, as an array: "你好！" -> ["你", "好"] */
export const hanChars = (s) => [...s].filter((c) => HAN.test(c));

// For each vowel: its four tone-marked forms, then the plain one.
export const MARKS = { a: 'āáǎàa', e: 'ēéěèe', i: 'īíǐìi', o: 'ōóǒòo', u: 'ūúǔùu', 'ü': 'ǖǘǚǜü' };
const MARK_TO_BASE = {}; // 'ǎ' -> ['a', 3]
for (const [base, row] of Object.entries(MARKS)) {
  [...row].forEach((ch, i) => { if (i < 4) MARK_TO_BASE[ch] = [base, i + 1]; });
}

/** Tone (1-4, or 5 for neutral) of a syllable written with a tone mark: "hǎo" -> 3 */
export function toneOf(syl) {
  for (const ch of syl.toLowerCase()) if (MARK_TO_BASE[ch]) return MARK_TO_BASE[ch][1];
  return 5;
}

/**
 * Comparison form of pinyin, so differently typed answers can be compared:
 * "nǐ hǎo", "ni3 hao3" and "Ni3hao3" all become "ni3hao3". With { tones: false }: "nihao".
 */
export function normalizePinyin(s, { tones = true } = {}) {
  let out = '';
  const syllables = s.toLowerCase().replace(/u:|v/g, 'ü').split(/[^a-zü1-5āáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+/);
  for (const syl of syllables) {
    if (!syl) continue;
    if (/[1-5]$/.test(syl)) { out += tones ? syl : syl.slice(0, -1); continue; } // already numbered: "hao3"
    let tone = 5, base = '';
    for (const ch of syl) {
      if (MARK_TO_BASE[ch]) { base += MARK_TO_BASE[ch][0]; tone = MARK_TO_BASE[ch][1]; } else base += ch;
    }
    out += tones ? base + tone : base;
  }
  return out;
}

/**
 * Marks a typed answer against a card. The answer may be characters or pinyin.
 * Returns 'ok', 'near' (right syllables, wrong tones), 'no', or null when nothing was typed.
 */
export function checkTyped(typed, { hanzi, pinyin }) {
  typed = typed.trim();
  if (!typed) return null;
  const han = hanChars(typed).join('');
  if (han) return han === hanChars(hanzi).join('') ? 'ok' : 'no';
  if (normalizePinyin(typed) === normalizePinyin(pinyin)) return 'ok';
  if (normalizePinyin(typed, { tones: false }) === normalizePinyin(pinyin, { tones: false })) return 'near';
  return 'no';
}
