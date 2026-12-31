// How Chinese text is put together, and how that meets your deck: the components of a character,
// which of your cards share a character or component, the breakdown tree
// (phrase -> words -> characters -> components), and "why is it built like this?".
// Readings, meanings and word splitting come from lib/dictionary.js.
import { openDb } from './db.js';
import {
  HAN, hanChars, cardKey, uniqueHan, firstReading, firstSense, shorten,
  charTable, lookupWord, segment, autoPinyin, pinyinFits,
} from './dictionary.js';
import { smallWord, smallWordReadings } from './small-words.js';

// ---------- what a character is made of ----------
const IDS_OPS = new Set([...'⿰⿱⿲⿳⿴⿵⿶⿷⿸⿹⿺⿻']);
/** Leaf components of a character, e.g. 得 "⿰彳⿱旦寸" -> [彳, 旦, 寸] */
export function componentsOf(ch) {
  const row = charTable().get(ch);
  if (!row?.decomposition) return [];
  const leaves = [...row.decomposition].filter((c) => !IDS_OPS.has(c) && c !== '？' && c !== ch);
  return leaves.length >= 2 || (leaves.length === 1 && row.decomposition.includes('？')) ? leaves : [];
}

/** All components of a character, recursively (deduplicated). */
export function allComponents(ch, depth = 3, acc = new Set()) {
  if (depth === 0) return acc;
  for (const c of componentsOf(ch)) {
    if (acc.has(c)) continue;
    acc.add(c);
    allComponents(c, depth - 1, acc);
  }
  return acc;
}

/**
 * An index of the deck: byChar (character -> the notes containing it), exact (a note's Chinese
 * characters, punctuation removed -> its id; see cardKey), byComponent (component -> deck characters using it).
 *
 * Building it reads every card, and it is wanted on every keystroke of a lookup, so the last one
 * built is kept and handed out again for as long as the database has not changed. Two numbers
 * SQLite keeps tell us that: total_changes() counts the rows this program has written, and
 * data_version moves when another program writes (the import script, say). If neither moved,
 * the cards are the same and so is the index. Treat what you get as read-only: others share it.
 */
const kept = new WeakMap(); // database connection -> { stamp, index }
export function deckIndex(db = openDb()) {
  // Inside a transaction nothing is kept: if it were rolled back, the counter would not go back with it.
  if (db.isTransaction) return buildIndex(db);
  const stamp = `${db.prepare('SELECT total_changes() AS n').get().n}/${db.prepare('PRAGMA data_version').get().data_version}`;
  const last = kept.get(db);
  if (last?.stamp === stamp) return last.index;
  const index = buildIndex(db);
  kept.set(db, { stamp, index });
  return index;
}

function buildIndex(db) {
  const byChar = new Map(), exact = new Map();
  for (const n of db.prepare('SELECT id, hanzi, english FROM notes').all()) {
    exact.set(cardKey(n.hanzi), n.id);
    for (const c of uniqueHan(n.hanzi)) {
      if (!byChar.has(c)) byChar.set(c, []);
      byChar.get(c).push({ id: n.id, hanzi: n.hanzi, english: n.english });
    }
  }
  // component -> deck characters that contain it
  const byComponent = new Map();
  for (const c of byChar.keys()) {
    for (const comp of allComponents(c)) {
      if (!byComponent.has(comp)) byComponent.set(comp, new Set());
      byComponent.get(comp).add(c);
    }
  }
  return { byChar, exact, byComponent };
}

// ---------- the breakdown tree ----------
/** The tree node for one character (depth 0) or for a component inside it (depth 1-3). */
function charNode(ch, idx, role, depth) {
  const row = charTable().get(ch);
  const notes = idx.byChar.get(ch) || [];
  const inChars = [...(idx.byComponent.get(ch) || [])];
  // A character missing from the character table can still be in the dictionary; a component cannot.
  // Only look there when something is actually missing: it costs database queries.
  const complete = row?.pinyin && row?.definition;
  const fallback = depth === 0 && !complete ? lookupWord(ch) : null;
  const node = {
    type: depth === 0 ? 'char' : 'component',
    text: ch,
    pinyin: firstReading(row) || fallback?.pinyin[0] || '',
    gloss: row?.definition ? shorten(row.definition, 60) : fallback?.gloss || '',
    seen: notes.length,
    noteId: idx.exact.get(ch) ?? null,
    inChars: inChars.length,
    role: role || null,
    children: [],
  };
  // Always open up a character; open up a component only if it is itself a compound of compounds.
  // Otherwise the tree fills with stroke-level noise (二 -> 一 + 一).
  const comps0 = componentsOf(ch);
  const worthOpening = depth === 0 || comps0.some((c) => componentsOf(c).length > 0);
  if (depth < 3 && worthOpening) {
    // the job a component does in this character, shown as a small label under it
    const roleOf = (c) => {
      if (c === row?.radical) return 'radical';
      if (c === row?.etym_semantic) return 'meaning';
      if (c === row?.etym_phonetic) return 'sound';
      return null;
    };
    node.children = comps0.map((c) => charNode(c, idx, roleOf(c), depth + 1));
  }
  return node;
}

/**
 * The breakdown tree for any text.
 * `pinyin`: the pinyin of a card with this text, if there is one. The dictionary gives each word
 * its commonest reading; the card knows the reading in this sentence (得 is "de" in 说得好, not
 * "dé"). When it has one syllable per character, the words and characters of the tree take theirs
 * from it.
 */
export function breakdown(text, idx = deckIndex(), pinyin = '') {
  const han = hanChars(text).join('');
  const segs = segment(text).filter((s) => s.han);
  const wordNode = (w) => {
    const info = lookupWord(w);
    const chars = [...w];
    if (chars.length === 1) {
      // A character standing as a word of its own takes the reading it usually has as a word
      // (的 is "de" in 我的书), which the character table does not always list first.
      const node = charNode(w, idx, null, 0);
      if (info?.pinyin[0]) node.pinyin = info.pinyin[0];
      return node;
    }
    // the word's own reading if the dictionary has one syllable per character, else character by character
    const pinyin = info?.pinyin.length === chars.length
      ? info.pinyin.join(' ')
      : chars.map((c) => lookupWord(c)?.pinyin[0] || '?').join(' ');
    return {
      type: 'word',
      text: w,
      pinyin,
      gloss: info?.gloss || '',
      seen: chars.every((c) => idx.byChar.has(c)) ? 1 : 0,
      noteId: idx.exact.get(w) ?? null,
      children: chars.map((c) => charNode(c, idx, null, 0)),
    };
  };
  const words = segs.map((s) => wordNode(s.text));
  if (pinyinFits(pinyin, han)) {
    const syllables = pinyin.trim().split(/\s+/);
    for (const node of words) {
      const own = syllables.splice(0, [...node.text].length);
      node.pinyin = own.join(' ');
      if (node.type === 'word') node.children.forEach((child, i) => { child.pinyin = own[i]; });
    }
  }
  // A small word of grammar standing by itself says what it does in a sentence, not what the
  // character first meant (的: "'s", not "aim"). Done here, after the card's pinyin is in, because
  // the meaning goes with the reading: 得 is "must" when the card reads it děi. A character inside
  // a longer word is not touched: 的 in 目的 still means "aim".
  for (const node of words) {
    if (node.type !== 'char') continue;
    const meaning = smallWord(node.text, node.pinyin);
    if (meaning) node.gloss = meaning;
  }
  if (words.length === 1) return words[0];
  return {
    type: 'phrase',
    text: text.trim(),
    pinyin: '',
    gloss: '',
    seen: 0,
    noteId: idx.exact.get(han) ?? null,
    children: words,
  };
}

/** Everything known about one character or component, for the detail panel. */
export function charDetail(ch, idx = deckIndex()) {
  const row = charTable().get(ch);
  const w = lookupWord(ch);
  const db = openDb();
  // the 12 most frequent common words that contain it
  const words = !HAN.test(ch) ? [] : db.prepare(
    'SELECT simp, level, freq, pinyin, meaning FROM ref.hsk WHERE simp LIKE ? AND length(simp) > 1 ORDER BY freq LIMIT 12',
  ).all(`%${ch}%`);
  return {
    text: ch,
    pinyin: row?.pinyin ? row.pinyin.split(',') : w?.pinyin || [],
    definition: row?.definition || w?.gloss || '',
    asWord: smallWordReadings(ch), // what it means standing by itself in a sentence, per reading (lib/small-words.js)
    why: offlineWhy(ch),
    defs: w?.defs || [],
    radical: row?.radical || '',
    decomposition: row?.decomposition || '',
    etymology: row ? { type: row.etym_type, hint: row.etym_hint, semantic: row.etym_semantic, phonetic: row.etym_phonetic } : null,
    notes: idx.byChar.get(ch) || [],
    noteId: idx.exact.get(ch) ?? null,
    inChars: [...(idx.byComponent.get(ch) || [])],
    words: words.map((x) => ({ ...x, known: idx.exact.has(x.simp) })),
  };
}

// ---------- "why is it built like this?" ----------

/** The facts we have about how a character or word is put together (also what the AI is given). */
export function whyFacts(text) {
  const chars = [...text].filter((c) => HAN.test(c));
  if (chars.length === 1) {
    const ch = chars[0];
    const row = charTable().get(ch);
    const etymology = !row ? null : {
      type: row.etym_type || '',
      hint: row.etym_hint || '',
      meaning_part: row.etym_semantic || '',
      sound_part: row.etym_phonetic || '',
    };
    return {
      kind: 'character',
      text: ch,
      pinyin: firstReading(row),
      meaning: row?.definition || lookupWord(ch)?.gloss || '',
      radical: row?.radical || '',
      etymology,
      parts: componentsOf(ch).map((c) => {
        const r = charTable().get(c);
        return { part: c, pinyin: firstReading(r), meaning: r?.definition || '' };
      }),
    };
  }
  const han = chars.join('');
  // Explain a word by its sub-words when it has any (中国人 = 中国 + 人), otherwise character by character.
  const words = segment(han);
  const bySubWord = words.length > 1 && words.length < chars.length;
  const wordPart = (s) => ({ part: s.text, pinyin: autoPinyin(s.text), meaning: lookupWord(s.text)?.gloss || '' });
  const charPart = (c) => ({
    part: c,
    pinyin: lookupWord(c)?.pinyin[0] || '',
    meaning: charTable().get(c)?.definition || lookupWord(c)?.gloss || '',
  });
  return {
    kind: 'word',
    text: han,
    pinyin: autoPinyin(han),
    meaning: lookupWord(han)?.defs.join(' | ') || '',
    parts: bySubWord ? words.map(wordPart) : chars.map(charPart),
  };
}

/** A reminder sentence built only from the reference data. Terse, but always available. */
export function offlineWhy(text) {
  const f = whyFacts(text);
  const name = (p) => `${p.part}${p.meaning ? ` (${firstSense(p.meaning)})` : ''}`;
  if (f.kind === 'word') return f.parts.map(name).join(' + ');
  const e = f.etymology;
  // a part named by the etymology, looked up in the table if it is not one of the listed components
  const find = (c) => f.parts.find((p) => p.part === c)
    || { part: c, meaning: charTable().get(c)?.definition || '', pinyin: firstReading(charTable().get(c)) };
  if (!e || (!e.hint && !e.meaning_part && !f.parts.length)) return '';
  if (e.type === 'pictophonetic' && e.meaning_part) {
    const snd = e.sound_part ? find(e.sound_part) : null;
    const sound = snd ? `; ${snd.part}${snd.pinyin ? ` (${snd.pinyin})` : ''} gives the sound` : '';
    return `${name(find(e.meaning_part))} gives the meaning${sound}.`;
  }
  if (e.type === 'pictographic') return e.hint ? `A picture: ${e.hint}.` : 'Originally a picture of the thing itself.';
  if (e.hint) return `${e.hint}.`;
  return f.parts.map(name).join(' + ');
}
