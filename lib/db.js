// SQLite storage. Two files so your data and the rebuildable reference data stay separate:
//   data/user.db       your notes, cards, review log, suggestions, settings  (precious)
//   data/reference.db  dictionary, character breakdowns, HSK list            (rebuilt by `npm run setup`)
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { httpError } from './errors.js';
import { throwawayInTests } from './throwaway.js';
import { dropOldCopies, keepCopy } from './deck-copies.js';
import { cardKey, hanChars, plainPinyin } from '../public/shared/pinyin.js';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// throwawayInTests: a test that would use your real data folder is stopped here, before anything in it is opened (lib/throwaway.js)
export const DATA_DIR = throwawayInTests(process.env.MANDARIN_DATA_DIR || path.join(ROOT, 'data'));
const USER_DB = path.join(DATA_DIR, 'user.db');
// MANDARIN_REF_DB lets the sandbox (scripts/sandbox.js) share the real dictionary while keeping its own cards.
const REF_DB = process.env.MANDARIN_REF_DB || path.join(DATA_DIR, 'reference.db');

export const USER_SCHEMA = `
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY,
  hanzi TEXT NOT NULL UNIQUE,
  card_key TEXT NOT NULL UNIQUE,        -- the characters, letters and digits, no punctuation (cardKey); UNIQUE is what forbids 你好 next to 你好！
  pinyin TEXT NOT NULL DEFAULT '',
  english TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  needs_check INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  direction TEXT NOT NULL,              -- which way the card asks: 'zh2en' | 'en2zh' | 'listen' | 'next' (see lib/notes.js)
  state INTEGER NOT NULL DEFAULT 0,     -- 0 new, 1 learning, 2 review, 3 relearning
  due INTEGER NOT NULL DEFAULT 0,       -- ms since epoch
  stability REAL NOT NULL DEFAULT 0,
  difficulty REAL NOT NULL DEFAULT 0,
  reps INTEGER NOT NULL DEFAULT 0,
  lapses INTEGER NOT NULL DEFAULT 0,
  last_review INTEGER,
  UNIQUE(note_id, direction)
);
CREATE INDEX IF NOT EXISTS cards_due ON cards(state, due);
-- the new cards only, phrase by phrase in the order they are offered: lib/scheduler.js reads them one at a time from here
CREATE INDEX IF NOT EXISTS cards_new ON cards(note_id, direction) WHERE state = 0;
CREATE INDEX IF NOT EXISTS cards_new_next ON cards(note_id) WHERE state = 0 AND direction = 'next'; -- of those, the "what comes next" cards of texts
-- which phrases a list or a text made, so their new cards can be counted without going through everybody's
CREATE INDEX IF NOT EXISTS notes_source ON notes(source);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
  ts INTEGER NOT NULL,
  rating INTEGER NOT NULL,              -- 1 again, 2 hard, 3 good, 4 easy
  mode TEXT NOT NULL DEFAULT 'flip',    -- 'flip' | 'type'
  duration_ms INTEGER,
  prev TEXT NOT NULL                    -- card state before this review (JSON), used for undo
);
CREATE INDEX IF NOT EXISTS reviews_ts ON reviews(ts);
CREATE INDEX IF NOT EXISTS reviews_card ON reviews(card_id);
CREATE TABLE IF NOT EXISTS tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE   -- NOCASE: "Colours" and "colours" are the same tag
);
CREATE TABLE IF NOT EXISTS note_tags (        -- one row per (card, tag) pair; see lib/tags.js
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id) ON DELETE CASCADE,
  PRIMARY KEY (note_id, tag_id)
);
CREATE INDEX IF NOT EXISTS note_tags_tag ON note_tags(tag_id);
-- a tag's phrases in order, for reading the new cards of one tag one at a time (lib/scheduler.js)
CREATE INDEX IF NOT EXISTS note_tags_order ON note_tags(tag_id, note_id);
CREATE TABLE IF NOT EXISTS suggestions (
  id INTEGER PRIMARY KEY,
  hanzi TEXT NOT NULL UNIQUE,
  pinyin TEXT NOT NULL DEFAULT '',
  english TEXT NOT NULL DEFAULT '',
  relation TEXT NOT NULL DEFAULT '',
  related_to TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL,                 -- 'ai' | 'offline'
  status TEXT NOT NULL DEFAULT 'new',   -- 'new' | 'added' | 'dismissed'
  tag TEXT NOT NULL DEFAULT '',         -- set when the idea was requested for one tag; given to the card if you add it
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS texts (             -- a passage you are learning by heart; see lib/texts.js
  id INTEGER PRIMARY KEY,
  title TEXT NOT NULL,
  tag TEXT NOT NULL DEFAULT '',                -- the tag its lines carry: the title to begin with, but it follows a rename of the tag
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS text_lines (        -- which note is line 1, line 2, … of a text
  text_id INTEGER NOT NULL REFERENCES texts(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  PRIMARY KEY (text_id, position)
);
CREATE INDEX IF NOT EXISTS text_lines_note ON text_lines(note_id);
CREATE TABLE IF NOT EXISTS examples (          -- example sentences the AI wrote for a note; see lib/examples.js
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  hanzi TEXT NOT NULL,
  pinyin TEXT NOT NULL DEFAULT '',
  english TEXT NOT NULL DEFAULT '',
  sense TEXT NOT NULL DEFAULT '',       -- what the word means in this particular sentence
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS examples_note ON examples(note_id);
CREATE TABLE IF NOT EXISTS ai_cache (
  key TEXT PRIMARY KEY,
  response TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',              -- which model wrote the answer ('' if saved before this was recorded)
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS opinions (          -- what you thought of something the AI wrote, and why; see lib/opinions.js
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,                          -- 'suggestion' | 'example' | 'why' | 'sentence'
  verdict INTEGER NOT NULL,                    -- 1 it helped, -1 it did not
  reason TEXT NOT NULL DEFAULT '',             -- why, in your words
  text TEXT NOT NULL,                          -- what was judged
  context TEXT NOT NULL DEFAULT '',            -- what it was for: the word or the sentence
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS word_lists (        -- a ready-made list you fetched from Discover (HSK 1, …); see lib/wordlists.js
  id TEXT PRIMARY KEY,                         -- its name in the catalogue: 'hsk-1'; a list from a link: 'link-' and a fingerprint of its address
  title TEXT NOT NULL,
  tag TEXT NOT NULL,                           -- the tag every card of this list carries
  placement INTEGER NOT NULL DEFAULT 0,        -- 1: words become cards only through "check what I already know"
  paused INTEGER NOT NULL DEFAULT 0,           -- 1: no new words arrive from this list for now
  extra_day INTEGER NOT NULL DEFAULT 0,        -- the study day "More now" was pressed (its start, in ms) …
  extra_cards INTEGER NOT NULL DEFAULT 0,      -- … and how many new cards it added to that day's limit
  notice TEXT NOT NULL DEFAULT '',             -- cards whose meaning grew when this list was fetched (JSON), until you have seen them
  added_at INTEGER NOT NULL,
  etag TEXT NOT NULL DEFAULT '',               -- the fingerprint its source gave the file you have: sent back to ask "has it changed?"
  checked_at INTEGER NOT NULL DEFAULT 0,       -- when the source was last asked
  pending TEXT NOT NULL DEFAULT '',            -- a changed version found at the source, waiting for you to look at it (JSON); '' = none
  url TEXT NOT NULL DEFAULT '',                -- a list from a link of your own: the address it comes from ('' for a list of the catalogue)
  modified TEXT NOT NULL DEFAULT '',           -- when its source says the file last changed: what is sent back when the source gives no fingerprint
  ignored TEXT NOT NULL DEFAULT ''             -- a fingerprint of the words of the update you ignored, so that it is not offered again; '' = none
);
CREATE TABLE IF NOT EXISTS list_changes (      -- the record of every change a list's source made after you fetched it; never emptied by the app
  id INTEGER PRIMARY KEY,
  list_id TEXT NOT NULL,                       -- no link to word_lists: the record outlives a list you remove
  ts INTEGER NOT NULL,                         -- when you took the change in, or set it aside
  applied INTEGER NOT NULL,                    -- 1 taken into your copy of the list, 0 set aside ("Ignore")
  kind TEXT NOT NULL,                          -- 'added' | 'removed' | 'changed': what happened to the word on the list
  key TEXT NOT NULL,                           -- the word's characters
  hanzi TEXT NOT NULL,
  before TEXT NOT NULL DEFAULT '',             -- the list's entry before ("pinyin · meaning"), '' for an added word
  after TEXT NOT NULL DEFAULT '',              -- and after, '' for a removed word
  note_id INTEGER,                             -- your card for the word at that moment, if there was one
  card TEXT NOT NULL DEFAULT 'none',           -- what happened to that card: 'updated' | 'edited' | 'own' | 'kept' | 'same' | 'none' (see lib/list-updates.js)
  card_before TEXT NOT NULL DEFAULT '',        -- what the card said
  card_after TEXT NOT NULL DEFAULT ''          -- what it says now (the same, unless card = 'updated')
);
CREATE INDEX IF NOT EXISTS list_changes_list ON list_changes(list_id, id);
CREATE TABLE IF NOT EXISTS list_words (        -- the words of a fetched list. A word with no matching note is still waiting.
  list_id TEXT NOT NULL REFERENCES word_lists(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,                   -- 0 is the most common word: the order words arrive in
  key TEXT NOT NULL,                           -- the word as cardKey() writes it, compared with notes.card_key to ask "is this a card yet?"
  hanzi TEXT NOT NULL,
  pinyin TEXT NOT NULL DEFAULT '',             -- as a card would write it
  senses TEXT NOT NULL DEFAULT '[]',           -- this list's meanings for the word (JSON): [{"reading":"zhī","meaning":"measure word for animals"}]
  met INTEGER,                                 -- have you probably met it? 2 inside one of your cards, 1 made of characters you have, 0 no; NULL = not worked out yet
  PRIMARY KEY (list_id, key)
);
CREATE INDEX IF NOT EXISTS list_words_key ON list_words(key);
CREATE TABLE IF NOT EXISTS splits (            -- where the AI cut a stretch of Chinese into words differently from the dictionary; see segment() in lib/dictionary.js
  text TEXT PRIMARY KEY,                       -- the characters, with no punctuation: 把手洗干净
  words TEXT NOT NULL                          -- the words, as a JSON list: ["把","手","洗","干净"]
);
CREATE TABLE IF NOT EXISTS mixups (            -- words you typed in place of another in Review; see lib/similar.js
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,  -- the card that was asked
  word TEXT NOT NULL,                          -- the characters of the word you gave instead (one of your cards, or a dictionary word)
  count INTEGER NOT NULL DEFAULT 1,            -- how many times
  last_at INTEGER NOT NULL,
  PRIMARY KEY (note_id, word)
);
CREATE TABLE IF NOT EXISTS tone_pairs (        -- one row per tone pair you have met on the Tones page; see lib/tones.js
  pair TEXT PRIMARY KEY,                       -- the two tones as they are heard: '2+4'
  state INTEGER NOT NULL, due INTEGER NOT NULL, stability REAL NOT NULL, difficulty REAL NOT NULL,  -- the same scheduling fields as a card
  reps INTEGER NOT NULL, lapses INTEGER NOT NULL, last_review INTEGER,
  met_at INTEGER NOT NULL                      -- when you first answered it: only a few new pairs are met in a day
);
CREATE TABLE IF NOT EXISTS tone_answers (      -- every answer given on the Tones page
  id INTEGER PRIMARY KEY, ts INTEGER NOT NULL,
  pair TEXT NOT NULL,                          -- the pair that was played
  heard TEXT NOT NULL,                         -- the pair you chose
  right INTEGER NOT NULL,                      -- 1 if that was right
  word TEXT NOT NULL,                          -- the word it was asked with
  practice INTEGER NOT NULL DEFAULT 0          -- 1 for extra practice, which does not move the schedule
);
`;

export const REF_SCHEMA = `
CREATE TABLE IF NOT EXISTS ref.dict (
  id INTEGER PRIMARY KEY, simp TEXT NOT NULL, trad TEXT NOT NULL, pinyin TEXT NOT NULL, defs TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS ref.dict_simp ON dict(simp);
CREATE TABLE IF NOT EXISTS ref.chars (
  ch TEXT PRIMARY KEY, definition TEXT, pinyin TEXT, decomposition TEXT, radical TEXT,
  etym_type TEXT, etym_hint TEXT, etym_semantic TEXT, etym_phonetic TEXT
);
CREATE TABLE IF NOT EXISTS ref.hsk (
  simp TEXT PRIMARY KEY, level INTEGER, freq INTEGER, pinyin TEXT, meaning TEXT
);
`;

// ---------- upgrading an existing user.db ----------
// USER_SCHEMA above always describes the newest shape, and CREATE TABLE IF NOT EXISTS builds it for a
// brand-new file. But it leaves an existing table exactly as it is, so a change to a table that
// people already have must also be written here as a numbered step. SQLite stores one spare
// integer in every file, `user_version`; we use it to remember how many steps that file has had.
//
// To change the schema later: update USER_SCHEMA and append one function here.
//   - Never edit or reorder old steps, because some files have already run them.
//   - A step only ever runs on a file that is older than it. Brand-new files skip all steps
//     (openDb marks them up to date), so a step may assume the change is not there yet.
//     Step 1 checks anyway, because files made before that rule existed can already have its column.
const hasTable = (db, table) => Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table));
const hasColumn = (db, table, column) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column);
/** Every way a card can ask, in the order they are shown (lib/notes.js says what each one is). */
export const ALL_DIRECTIONS = ['zh2en', 'en2zh', 'listen', 'next'];

/** What sets the key of an old look-alike apart from every real key ("你好|12"): a character cardKey() never keeps. See steps 2 and 12. */
export const LOOKALIKE_MARK = '|';

export const MIGRATIONS = [
  // 1: suggestions remember which tag they were requested for
  (db) => { if (!hasColumn(db, 'suggestions', 'tag')) db.exec("ALTER TABLE suggestions ADD COLUMN tag TEXT NOT NULL DEFAULT ''"); },

  // 2: notes get card_key (their Chinese characters only) with a UNIQUE index, so the database itself
  //    enforces "no two cards with the same characters" and finds a duplicate without reading every note.
  (db) => {
    db.exec("ALTER TABLE notes ADD COLUMN card_key TEXT NOT NULL DEFAULT ''");
    const setKey = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
    const taken = new Set();
    for (const note of db.prepare('SELECT id, hanzi FROM notes ORDER BY id').all()) {
      let key = cardKey(note.hanzi);
      // Older versions allowed look-alikes such as 你好 and 你好！. Keep both: the later one gets a
      // key of its own ("你好#12"), which no real card can have because # is not a Chinese character.
      if (taken.has(key)) key += '#' + note.id;
      taken.add(key);
      setKey.run(key, note.id);
    }
    db.exec('CREATE UNIQUE INDEX notes_card_key ON notes(card_key)');
  },

  // 3: a third kind of card, the listening one (hear it, type what you heard). When this step was written every
  //    note got one. Listening has since become a choice, off until you switch it on in Settings (setListening
  //    below), so a deck or a backup that old gets the cards only if its own settings say listening is on.
  //    Otherwise bringing back an old backup would add a card to every note, for something you never asked for.
  (db) => {
    const on = hasTable(db, 'settings') && db.prepare("SELECT value FROM settings WHERE key = 'listening'").get()?.value === 'true';
    if (on) db.prepare("INSERT OR IGNORE INTO cards(note_id, direction, due) SELECT id, 'listen', ? FROM notes").run(Date.now());
  },

  // 4: the AI is no longer always Claude. Suggestions are marked 'ai', and the model you had chosen
  //    for Claude moves into the new setting that holds one model per provider.
  (db) => {
    db.exec("UPDATE suggestions SET source = 'ai' WHERE source = 'claude'");
    const old = db.prepare("SELECT value FROM settings WHERE key = 'model'").get();
    if (!old) return;
    let model;
    try { model = JSON.parse(old.value); } catch { /* unreadable: the default is used */ }
    if (typeof model === 'string') {
      db.prepare("INSERT OR IGNORE INTO settings(key, value) VALUES('models', ?)").run(JSON.stringify({ ...DEFAULT_SETTINGS.models, anthropic: model }));
    }
    db.exec("DELETE FROM settings WHERE key = 'model'");
  },

  // 5: list words remember whether you have probably met them (see classify() in lib/wordlists.js).
  //    Left empty here; lib/wordlists.js fills it in the first time the list is looked at.
  (db) => { if (hasTable(db, 'list_words') && !hasColumn(db, 'list_words', 'met')) db.exec('ALTER TABLE list_words ADD COLUMN met INTEGER'); },

  // 6: each saved AI answer records which model wrote it, so answers can be told apart later.
  (db) => { if (hasTable(db, 'ai_cache') && !hasColumn(db, 'ai_cache', 'model')) db.exec("ALTER TABLE ai_cache ADD COLUMN model TEXT NOT NULL DEFAULT ''"); },

  // 7: a text remembers its tag by itself. Before, the tag was found by the text's title, so
  //    renaming the tag cut the text off from it. Existing texts start with tag = title.
  (db) => {
    if (!hasTable(db, 'texts') || hasColumn(db, 'texts', 'tag')) return;
    db.exec("ALTER TABLE texts ADD COLUMN tag TEXT NOT NULL DEFAULT ''");
    db.exec('UPDATE texts SET tag = title');
  },

  // 8: a fetched list remembers which version of its source it holds, so the app can ask whether the
  //    source has changed since (lib/list-updates.js, checkLists). Lists fetched before this start with
  //    no fingerprint: the first check downloads the file once and compares it word by word.
  (db) => {
    if (!hasTable(db, 'word_lists')) return;
    const add = (column, type) => { if (!hasColumn(db, 'word_lists', column)) db.exec(`ALTER TABLE word_lists ADD COLUMN ${column} ${type}`); };
    add('etag', "TEXT NOT NULL DEFAULT ''");
    add('checked_at', 'INTEGER NOT NULL DEFAULT 0');
    add('pending', "TEXT NOT NULL DEFAULT ''");
  },

  // 9: a word list can come from a link of your own (lib/wordlists.js, addLink). It remembers its
  //    address, and the date its source gives the file, for sources that give no fingerprint.
  (db) => {
    if (!hasTable(db, 'word_lists')) return;
    const add = (column, type) => { if (!hasColumn(db, 'word_lists', column)) db.exec(`ALTER TABLE word_lists ADD COLUMN ${column} ${type}`); };
    add('url', "TEXT NOT NULL DEFAULT ''");
    add('modified', "TEXT NOT NULL DEFAULT ''");
  },

  // 10: a word list remembers the update you ignored by its words: not every source says which version its file is.
  (db) => { if (hasTable(db, 'word_lists') && !hasColumn(db, 'word_lists', 'ignored')) db.exec("ALTER TABLE word_lists ADD COLUMN ignored TEXT NOT NULL DEFAULT ''"); },

  // 11: letters and digits count in what makes a card the same card. Until now the key was the Chinese
  //     characters only, so 3D打印 could not be added beside 打印, nor 我叫Tom beside 我叫Tim. The stored keys
  //     are worked out again, for cards, for the words of your lists and for your recorded mix-ups. Only a key that still is what the old
  //     rule gave is touched: a look-alike kept from the app's first weeks has a key of its own ("你好#12").
  //     A new key only adds letters or digits to the old one, so two cards that were apart stay apart. A key that is
  //     somehow taken already is left as it was: better one stale key than a deck that cannot be opened.
  (db) => {
    const before = (text) => hanChars(String(text ?? '')).join(''); // the rule until now
    if (hasTable(db, 'notes')) {
      const taken = db.prepare('SELECT 1 FROM notes WHERE card_key = ?'), setNote = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
      for (const n of db.prepare('SELECT id, hanzi, card_key FROM notes').all()) {
        const key = cardKey(n.hanzi);
        if (n.card_key === before(n.hanzi) && key !== n.card_key && !taken.get(key)) setNote.run(key, n.id);
      }
    }
    // A mix-up (a word you typed in place of another) is stored by its key alone, so "恤" could have meant 恤 or T恤.
    // It meant a card whenever one had that key, so it follows that card to its new key, if there is exactly one
    // such card and no card that is just the old key. Anything less clear is left as it is.
    if (hasTable(db, 'mixups') && hasTable(db, 'notes')) {
      const cards = db.prepare('SELECT hanzi, card_key FROM notes').all();
      for (const { word } of db.prepare('SELECT DISTINCT word FROM mixups').all()) {
        const meant = cards.filter((n) => before(n.hanzi) === word && n.card_key !== word && n.card_key === cardKey(n.hanzi));
        if (meant.length === 1 && !cards.some((n) => n.card_key === word)) db.prepare('UPDATE OR IGNORE mixups SET word = ? WHERE word = ?').run(meant[0].card_key, word);
      }
    }
    if (!hasTable(db, 'list_words')) return;
    const listed = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?');
    const setWord = db.prepare('UPDATE list_words SET key = ? WHERE list_id = ? AND key = ?');
    for (const w of db.prepare('SELECT list_id, key, hanzi FROM list_words').all()) {
      const key = cardKey(w.hanzi);
      if (w.key === before(w.hanzi) && key !== w.key && !listed.get(w.list_id, key)) setWord.run(key, w.list_id, w.key);
    }
  },

  // 12: a plus or a hash straight after a letter or a digit counts in what makes a card the same card. Until now
  //     学C++ and 学C# had the key of 学C, so only one of the three could be a card.
  //     First, the look-alikes kept from the app's first weeks. Step 2 gave each a key no card could have, by
  //     adding "#" and its number: "卡拉OK#12". Now that a hash can count, a card written 卡拉OK#12 would have
  //     that very key. So the mark becomes "|", which never counts. A look-alike is known by its key ending in
  //     "#" and its own number while not being the key its text gives.
  //     Then the stored keys are worked out again, just as in step 11 and with the same care: only a key that
  //     still is what the old rule gave is touched, a new key only adds to the old one, and a key that is
  //     somehow taken already is left as it was.
  (db) => {
    // the rule until now: the Chinese characters, letters and digits
    const before = (text) => (hanChars(String(text ?? '')).length ? [...String(text)].map((ch) => (hanChars(ch).length ? ch : (ch.normalize('NFKC').match(/[\p{L}\p{N}]/gu) ?? []).join('').toUpperCase())).join('') : '');
    if (hasTable(db, 'notes')) {
      const taken = db.prepare('SELECT 1 FROM notes WHERE card_key = ?'), setNote = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
      const notes = db.prepare('SELECT id, hanzi, card_key FROM notes').all();
      for (const n of notes) {
        const mark = '#' + n.id;
        if (!n.card_key.endsWith(mark) || n.card_key === cardKey(n.hanzi)) continue;
        const key = n.card_key.slice(0, -mark.length) + LOOKALIKE_MARK + n.id;
        if (!taken.get(key)) setNote.run(key, n.id);
      }
      for (const n of notes) {
        const key = cardKey(n.hanzi);
        if (n.card_key === before(n.hanzi) && key !== n.card_key && !taken.get(key)) setNote.run(key, n.id);
      }
    }
    // A recorded mix-up is stored by its key alone, so "学C" could have meant 学C or 学C++. As in step 11, it follows a
    // card to its new key only if exactly one card had that key and no card is just the old key.
    if (hasTable(db, 'mixups') && hasTable(db, 'notes')) {
      const cards = db.prepare('SELECT hanzi, card_key FROM notes').all();
      for (const { word } of db.prepare('SELECT DISTINCT word FROM mixups').all()) {
        const meant = cards.filter((n) => before(n.hanzi) === word && n.card_key !== word && n.card_key === cardKey(n.hanzi));
        if (meant.length === 1 && !cards.some((n) => n.card_key === word)) db.prepare('UPDATE OR IGNORE mixups SET word = ? WHERE word = ?').run(meant[0].card_key, word);
      }
    }
    if (!hasTable(db, 'list_words')) return;
    const listed = db.prepare('SELECT 1 FROM list_words WHERE list_id = ? AND key = ?');
    const setWord = db.prepare('UPDATE list_words SET key = ? WHERE list_id = ? AND key = ?');
    for (const w of db.prepare('SELECT list_id, key, hanzi FROM list_words').all()) {
      const key = cardKey(w.hanzi);
      if (w.key === before(w.hanzi) && key !== w.key && !listed.get(w.list_id, key)) setWord.run(key, w.list_id, w.key);
    }
  },

  // 13: an old look-alike whose other card is gone gets the ordinary key. 你好 kept under "你好|12" because 你好！
  //     had the key 你好: once 你好！ was deleted, nothing found the remaining card by its characters, and a file
  //     or a word list with 你好 tried to make it again, which the database refused. From now on the key is handed
  //     over the moment it becomes free (freeKey in lib/notes.js); this does it for the decks where it already is.
  (db) => {
    if (!hasTable(db, 'notes')) return;
    const taken = db.prepare('SELECT 1 FROM notes WHERE card_key = ?'), setKey = db.prepare('UPDATE notes SET card_key = ? WHERE id = ?');
    for (const n of db.prepare('SELECT id, hanzi, card_key FROM notes ORDER BY id').all()) {
      const key = cardKey(n.hanzi);
      if (n.card_key === key + LOOKALIKE_MARK + n.id && !taken.get(key)) setKey.run(key, n.id);
    }
  },
];

/** Runs the steps this file has not had yet. Each step and its version bump succeed or fail together. */
export function migrate(db) {
  let version = db.prepare('PRAGMA user_version').get().user_version;
  for (; version < MIGRATIONS.length; version++) {
    tx(db, () => { MIGRATIONS[version](db); db.exec(`PRAGMA user_version = ${version + 1}`); });
  }
  return version;
}

const BEFORE_UPGRADE = path.join(DATA_DIR, 'before-upgrade'); // a copy of the deck from before each upgrade

/** The deck cannot be used. `forUser` marks a message meant to be read, which server.js prints without the page of error text. */
const cannotOpen = (message, cause) => Object.assign(new Error(message, { cause }), { forUser: true });

const WHAT_TO_DO = 'What to do is in README.md, under “If the app can’t open your deck”.';

// Another program has the deck open and is in the middle of something. Nothing is wrong with the file, so this
// must not be called unreadable: the advice for that is to move the file away.
const IN_USE = 'Your deck is being used by another program. Close that program and open the app again.';
/**
 * Is this SQLite's way of saying "somebody else is using the file"? Its numbers for that are 5 ("busy") and
 * 6 ("locked"). It also has longer numbers that say more about why, such as 261 and 517; their last eight
 * bits are still 5 or 6, and `& 0xff` keeps just those bits.
 */
export const inUse = (e) => [5, 6].includes(e?.errcode & 0xff);
const unusable = (e) => cannotOpen(inUse(e) ? IN_USE : `Your deck can’t be read. ${WHAT_TO_DO}`, e);

/**
 * Stops if the deck was last used with a newer version of the app, or cannot be read. A newer deck may hold
 * things this version knows nothing about, and writing to it could damage what it cannot see.
 * The deck is opened only for reading here, so looking changes nothing in it.
 */
function checkDeck() {
  if (!existsSync(USER_DB)) return;
  let deck, version;
  try {
    deck = new DatabaseSync(USER_DB, { readOnly: true });
    version = deck.prepare('PRAGMA user_version').get().user_version;
  } catch (e) { throw unusable(e); } finally { deck?.close(); }
  if (version > MIGRATIONS.length) throw cannotOpen('Your deck was last used with a newer version of the app, so this version can’t open it. Update the app and try again.');
}

/**
 * Brings an older deck up to date, after putting a copy of it into data/before-upgrade/.
 * All the steps are one transaction. If one fails, the deck is as it was before the first, so the version
 * of the app you had until now can still open it. The copy then holds nothing the deck does not, and it goes:
 * otherwise a few failed starts would push out the older copies.
 */
function upgrade(db) {
  let copy;
  try {
    if (db.prepare('PRAGMA user_version').get().user_version < MIGRATIONS.length) copy = keepCopy(db, BEFORE_UPGRADE);
    tx(db, () => { db.exec(USER_SCHEMA); migrate(db); });
  } catch (e) {
    if (copy) rmSync(copy, { force: true });
    throw cannotOpen(inUse(e) ? IN_USE : 'Your deck couldn’t be upgraded for this version of the app, so it was left as it was. ' + WHAT_TO_DO, e);
  }
  // The upgrade is done. If an old copy cannot be deleted, that is no reason to stop the app: say so and go on.
  if (copy) try { dropOldCopies(BEFORE_UPGRADE); } catch (e) { console.error('An older copy in data/before-upgrade could not be deleted:', e.message); }
}

let _db;
export function openDb() {
  if (_db) return _db;
  mkdirSync(DATA_DIR, { recursive: true });
  checkDeck(); // before anything else: the very next lines already write to the file
  // checkDeck() only read the file's first lines. What follows reads more of it and writes to it, and can
  // still find it damaged or in use: that is said in a sentence too, like everything checkDeck() finds.
  let db;
  try {
    db = new DatabaseSync(USER_DB);
    db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    // Teach SQLite one function of ours, so a query can call plain_pinyin(n.pinyin). SQLite has no
    // built-in way to remove tone marks; this runs our JavaScript on each row it is asked about.
    db.function('plain_pinyin', { deterministic: true }, plainPinyin);
    const isNew = !db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'notes'").get();
    // A new file is built in the newest shape, so it needs no upgrade steps: record that it is up to date.
    // The tables and that record are written together. Were the app cut off between the two, the file
    // would have the newest tables but count as the oldest deck there is, and no later start could upgrade it.
    if (isNew) tx(db, () => { db.exec(USER_SCHEMA); db.exec(`PRAGMA user_version = ${MIGRATIONS.length}`); });
    else upgrade(db); // an existing file runs whichever steps it has not had
  } catch (e) { db?.close(); throw e.forUser ? e : unusable(e); }
  db.exec(`ATTACH DATABASE '${REF_DB.replaceAll("'", "''")}' AS ref`);
  db.exec(REF_SCHEMA);
  _db = db;
  return db;
}

/**
 * A complete copy of your deck (user.db) as the bytes of one file, for the "Download a backup"
 * button. Copying user.db by hand is not safe while the app has it open: SQLite first writes
 * changes to a side file (user.db-wal) and only moves them into user.db now and then, so the main
 * file alone can be missing your latest work. VACUUM INTO asks SQLite itself to write a fresh,
 * complete database to another file, which is safe at any moment, even mid-review.
 */
export function backupFile(db = openDb()) {
  const file = path.join(DATA_DIR, `backup-${process.pid}-${Date.now()}.tmp`);
  try {
    db.prepare('VACUUM INTO ?').run(file);
    return readFileSync(file);
  } finally { rmSync(file, { force: true }); } // the copy only passes through the disk
}

/**
 * Runs `fn` as one transaction: either everything it changes is saved, or (if it throws) nothing is.
 * When a transaction is already open, `fn` simply joins it. That lets a big operation (saving a
 * whole text) call smaller ones that are transactions in their own right (creating one card).
 */
export function tx(db, fn) {
  if (db.isTransaction) return fn();
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

const DEFAULT_SETTINGS = {
  newPerDay: 12,            // new cards introduced per day
  listNewPerDay: 10,        // new cards per day from word lists (lib/wordlists.js), on top of newPerDay
  textNewPerDay: 6,         // new cards per day from texts you learn by heart (lib/texts.js), on top of both
  oneNewLimit: false,       // on: no separate limits; list and text cards count inside newPerDay
  retention: 0.9,           // target probability of recall when a card comes due
  directions: 'both',       // 'both' | 'zh2en' | 'en2zh'
  listening: false,         // also study listening cards (hear it, type what you heard). Switching it makes or removes cards: see setListening()
  linkHosts: [],            // the sites you have said you want word lists from (lib/wordlists.js, addLink): asked once per site
  toneColors: true,
  showPinyinOnFront: false, // show pinyin on the Chinese->English question side
  autoSpeak: true,          // say the Chinese out loud when a card's answer is shown
  mixUps: true,             // show the "Easy to mix up" box beside words that resemble another card (lib/similar.js), and meet two such new words a day apart (lib/scheduler.js)
  breakdownDepth: 'parts',  // how far a breakdown opens at first: 'words' | 'chars' | 'parts' (components)
  provider: 'anthropic',    // whose AI is asked; the choices are in lib/ai.js
  models: { anthropic: 'claude-opus-5-5', openai: 'gpt-6.2-sol', google: 'gemini-helium' }, // which model, for each provider
  autoWhy: false,           // on: opening a character or word asks the AI "why is it built this way" at once; off: a button asks
  interests: '',            // what you would like to learn about, in your own words; sent when asking for suggestions
  suggestPrompt: '',        // your own instructions for suggestions; '' = the standard ones in lib/prompts.js
};

// One rule per setting: is this value acceptable? The server is the single place that guarantees
// stored settings are sane, whatever sends them (the Settings page, a script, a typo in a request).
const VALID_SETTING = {
  newPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  listNewPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  textNewPerDay: (v) => Number.isInteger(v) && v >= 0 && v <= 500,
  oneNewLimit: (v) => typeof v === 'boolean',
  retention: (v) => typeof v === 'number' && v >= 0.7 && v <= 0.97, // outside this range the intervals become absurd
  directions: (v) => ['both', 'zh2en', 'en2zh'].includes(v),
  listening: (v) => typeof v === 'boolean',
  // names of sites as an address writes them ("docs.google.com", "my_files.example.org", or numbers in brackets), nothing else
  linkHosts: (v) => Array.isArray(v) && v.length <= 200
    && v.every((site) => typeof site === 'string' && site.length <= 255 && /^(\[[0-9a-f:.]+\]|[a-z0-9_]([a-z0-9._-]*[a-z0-9_])?)$/.test(site)),
  toneColors: (v) => typeof v === 'boolean',
  showPinyinOnFront: (v) => typeof v === 'boolean',
  autoSpeak: (v) => typeof v === 'boolean',
  mixUps: (v) => typeof v === 'boolean',
  breakdownDepth: (v) => ['words', 'chars', 'parts'].includes(v),
  provider: (v) => typeof v === 'string' && Object.hasOwn(DEFAULT_SETTINGS.models, v),
  models: (v) => v !== null && typeof v === 'object' && Object.keys(v).length === Object.keys(DEFAULT_SETTINGS.models).length
    && Object.keys(DEFAULT_SETTINGS.models).every((p) => typeof v[p] === 'string' && /^[\w.:-]{1,80}$/.test(v[p])),
  autoWhy: (v) => typeof v === 'boolean',
  interests: (v) => typeof v === 'string' && v.length <= 1000,
  suggestPrompt: (v) => typeof v === 'string' && v.length <= 6000,
};

export function getSettings(db = openDb()) {
  const out = { ...DEFAULT_SETTINGS };
  for (const { key, value } of db.prepare('SELECT key, value FROM settings').all()) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) continue;
    let v;
    try { v = JSON.parse(value); } catch { continue; }
    if (VALID_SETTING[key](v)) out[key] = v; // a bad value already in the file falls back to the default
  }
  return out;
}

/** Saves the given settings. Unknown keys are ignored; an invalid value rejects the whole request and saves nothing. */
export function setSettings(patch, db = openDb()) {
  const entries = Object.entries(patch && typeof patch === 'object' ? patch : {}).filter(([k]) => Object.hasOwn(DEFAULT_SETTINGS, k));
  // Object.hasOwn, not `in`: `in` also says yes to names every object inherits, such as "toString"
  for (const [k, v] of entries) {
    if (!VALID_SETTING[k](v)) throw httpError(400, `Not a valid value for ${k}.`);
  }
  const stmt = db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
  tx(db, () => {
    for (const [k, v] of entries) {
      stmt.run(k, JSON.stringify(v));
      if (k === 'listening') setListening(v, db); // in the same transaction: the setting and the cards cannot disagree
    }
  });
  return getSettings(db);
}

/**
 * Listening cards exist only for those who want them.
 *   on   every note gets one, as a new card. "OR IGNORE" skips a note that has its card already
 *        (the table allows one card per note and direction). createNote() in lib/notes.js does the
 *        same for cards made while the setting is on.
 *   off  the listening cards never studied are removed. A studied one stays, unseen (the scheduler
 *        leaves it out), because it holds what you remember: switch on again and it goes on from there.
 */
export function setListening(on, db) {
  if (on) db.prepare("INSERT OR IGNORE INTO cards(note_id, direction, due) SELECT id, 'listen', ? FROM notes").run(Date.now());
  else db.exec("DELETE FROM cards WHERE direction = 'listen' AND state = 0 AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.card_id = cards.id)");
}
