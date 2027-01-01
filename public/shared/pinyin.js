// Pinyin and answer-checking helpers. The page uses all of them; the server (lib/dictionary.js) uses
// the character helpers and the tone-mark table. The browser can only load files inside public/,
// so shared code lives here and the server imports it from this folder. One copy means the tests
// in test/text.test.js exercise exactly the code the page runs.
// Nothing in this file touches the page or the database: plain functions, text in, text out.
import { align } from './align.js';

export const HAN = /\p{Script=Han}/u;
/** Just the Chinese characters of a string, as an array: "你好！" -> ["你", "好"] */
export const hanChars = (s) => [...s].filter((c) => HAN.test(c));

/**
 * What each tone sounds like, in a few words (5 is the neutral tone). Every place that describes a
 * tone takes its words from here: the Tones page and its answers, and the samples in Settings.
 * The third is "low" and no more: said on its own it dips and rises, but inside a word, which is
 * where you meet it, it mostly just stays low.
 */
export const TONE_SOUNDS = { 1: 'high and level', 2: 'rising', 3: 'low', 4: 'falling', 5: 'light and short' };
/**
 * A text character by character, each with what it counts as in a card's key: [{ ch, key }], where key is ''
 * for a character that does not count.
 *   - a Chinese character counts as itself
 *   - a letter or a digit counts, letters in capitals, and the wide ones of a Chinese keyboard ("Ｔ", "３") as
 *     ordinary ones (that is what normalize('NFKC') does)
 *   - a plus or a hash counts when it comes straight after a letter of our alphabet or a digit (or after another
 *     plus or hash that counted): C, C++ and C# are three different things. Anywhere else it is punctuation
 *   - punctuation and spaces do not count
 */
function countedChars(s) {
  const out = [];
  let last = ''; // what the character before this one counted as
  for (const ch of String(s ?? '')) {
    let key = ch;
    if (!HAN.test(ch)) {
      const plain = ch.normalize('NFKC');
      key = (plain.match(/[\p{L}\p{N}]/gu) ?? []).join('').toUpperCase();
      if (!key && /^[+#]$/.test(plain) && /[\p{Script=Latin}\p{N}+#]$/u.test(last)) key = plain;
    }
    out.push({ ch, key });
    last = key;
  }
  return out;
}

/**
 * What makes a card "the same card": its characters, letters and digits, without punctuation or spaces.
 * So 你好 and 你好！ share a key, and so do T恤 and "t 恤"; but 3D打印 is not 打印, 我叫Tom is not 我叫Tim, and
 * 学C++ is not 学C (see countedChars above for what counts). Text without any Chinese has no key ('').
 */
export function cardKey(s) {
  const text = String(s ?? '');
  if (!HAN.test(text)) return '';
  return countedChars(text).map((c) => c.key).join('');
}

/**
 * A text cut into the pieces a typed answer is compared by: [{ text, key }]. Each Chinese character is a
 * piece, and so is each run of letters or digits ("Tom", "3D", "C++"); punctuation and spaces are left out and end
 * a run. `text` is the piece as written, `key` as cardKey() counts it, so the keys joined are the card's key.
 * Empty when the text has no Chinese: that is pinyin, which is compared another way.
 */
function answerPieces(s) {
  const text = String(s ?? ''), pieces = [];
  if (!HAN.test(text)) return pieces;
  let run = null; // the run of letters and digits being read
  for (const { ch, key } of countedChars(text)) {
    const counted = HAN.test(ch) ? '' : key;
    if (!counted) run = null;
    if (HAN.test(ch)) pieces.push({ text: ch, key: ch });
    else if (counted && run) { run.text += ch; run.key += counted; }
    else if (counted) pieces.push(run = { text: ch, key: counted });
  }
  return pieces;
}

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
// A few sounds have no vowel to carry the mark, so it sits on the n or the m: 嗯 is "ǹg", 呣 is "ḿ".
// (No first tone here: Unicode has no single character for an n or m with a bar, see COMBINING below.)
const NASAL_MARKS = { n: { 2: 'ń', 3: 'ň', 4: 'ǹ' }, m: { 2: 'ḿ' } };
const MARK_TO_BASE = {}; // 'ǎ' -> ['a', 3]
for (const [base, row] of Object.entries(MARKS)) {
  [...row].forEach((ch, i) => { if (i < 4) MARK_TO_BASE[ch] = [base, i + 1]; });
}
for (const [base, row] of Object.entries(NASAL_MARKS)) for (const [tone, ch] of Object.entries(row)) MARK_TO_BASE[ch] = [base, Number(tone)];
// A tone mark written as a character of its own, after its letter. normalize('NFC') joins letter and mark
// into one character wherever Unicode has one ("a" + mark -> "ǎ"), so these are only left where it has
// none: "m̀" (呣), "n̄", "ê̌". They say the tone just the same.
const COMBINING = { '\u0304': 1, '\u0301': 2, '\u030c': 3, '\u0300': 4 };
const MARK_CHARS = Object.keys(MARK_TO_BASE).join('') + Object.keys(COMBINING).join(''); // for the patterns below

/** "lu:4" / "hao3" / "r5" / "ng4" -> "lǜ" / "hǎo" / "r" / "ǹg". The mark goes on a, else e, else the o of "ou", else the last vowel. */
export function numericToMarks(syl) {
  const m = /^([A-Za-zü:]+)([1-5])$/.exec(syl.replace(/u:/g, 'ü').replace(/U:/g, 'Ü').replace(/v/g, 'ü'));
  if (!m) return syl;
  const body = m[1], tone = Number(m[2]);
  if (tone === 5) return body;
  const lower = body.toLowerCase();
  let idx = lower.indexOf('a');
  if (idx < 0) idx = lower.indexOf('e');
  if (idx < 0) idx = lower.indexOf('ou');
  if (idx < 0) idx = Math.max(...[...'iouü'].map((v) => lower.lastIndexOf(v))); // otherwise the last vowel
  if (idx < 0) {
    // no vowel at all ("ng", "m", "hm"): the mark goes on the n or the m, as a separate mark where there is no single character
    idx = lower.search(/[nm]/);
    if (idx < 0) return body;
    const single = NASAL_MARKS[lower[idx]][tone];
    const mark = Object.keys(COMBINING).find((c) => COMBINING[c] === tone);
    return body.slice(0, idx) + (single ? (body[idx] === lower[idx] ? single : single.toUpperCase()) : body[idx] + mark) + body.slice(idx + 1);
  }
  const marked = MARKS[lower[idx]][tone - 1];
  const out = body[idx] === lower[idx] ? marked : marked.toUpperCase();
  return body.slice(0, idx) + out + body.slice(idx + 1);
}

/** Pinyin as a card keeps it, with marks where tones were typed as numbers: "ni3 hao3" -> "nǐ hǎo". Anything else is left as written. */
export const numbersToMarks = (pinyin) => String(pinyin ?? '').replace(/(?:[A-Za-zü]|[uU]:)+[1-5](?![0-9])/g, numericToMarks);

/**
 * Pinyin with its tones taken off and nothing else changed: "lǚ xíng" -> "lü xing". ü stays ü, because
 * lü and lu are different sounds (plainPinyin(), for searching, is the one that folds them together).
 */
export function toneless(s) {
  return [...String(s ?? '').normalize('NFC')].map((ch) => (ch in COMBINING ? '' : MARK_TO_BASE[ch.toLowerCase()]
    ? (ch === ch.toLowerCase() ? MARK_TO_BASE[ch][0] : MARK_TO_BASE[ch.toLowerCase()][0].toUpperCase()) : ch)).join('');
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

/** Tone (1-4, or 5 for neutral) of a syllable written with a tone mark: "hǎo" -> 3, "ǹg" -> 4 */
export function toneOf(syl) {
  for (const ch of String(syl).normalize('NFC').toLowerCase()) {
    if (MARK_TO_BASE[ch]) return MARK_TO_BASE[ch][1];
    if (COMBINING[ch]) return COMBINING[ch];
  }
  return 5;
}

/**
 * Typed pinyin cut into its runs of letters, each with the tone number that follows it if there is
 * one: "Ni3 hao3" -> ["ni3", "hao3"], "nǐ hǎo" -> ["nǐ", "hǎo"]. Capitals do not matter, and
 * "v" or "u:" (how ü is typed on a keyboard without it) count as ü. Some keyboards write ǐ as two
 * characters, an i followed by a separate accent, and a Chinese keyboard may type wide letters ("ｎｉ３"):
 * normalize('NFKC') turns both into the characters this file knows.
 */
const RUN = new RegExp(`[a-zü${MARK_CHARS}]+[1-5]?`, 'g');
export const pinyinRuns = (s) => s.normalize('NFKC').toLowerCase().replace(/u:|v/g, 'ü').match(RUN) || [];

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
      if (MARK_TO_BASE[ch]) { letters += MARK_TO_BASE[ch][0]; found.push(MARK_TO_BASE[ch][1]); }
      else if (COMBINING[ch]) found.push(COMBINING[ch]); // a mark of its own ("m̀"): a tone, and no letter
      else letters += ch;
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
  // Characters: the same card or not, as cardKey() counts it. Letters and digits are part of the answer
  // (我叫Tim is not 我叫Tom, and 我叫 alone is not either); punctuation, spaces and capitals are not.
  if (HAN.test(typed)) return cardKey(typed) === cardKey(hanzi) ? 'ok' : 'no';
  const answer = parsePinyin(typed), card = parsePinyin(pinyin);
  if (answer.letters !== card.letters) return 'no';
  const same = (a, b) => a.length === b.length && a.every((t, i) => t === b[i]);
  // Syllable by syllable when both sides can be counted the same way…
  if (answer.tones && card.tones && answer.tones.length === card.tones.length) return same(answer.tones, card.tones) ? 'ok' : 'near';
  // …otherwise the answer was typed in one run ("dongxī"). The card says where its syllables end, so the run
  // is cut into them (cutLikeCard) and each tone is compared in its place: "dongxī" for dōng xi has the right
  // tone on the wrong syllable, which is "near" and not "ok".
  const want = String(pinyin).trim().split(/\s+/).filter(Boolean).map(parsePinyin);
  // A number closing a run of several syllables ("women3") is another matter: a mark sits on its syllable,
  // but such a number may be meant for the word, so it is not held to the last syllable (the fallback below).
  let loose = false;
  const got = pinyinRuns(typed).flatMap((run) => {
    const pieces = cutLikeCard(run, want);
    if (pieces.length > 1 && /[1-5]$/.test(run)) loose = true;
    return pieces;
  }).map(parsePinyin);
  if (!loose && got.length === want.length && [...got, ...want].every((p) => p.tones?.length === 1)) {
    return same(got.map((p) => p.tones[0]), want.map((p) => p.tones[0])) ? 'ok' : 'near';
  }
  // …and when it cannot be cut that way (the card's own pinyin is written without spaces), the written tones in order.
  return same(answer.marked, card.marked) ? 'ok' : 'near';
}

const LONGEST = 300; // pieces. Lining up is (typed × answer) work, and no card is anywhere near this long.
const GAP = '_';     // stands where a character or a syllable was left out

/** What the marks of compareTyped() look like on the page (style.css draws them), for whoever wonders: on the Review page and on Help. */
export const MARKS_EXPLAINED = 'Crossed-out parts are wrong or extra, a dotted line means the wrong tone, and _ is a missing character or syllable.';

/**
 * A typed answer cut into pieces, each marked against the card, so the page can show exactly
 * where it went wrong:  [{ text, mark }]
 *   'ok'       right
 *   'tone'     the right sound with a wrong or missing tone
 *   'wrong'    not what belongs there, or one too many
 *   'missing'  "_", put in where a character or a syllable was left out
 * A piece is one character, one run of letters or digits ("Tom" in 我叫Tom), or one syllable. Pinyin typed in one run ("women", "wǒmen") is cut into
 * the card's own syllables first (cutLikeCard). The pieces are then lined up with the card's
 * (align.js), so leaving one out or typing one too many costs only that piece:
 *   我很好 for 我们很好  ->  我 _ 很 好        wo men hao for wǒ men hěn hǎo  ->  wo men _ hao
 * The marks never contradict checkTyped()'s verdict. Where they would (the card's own pinyin is
 * written without spaces, say, so its syllables cannot be told apart), the answer comes back as a
 * single piece with mark null: it is still shown, just not marked part by part.
 * When nothing typed matches anything on the card, all of it is marked wrong and no gaps are
 * shown: a row of "_" would say no more than that.
 */
export function compareTyped(typed, card) {
  typed = typed.trim();
  const verdict = checkTyped(typed, card);
  if (!verdict) return [];
  const whole = [{ text: typed, mark: null }];
  const pieces = markPieces(typed, card);
  if (!pieces) return verdict === 'ok' ? [{ text: typed, mark: 'ok' }] : whole;
  const marks = pieces.map((p) => p.mark), spoiled = marks.some((m) => m === 'wrong' || m === 'missing');
  // checkTyped() is a little more forgiving than a piece-by-piece reading ("wo3men": the tone is there,
  // one syllable late), so the verdict has the last word
  if (verdict === 'ok') return pieces.map((p) => ({ text: p.text, mark: 'ok' }));
  if (verdict === 'near') return spoiled || !marks.includes('tone') ? whole : pieces;
  return spoiled ? pieces : whole;
}

/** The pieces of a typed answer with their marks, before the verdict is looked at; null when they cannot be told apart. */
function markPieces(typed, { hanzi, pinyin }) {
  const typedPieces = answerPieces(typed);
  if (typedPieces.length) {
    return lineUp(typedPieces.map((p) => p.key), answerPieces(hanzi).map((p) => p.key), (got, want) => (got === want ? 'ok' : 'wrong'), typedPieces.map((p) => p.text));
  }

  const want = pinyin.trim().split(/\s+/).filter(Boolean), card = want.map(parsePinyin);
  const pieces = pinyinRuns(typed).flatMap((run) => cutLikeCard(run, card));
  if (!pieces.length) return [{ text: typed, mark: 'wrong' }]; // "???": nothing that could be pinyin, but it is still what you typed
  const got = pieces.map(parsePinyin);
  // two tone marks in one piece: it is more than one syllable. Also true of a card whose pinyin was
  // written without spaces ("nǐhǎo"): its syllables cannot be told apart either.
  if ([...got, ...card].some((p) => !p.tones)) return null;
  const mark = (g, c) => (g.letters !== c.letters ? 'wrong' : g.tones[0] !== c.tones[0] ? 'tone' : 'ok');
  return lineUp(got, card, mark, pieces);
}

/**
 * Pinyin typed without spaces ("women", "wǒmen") is one run of letters. Where one syllable ends
 * cannot be known in general ("xian" is one syllable or two), but this card says it: if the run is
 * made of the card's own syllables, it is cut into them ("wo" + "men"), so each can be marked by
 * itself. Only the letters are compared; each piece keeps the tone mark typed on it, and a tone
 * number at the end stays with the last piece. A run that is one of the card's syllables already,
 * or that cannot be cut this way, is left as it is.
 */
function cutLikeCard(run, card) {
  const sounds = [...new Set(card.map((c) => c.letters))].filter(Boolean).sort((a, b) => b.length - a.length); // longest first
  const { letters } = parsePinyin(run);
  if (sounds.includes(letters) || letters.length > 60) return [run];
  // Where each letter stands in `run`. A marked vowel is one character, so nearly always letter 3 is character 3;
  // only a mark written as a character of its own ("m̀") takes a place without being a letter.
  const placeOf = [...run].map((ch, i) => (COMBINING[ch] ? -1 : i)).filter((i) => i >= 0);
  const dead = new Set(); // places from which the rest cannot be cut: tried once, not again
  const cut = (at) => {
    if (at === letters.length) return [];
    if (dead.has(at)) return null;
    for (const sound of sounds) {
      const rest = letters.startsWith(sound, at) ? cut(at + sound.length) : null;
      if (rest) return [at, ...rest];
    }
    dead.add(at);
    return null;
  };
  const starts = cut(0);
  return starts ? starts.map((at, i) => run.slice(placeOf[at], i + 1 < starts.length ? placeOf[starts[i + 1]] : undefined)) : [run];
}

/**
 * Lines the typed pieces up with the card's and marks each. `mark(got, want)` says how a typed piece
 * does where a card piece belongs; `shown` is the text to show for each typed piece, if not the piece itself.
 */
function lineUp(got, want, mark, shown = got) {
  if (got.length > LONGEST || want.length > LONGEST) return null; // null: shown whole
  // a wrong tone is a smaller mistake than a wrong piece; and one piece in place of another (2) costs
  // the same as one too many plus one missing (1 + 1), a tie that align() settles as "in place of"
  const PRICE = { ok: 0, tone: 0.5, wrong: 2 };
  const steps = align(got, want, (g, w) => PRICE[mark(g, w)], 1);
  const out = steps.map(([g, w]) => (g == null ? { text: GAP, mark: 'missing' } : { text: shown[g], mark: w == null ? 'wrong' : mark(got[g], want[w]) }));
  const anyRight = out.some((p) => p.mark === 'ok' || p.mark === 'tone');
  return anyRight ? out : shown.map((text) => ({ text, mark: 'wrong' }));
}
