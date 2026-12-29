// Pinyin and answer-checking helpers. The page uses all of them; the server (lib/dictionary.js) uses
// the character helpers and the tone-mark table. The browser can only load files inside public/,
// so shared code lives here and the server imports it from this folder. One copy means the tests
// in test/text.test.js exercise exactly the code the page runs.
// Nothing in this file touches the page or the database: plain functions, text in, text out.

export const HAN = /\p{Script=Han}/u;
/** Just the Chinese characters of a string, as an array: "你好！" -> ["你", "好"] */
export const hanChars = (s) => [...s].filter((c) => HAN.test(c));
/** What makes a card "the same card": its Chinese characters only, so 你好 and 你好！ share a key. */
export const cardKey = (s) => hanChars(String(s ?? '')).join('');

/**
 * Does this pinyin have exactly one syllable per Chinese character of `hanzi`?  ('nǐ hǎo', '你好') -> true
 * Used to decide whether pinyin from the AI can be trusted. Empty pinyin never fits: ''.split(' ')
 * gives one empty piece, which a plain count would mistake for one syllable.
 */
export function pinyinFits(pinyin, hanzi) {
  const syllables = String(pinyin ?? '').trim().split(/\s+/).filter(Boolean);
  return syllables.length > 0 && syllables.length === hanChars(String(hanzi ?? '')).length;
}

// For each vowel: its four tone-marked forms, then the plain one.
export const MARKS = { a: 'āáǎàa', e: 'ēéěèe', i: 'īíǐìi', o: 'ōóǒòo', u: 'ūúǔùu', 'ü': 'ǖǘǚǜü' };
const MARK_TO_BASE = {}; // 'ǎ' -> ['a', 3]
for (const [base, row] of Object.entries(MARKS)) {
  [...row].forEach((ch, i) => { if (i < 4) MARK_TO_BASE[ch] = [base, i + 1]; });
}

/**
 * Pinyin reduced to its bare letters, for searching: "Huáng máo", "huang2 mao2" and "huangmao"
 * all become "huangmao". Tone marks, tone numbers, spaces and capitals are dropped, and ü (also
 * typed as v or u:) becomes u, so that whatever way you type a sound finds it.
 */
export function plainPinyin(s) {
  return String(s ?? '').toLowerCase().replace(/u:|v/g, 'ü')
    .normalize('NFD')            // splits "á" into "a" plus a separate accent character…
    .replace(/[^a-z]/g, '');     // …which is then dropped with everything else that is not a letter
}

/** Tone (1-4, or 5 for neutral) of a syllable written with a tone mark: "hǎo" -> 3 */
export function toneOf(syl) {
  for (const ch of syl.toLowerCase()) if (MARK_TO_BASE[ch]) return MARK_TO_BASE[ch][1];
  return 5;
}

/**
 * Typed pinyin cut into its runs of letters, each with the tone number that follows it if there is
 * one: "Ni3 hao3" -> ["ni3", "hao3"], "nǐ hǎo" -> ["nǐ", "hǎo"]. Capitals do not matter, and
 * "v" or "u:" (how ü is typed on a keyboard without it) count as ü.
 */
const pinyinRuns = (s) => s.toLowerCase().replace(/u:|v/g, 'ü').match(/[a-züāáǎàēéěèīíǐìōóǒòūúǔùǖǘǚǜ]+[1-5]?/g) || [];

/**
 * Breaks typed pinyin into what can be compared:
 *   letters  the sounds with tones removed and everything joined: "nihao"
 *   tones    one tone per syllable, when the syllables can be told apart; otherwise null
 *   marked   the tones that were written (neutral ones left out), in order
 * Syllables can be told apart when they are separated by spaces or each end in a number
 * ("nǐ hǎo", "ni3hao3"). In "nǐhǎo" they cannot: the text is one run with two tone marks, and
 * working out where one syllable ends would need a full table of Mandarin syllables.
 */
function parsePinyin(s) {
  const runs = pinyinRuns(s);
  let letters = '', countable = true;
  const tones = [], marked = [];
  for (const run of runs) {
    const number = /[1-5]$/.test(run) ? Number(run.at(-1)) : 0;
    const found = [];
    for (const ch of number ? run.slice(0, -1) : run) {
      if (MARK_TO_BASE[ch]) { letters += MARK_TO_BASE[ch][0]; found.push(MARK_TO_BASE[ch][1]); } else letters += ch;
    }
    if (number) found.push(number);
    if (found.length > 1) countable = false; // several tones in one run: more than one syllable in it
    tones.push(found[0] || 5);
    marked.push(...found.filter((t) => t !== 5));
  }
  return { letters, tones: countable ? tones : null, marked };
}

/**
 * Marks a typed answer against a card. The answer may be characters or pinyin.
 * Returns 'ok', 'near' (right sounds, wrong or missing tones), 'no', or null when nothing was typed.
 */
export function checkTyped(typed, { hanzi, pinyin }) {
  typed = typed.trim();
  if (!typed) return null;
  const han = hanChars(typed).join('');
  if (han) return han === hanChars(hanzi).join('') ? 'ok' : 'no';
  const answer = parsePinyin(typed), card = parsePinyin(pinyin);
  if (answer.letters !== card.letters) return 'no';
  const same = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);
  // Syllable by syllable when both sides can be counted the same way…
  if (answer.tones && card.tones && answer.tones.length === card.tones.length) return same(answer.tones, card.tones) ? 'ok' : 'near';
  // …otherwise (tone marks typed without spaces) compare the written tones in order.
  return same(answer.marked, card.marked) ? 'ok' : 'near';
}

/**
 * A typed answer cut into pieces, each marked against the card, so the page can show exactly
 * where it went wrong:  [{ text, mark }]  with mark 'ok', 'tone' (right sound, wrong or missing
 * tone) or 'wrong'.
 * Pieces can only be matched to the card when both have the same number of them: one typed
 * syllable per syllable of the card ("ni3 hao3", "ni3hao3"), or one character per character.
 * Otherwise (tone marks typed without spaces, a syllable missing) the answer comes back as a
 * single piece with mark null: it is still shown, just not marked part by part.
 */
export function compareTyped(typed, { hanzi, pinyin }) {
  typed = typed.trim();
  const whole = [{ text: typed, mark: null }];
  const han = hanChars(typed);
  if (han.length) {
    const want = hanChars(hanzi);
    if (han.length !== want.length) return whole;
    return han.map((ch, i) => ({ text: ch, mark: ch === want[i] ? 'ok' : 'wrong' }));
  }
  const pieces = pinyinRuns(typed);
  const want = pinyin.trim().split(/\s+/).filter(Boolean);
  if (pieces.length !== want.length) return whole;
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    const got = parsePinyin(pieces[i]), card = parsePinyin(want[i]);
    // two tone marks in one piece: it is more than one syllable. Also true of a card whose pinyin was
    // written without spaces ("nǐhǎo"): its syllables cannot be told apart either.
    if (!got.tones || !card.tones) return whole;
    let mark = 'ok';
    if (got.letters !== card.letters) mark = 'wrong';
    else if (got.tones[0] !== card.tones[0]) mark = 'tone';
    out.push({ text: pieces[i], mark });
  }
  return out;
}
