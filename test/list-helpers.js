// What the test files of the word lists share: sample list files, a pretend source, a pretend internet,
// and the tidying up after a test. The tests themselves are in lists.test.js, list-sources.test.js,
// list-wording.test.js and list-updates.test.js, one file per file of lib/ (link.test.js uses the pretend internet too).
import assert from 'node:assert/strict';
import { MIN } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, getSettings, setSettings } from '../lib/db.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { fetchList, removeList, listLists } from '../lib/wordlists.js';

const db = openDb();
export const HOUR = 60 * MIN;
/** Expects `fn` to be refused with this status and a message like `pattern`. */
export const fails = (fn, status, pattern) => assert.rejects(fn, (e) => { assert.equal(e.status, status, e.message); assert.match(e.message, pattern); return true; });

// ---------- a ready-made list ----------
// What a download gives: the list's file, as text. Deliberately not in order of how common the words are,
// with a quoted field, a word listed twice, and a row that is not a word.
export const HSK_FILE = `\uFEFFNo.,Word,Pinyin,Meaning
1,苹果,píngguǒ,apple
2,的,de,"of, 's"
3,香蕉,xiāngjiāo,banana
4,我们,wǒmen,we
5,西瓜,xīguā,watermelon
6,葡萄,pútao,grape
7,橘子,júzi,tangerine
8,草莓,cǎoméi,strawberry
9,苹果,píngguǒ,"an ""apple"" again"
10,not a word,x,y
`;
// Two small lists that share words: 只 and 还 have one reading in the first and another in the second.
export const FILE_1B = 'No.,Word,Pinyin,Meaning\n1,只,zhī,measure word for animals\n2,还,hái,still; yet\n';
export const FILE_3 = 'No.,Word,Pinyin,Meaning\n1,只,zhǐ,only\n2,还,huán,"to return, to give back (huán)"\n';
export const download = async () => HSK_FILE;
export const listNotes = () => db.prepare("SELECT hanzi FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.hanzi);
export const state = (id = 'hsk-1') => listLists(Date.now(), db).lists.find((l) => l.id === id).fetched;

/** Runs the body with a freshly fetched list and the given settings, then puts everything back. */
export async function withList(settings, fn, { placement = false, own = [] } = {}) {
  setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false, directions: 'both', listening: true, ...settings });
  for (const hanzi of own) createNote({ hanzi, english: 'one of my own' }, db); // cards you had before the list
  await fetchList('hsk-1', { placement, download }, db);
  try { await fn(); } finally {
    removeList('hsk-1', db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false });
  }
}

// The source as the tests play it: it holds one version of the file at a time, and answers
// "unchanged" when asked with that version's fingerprint, exactly as the real server does.
export function source(text, etag) {
  const s = { text, etag, asked: [], set(t, e) { s.text = t; s.etag = e; } };
  s.download = async (entry, known = '') => { s.asked.push(known); return known === s.etag ? { unchanged: true } : { text: s.text, etag: s.etag }; };
  return s;
}
export const V1 = 'No.,Word,Pinyin,Meaning\n1,苹果,píngguǒ,apple\n2,香蕉,xiāngjiāo,banana\n3,西瓜,xīguā,watermelon\n4,葡萄,pútao,grape\n5,橘子,júzi,tangerine\n';
// apple reworded, banana reworded, watermelon as before, grape dropped, tangerine as before, strawberry and pear new
export const V2 = 'No.,Word,Pinyin,Meaning\n1,苹果,píngguǒ,apple (the fruit)\n2,香蕉,xiāngjiāo,banana (the fruit)\n3,西瓜,xīguā,watermelon\n5,橘子,júzi,tangerine\n6,草莓,cǎoméi,strawberry\n7,梨,lí,pear\n';
export const tidyLists = () => {
  for (const { id } of db.prepare('SELECT id FROM word_lists').all()) removeList(id, db);
  for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
};

// ---------- a list from a link, with the internet played by the test ----------
export const PUBLIC = '93.184.216.34', OTHER = '151.101.1.1';
/** A pretend internet: `book` says which name is which addresses, `sites` what each address answers. Records every connection made. */
export function internet(book, sites) {
  const calls = [];
  return {
    calls,
    resolve: async (name) => {
      const found = book[name];
      if (!found) throw new Error('ENOTFOUND');
      const list = typeof found === 'function' ? found() : found;
      return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    request: async (url, to, headers, { max, signal }) => {
      calls.push({ url: url.href, to: to.address, headers });
      const answer = sites[url.href];
      if (!answer) return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return typeof answer === 'function' ? answer({ headers, max, signal }) : answer;
    },
  };
}
export const file = (text, headers = {}) => ({ status: 200, headers, body: Buffer.from(text) });
export const moved = (to, status = 302) => ({ status, headers: { location: to }, body: Buffer.alloc(0) });
export const LINK = 'https://lists.example/my-words.csv';
// In the order its author wrote it; one word with no meaning, one repeated, one that is no word, one with pinyin that does not fit.
export const LINK_FILE = '\uFEFF中文;拼音;English\n葡萄;pútao;grape\n的;de;of\n你好;;\n香蕉;wrong;banana\n葡萄;pútao;grape again\nnot a word;x;y\n草莓;cǎoméi;strawberry\n';
export const play = (text = LINK_FILE, extra = {}) => async () => ({ text, etag: '', modified: '', ...extra });
/** Runs the body, then removes every list, card and remembered site. */
export async function clean(fn) {
  const before = getSettings(db);
  setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false, directions: 'both', linkHosts: [] });
  try { await fn(); } finally {
    for (const l of db.prepare('SELECT id FROM word_lists').all()) removeList(l.id, db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    db.exec('DELETE FROM list_changes');
    setSettings({ newPerDay: before.newPerDay, listNewPerDay: before.listNewPerDay, oneNewLimit: before.oneNewLimit, directions: before.directions, linkHosts: [] });
  }
}
