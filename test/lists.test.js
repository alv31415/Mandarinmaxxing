// Ready-made word lists (lib/wordlists.js): fetching, the daily feed, "More now", the check, and
// the two daily limits on new cards (lib/scheduler.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, quietDay } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote, getNote } from '../lib/notes.js';
import { nextCard, answer, counts } from '../lib/scheduler.js';
import { fetchList, removeList, updateList, feedLists, moreNow, checkWords, judgeWord, listLists } from '../lib/wordlists.js';
import { repairReadings, checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges } from '../lib/list-updates.js';
import { mergeSenses } from '../lib/list-wording.js';
import { readList } from '../lib/list-sources.js';
import { parseCsv } from '../lib/csv.js';

const db = openDb();
// What a download gives: the list's file, as text. Deliberately not in order of how common the words are,
// with a quoted field, a word listed twice, and a row that is not a word.
const FILE = `\uFEFFNo.,Word,Pinyin,Meaning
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
const FILE_1B = 'No.,Word,Pinyin,Meaning\n1,只,zhī,measure word for animals\n2,还,hái,still; yet\n';
const FILE_3 = 'No.,Word,Pinyin,Meaning\n1,只,zhǐ,only\n2,还,huán,"to return, to give back (huán)"\n';
const download = async () => FILE;
const listNotes = () => db.prepare("SELECT hanzi FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.hanzi);
const state = (id = 'hsk-1') => listLists(Date.now(), db).lists.find((l) => l.id === id).fetched;

/** Runs the body with a freshly fetched list and the given settings, then puts everything back. */
async function withList(settings, fn, { placement = false, own = [] } = {}) {
  setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false, directions: 'both', listening: true, ...settings });
  for (const hanzi of own) createNote({ hanzi, english: 'one of my own' }, db); // cards you had before the list
  await fetchList('hsk-1', { placement, download }, db);
  try { await fn(); } finally {
    removeList('hsk-1', db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false });
  }
}

test('a fetched list is stored most common first, without repeats or junk', async () => {
  await withList({}, () => {
    const words = db.prepare("SELECT hanzi FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all().map((w) => w.hanzi);
    // by the frequency rank in the reference data; 草莓 has none there, so it goes last
    assert.deepEqual(words, ['的', '我们', '苹果', '香蕉', '葡萄', '橘子', '西瓜', '草莓']);
    assert.equal(listNotes().length, 0); // fetching makes no cards by itself
    assert.deepEqual([state().total, state().cards, state().waiting], [8, 0, 8]);
  });
});

test('reading a list file: quoted fields, a word listed twice, the reading of a single character', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n\r\nf,,g'), [['a', 'b, c', 'd "e"'], ['f', '', 'g']]);
  const words = readList(FILE, db);
  assert.equal(words.length, 8);
  assert.equal(mergeSenses(words.find((w) => w.hanzi === '的').senses), "of, 's");
  assert.equal(mergeSenses(words.find((w) => w.hanzi === '苹果').senses), 'apple; an "apple" again');
  assert.equal(words.find((w) => w.hanzi === '我们').pinyin, 'wǒ men');           // our own pinyin, one syllable per character
  // a word the list reads another way than the app would: the reading the list means is the one on the card
  const READINGS = 'No.,Word,Pinyin,Meaning\n1,便宜,piányi,cheap\n2,重点,zhòngdiǎn,key point\n3,大夫,dàifu,doctor\n4,下调,xiàtiáo,to lower\n5,不要,búyào,do not\n6,东西,dōngxi,thing\n7,策略,cèlüè,strategy\n'
    + '8,结果,jiéguǒ,result\n9,好处,hǎochù,benefit\n10,下载,xiàzài,to download\n11,一晃,yíhuàng,in a flash\n12,一半,yíbàn,half\n13,学生,xuéshēng,student\n14,欧洲,Ōuzhōu,Europe\n'
    + '15,妻子,qīzi,wife\n16,告诉,gàosu,to tell\n17,地方,dìfang,place\n18,差不多,chàbuduō,almost\n19,嗯,ǹg,(agreement)\n20,闺女,guīnü,daughter\n';
  assert.deepEqual(Object.fromEntries(readList(READINGS, db).map((w) => [w.hanzi, w.pinyin])), {
    便宜: 'pián yi', 重点: 'zhòng diǎn', 大夫: 'dài fu', 下调: 'xià tiáo', // not "biàn yí" (convenient), "chóng diǎn" (to recount), "dà fū" (an official)
    结果: 'jié guǒ', 好处: 'hǎo chù', 下载: 'xià zài', 欧洲: 'ōu zhōu',     // the same letters, but another reading of a character: the list's tone ("jiē guǒ" is to bear fruit)
    一晃: 'yī huàng',                // …syllable by syllable: 晃 takes the list's tone, 一 keeps the tone it has alone
    不要: 'bù yào', 一半: 'yī bàn', // 一 and 不 change tone in speech; the list writes how they are said, the app the character's own tone
    差不多: 'chà bu duō',          // (where the app and the list agree, there is nothing to decide)
    东西: 'dōng xi', 妻子: 'qī zi', 告诉: 'gào su', 地方: 'dì fang', // a syllable the list writes without a tone is said without one in this word ("dōng xī" is east and west)
    学生: 'xué sheng',               // the other way round (the app without a tone, the list with one) the app's is kept
    嗯: 'ǹg', 闺女: 'guī nü',        // a sound with no vowel, and no stray marks from the reference data
    策略: 'cè lüè',                  // never the reference data's raw "lu:è"
  });
  const zhi = readList(FILE_1B, db).find((w) => w.hanzi === '只');
  assert.deepEqual([zhi.hanzi, zhi.pinyin], ['只', 'zhī']);                       // the list says which reading is meant
  assert.equal(mergeSenses([{ reading: 'zhī', meaning: 'measure word for animals' }, { reading: 'zhǐ', meaning: 'only' }]), 'measure word for animals; (zhǐ) only');
  assert.equal(mergeSenses([{ reading: 'hái', meaning: 'still; yet' }, { reading: 'huán', meaning: 'to return, to give back (huán)' }]), 'still; yet; to return, to give back (huán)');
  assert.throws(() => readList('just some text', db), (e) => e.status === 502);
  assert.throws(() => readList('word,pinyin,meaning\n你好,nǐ hǎo,"hello\n谢谢,xiè xie,thanks', db), (e) => e.status === 502, 'a quote that is never closed: not a word list');
  assert.throws(() => parseCsv('a,"b\nc,d'), (e) => e.status === 400 && e.line === 1);
  assert.deepEqual(parseCsv('a,say "hi",c\n "x, y" ,z'), [['a', 'say "hi"', 'c'], ['x, y ', 'z']], 'a quote wraps a field only when it opens it');
  assert.deepEqual(readList('word,pinyin,meaning\n你\u200B好,nǐ\u200B hǎo,hel\u00ADlo', db).map((w) => [w.hanzi, w.senses[0].reading, w.senses[0].meaning]), [['你好', 'nǐ hǎo', 'hello']], 'invisible characters in a downloaded list are dropped');
  assert.throws(() => readList('No.,Word,Pinyin,Meaning\n1,abc,x,y\n', db), (e) => e.status === 502);
});

test('a later list adds its meaning to the card an earlier list made, and says so', async () => {
  setSettings({ listNewPerDay: 9 });
  await fetchList('hsk-1', { placement: true, download: async () => FILE_1B }, db);
  const now = quietDay();
  const zhi = judgeWord('hsk-1', '只', false, now, db).noteId;
  const hai = judgeWord('hsk-1', '还', false, now, db).noteId;
  db.prepare("UPDATE notes SET english = 'still (my own wording)' WHERE id = ?").run(hai); // edited by hand
  try {
    assert.deepEqual([getNote(zhi, db).pinyin, getNote(zhi, db).english, getNote(zhi, db).tags], ['zhī', 'measure word for animals', ['HSK 1']]);
    const third = await fetchList('hsk-3', { download: async () => FILE_3 }, db);
    assert.deepEqual([getNote(zhi, db).pinyin, getNote(zhi, db).english], ['zhī', 'measure word for animals; (zhǐ) only']);
    assert.deepEqual(getNote(zhi, db).tags, ['HSK 1', 'HSK 3']);                 // the second tag arrives with the second list
    assert.equal(getNote(hai, db).english, 'still (my own wording)');           // your own wording is left alone
    assert.deepEqual(third.merged, [{ noteId: zhi, hanzi: '只', before: 'measure word for animals', after: 'measure word for animals; (zhǐ) only' }]);
    assert.deepEqual(updateList('hsk-3', { seen: true }, db).merged, []);
    // a word that becomes a card after both lists are there starts with the merged meaning
    deleteNote(hai, db);
    assert.equal(checkWords('hsk-1', { rest: true }, db).words.find((w) => w.hanzi === '还').english, 'still; yet; to return, to give back (huán)');
  } finally {
    removeList('hsk-1', db); removeList('hsk-3', db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
  }
});

test('cards you already have get the list tag, and so does one you add by hand later', async () => {
  const mine = createNote({ hanzi: '苹果', english: 'apple' }, db);
  await withList({}, () => {
    assert.deepEqual(getNote(mine, db).tags, ['HSK 1']);
    assert.equal(state().cards, 1);
    const later = createNote({ hanzi: '西瓜！', english: 'watermelon', tags: ['fruit'] }, db);
    assert.deepEqual(getNote(later, db).tags, ['fruit', 'HSK 1']);
    assert.equal(state().cards, 2);
  });
});

test('the feed makes only as many cards as the day can use', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    assert.equal(feedLists(now, db), 2);
    assert.deepEqual(listNotes(), ['的', '我们']);       // the two most common, not all eight
    assert.equal(feedLists(now, db), 0);                // asking again changes nothing
    assert.equal(counts(now, db).new, 2);
    for (let i = 0; i < 2; i++) answer(nextCard(now, db).id, 4, { now });
    assert.equal(nextCard(now, db), null);              // today's two are done
    assert.equal(feedLists(now, db), 0);                // and no more arrive today
    // tomorrow the same two words still have new cards (the other directions), so no new word is needed yet
    assert.equal(feedLists(now + DAY, db), 0);
    setSettings({ listNewPerDay: 3 });
    assert.equal(feedLists(now + DAY, db), 1);
    assert.deepEqual(listNotes(), ['的', '我们', '苹果']);
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '的'").get().english, "of, 's"); // the list's meaning, as written
  });
});

test('list cards and your own cards have separate daily limits, unless you share one', async () => {
  await withList({ newPerDay: 1, listNewPerDay: 1 }, () => {
    const now = quietDay();
    createNote({ hanzi: '自己一', english: 'own one' }, db);
    createNote({ hanzi: '自己二', english: 'own two' }, db);
    feedLists(now, db);
    assert.equal(counts(now, db).new, 2);               // one of each
    const first = nextCard(now, db), second = (answer(first.id, 4, { now }), nextCard(now, db));
    assert.deepEqual([first.hanzi, second.hanzi].sort(), ['的', '自己一'].sort());
    answer(second.id, 4, { now });
    assert.equal(nextCard(now, db), null);
    assert.equal(counts(now, db).limitReached, true);

    // one shared limit: your own cards come first, and list words only fill what is left
    setSettings({ oneNewLimit: true, newPerDay: 2 });
    const next = now + DAY;
    assert.equal(feedLists(next, db), 0);
    assert.equal(counts(next, db).new, 2);
    setSettings({ newPerDay: 4 });
    assert.equal(feedLists(next, db), 1);               // 自己一, 自己二 and 的 still have new cards: room for one more word
    assert.equal(counts(next, db).new, 4);
  });
});

test('the lines of a text have a daily limit of their own too', async () => {
  const { createText, deleteText } = await import('../lib/texts.js');
  setSettings({ newPerDay: 1, textNewPerDay: 2, oneNewLimit: false });
  const own = createNote({ hanzi: '自己三', english: 'own three' }, db);
  const text = createText({ title: 'limit poem', lines: [{ hanzi: '床前明月光', english: 'a' }, { hanzi: '疑是地上霜', english: 'b' }, { hanzi: '举头望明月', english: 'c' }] }, db);
  try {
    const now = quietDay();
    assert.equal(counts(now, db).new, 3);               // one of your own and two lines
    const seen = [];
    for (let c = nextCard(now, db); c; c = nextCard(now, db)) { seen.push(c.hanzi); answer(c.id, 4, { now }); }
    assert.deepEqual(seen.sort(), ['自己三', '床前明月光', '疑是地上霜'].sort());
    assert.equal(counts(now, db).limitReached, true);
    setSettings({ oneNewLimit: true, newPerDay: 2 });   // one limit for everything
    assert.equal(counts(now + DAY, db).new, 2);
  } finally {
    deleteText(text.id ?? text, { cards: true }, db); deleteNote(own, db);
    setSettings({ newPerDay: 12, textNewPerDay: 6, oneNewLimit: false });
  }
});

test('"More now" adds ten words at most and makes room for them today', async () => {
  await withList({ listNewPerDay: 1 }, () => {
    const now = quietDay();
    feedLists(now, db);
    const { added } = moreNow('hsk-1', now, db);
    assert.equal(added, 7);                             // the list only had seven more
    assert.equal(counts(now, db).new, 8);
    assert.equal(moreNow('hsk-1', now, db).added, 0);
    assert.equal(counts(now + DAY, db).new, 1);         // the extra room was for that day only
  });
});

test('a paused list feeds nothing', async () => {
  await withList({}, () => {
    const now = quietDay();
    updateList('hsk-1', { paused: true }, db);
    assert.equal(feedLists(now, db), 0);
    assert.throws(() => updateList('hsk-1', { paused: 'yes' }, db), (e) => e.status === 400);
  });
});

test('with the check on, words you have probably met wait for it and the rest arrive as new cards', async () => {
  // 我们 and 苹果 appear inside a card; 西瓜 does not, but both its characters are in cards; the other five have unseen characters
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual([state().toCheck, state().assumedNew], [3, 5]);
    const first = checkWords('hsk-1', {}, db);
    assert.deepEqual(first.words.map((w) => w.hanzi), ['我们', '苹果', '西瓜']);   // inside a card first, then by how common
    assert.deepEqual([first.left, first.restLeft, first.rest], [3, 5, false]);
    // the optional second pass asks about the words taken to be new
    const rest = checkWords('hsk-1', { rest: true, limit: 2 }, db);
    assert.deepEqual([rest.words.map((w) => w.hanzi), rest.left, rest.rest], [['的', '香蕉'], 5, true]);
    assert.equal(judgeWord('hsk-1', '的', true, now, db, { rest: true }).left, 4);
    // the feed and "More now" hand out only the words the check does not ask about
    assert.equal(feedLists(now, db), 4);
    assert.deepEqual(listNotes(), ['的', '香蕉', '葡萄', '橘子', '草莓']);
    assert.equal(moreNow('hsk-1', now, db).added, 0);
    assert.deepEqual([state().toCheck, state().assumedNew], [3, 0]);
    // with the check switched off, the words it was holding back are handed out like the others
    updateList('hsk-1', { placement: false }, db);
    assert.equal(moreNow('hsk-1', now, db).added, 3);
  }, { placement: true, own: ['我们去吃苹果吧', '西边', '黄瓜'] });
});

test('what you have probably met is judged from your own cards, and afresh when the check is switched on', async () => {
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual([state().toCheck, state().assumedNew], [0, 8]);              // an empty deck: nothing to ask
    // a list card you have not studied yet says nothing about what you know …
    feedLists(now, db);
    createNote({ hanzi: '吃香蕉', english: 'to eat a banana' }, db);
    updateList('hsk-1', { placement: false }, db);
    updateList('hsk-1', { placement: true }, db);
    assert.equal(state().toCheck, 0);                                           // 香蕉 is a card already, so it is not waiting at all
    // … but a card of your own does
    for (const n of db.prepare("SELECT id FROM notes WHERE source = 'list'").all()) deleteNote(n.id, db);
    assert.equal(state().toCheck, 1);
    assert.deepEqual(checkWords('hsk-1', {}, db).words.map((w) => w.hanzi), ['香蕉']);
  }, { placement: true });
});

test('the check: a known word comes back in about three weeks, an unknown one is a new card', async () => {
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual(checkWords('hsk-1', { limit: 3 }, db).words.map((w) => w.hanzi), ['的', '我们', '苹果']);
    const before = counts(now, db).new;
    const knew = judgeWord('hsk-1', '的', true, now, db);
    const not = judgeWord('hsk-1', '我们', false, now, db);
    assert.equal(not.left, 1);
    const cards = (id) => getNote(id, db).cards;
    assert.deepEqual(cards(knew.noteId).map((c) => [c.state, Math.round((c.due - now) / DAY)]), [[2, 21], [2, 24], [2, 27]]);
    assert.ok(cards(not.noteId).every((c) => c.state === 0));
    assert.equal(counts(now, db).new, before + 1);      // only the unknown word is new: one new card of it today
    assert.throws(() => judgeWord('hsk-1', '的', true, now, db), (e) => e.status === 409);
    assert.throws(() => judgeWord('hsk-1', '没有', true, now, db), (e) => e.status === 404);
    // three weeks on the known word is asked like any review; "again" sends it to relearning
    const due = nextCard(now + 21 * DAY + 1000, db);
    assert.deepEqual([due.hanzi, due.direction], ['的', 'zh2en']);
    answer(due.id, 1, { now: now + 21 * DAY + 1000 });
    assert.equal(cards(knew.noteId)[0].state, 3);
    // undoing a verdict = deleting the card: the word waits again
    deleteNote(not.noteId, db);
    assert.equal(checkWords('hsk-1', { limit: 1 }, db).words[0].hanzi, '我们');
  }, { placement: true, own: ['的确', '我们好', '吃苹果'] });
});

test('a word you said you knew does not use up the limit of new cards when it comes back', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    const knew = ['的', '我们', '苹果'].map((w) => judgeWord('hsk-1', w, true, now, db, { rest: true }).noteId);
    const later = now + 21 * DAY + 1000;
    for (const id of knew) answer(getNote(id, db).cards[0].id, 3, { now: later });  // three ordinary reviews
    assert.equal(state().started7, 0);                  // and they are not "words started" either
    assert.equal(feedLists(later, db), 2);              // the day's two new words still arrive
    assert.deepEqual([counts(later, db).new, counts(later, db).limitReached], [2, false]);
  });
});

test('a review of a word that still has new cards does not make the list send a word in its place', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    feedLists(now, db);
    for (let c = nextCard(now, db); c; c = nextCard(now, db)) answer(c.id, 4, { now });   // the first card of 的 and 我们
    const next = now + DAY;
    assert.equal(feedLists(next, db), 0);               // both words still have new cards: nothing more is needed
    // 的's first card comes due and is answered; its new cards are now held for the day
    const de = db.prepare("SELECT c.id FROM cards c JOIN notes n ON n.id = c.note_id WHERE n.hanzi = '的' AND c.state = 2").get().id;
    db.prepare('UPDATE cards SET due = ? WHERE id = ?').run(next, de);
    answer(de, 3, { now: next });
    assert.equal(counts(next, db).new, 1);              // only 我们 can show a new card today
    assert.equal(feedLists(next, db), 0);               // and no third word is sent to fill the gap
    assert.deepEqual(listNotes(), ['的', '我们']);
  });
});

test('progress: cards, solid words and a finish date', async () => {
  await withList({ listNewPerDay: 3 }, () => {
    const now = quietDay();
    judgeWord('hsk-1', '的', true, now, db);
    let s = listLists(now, db).lists[0].fetched;
    assert.deepEqual([s.cards, s.solid, s.waiting], [1, 0, 7]);        // claimed, not yet shown: not solid
    for (const c of getNote(db.prepare("SELECT id FROM notes WHERE hanzi = '的'").get().id, db).cards) answer(c.id, 3, { now: c.due });
    s = listLists(now + 30 * DAY, db).lists[0].fetched;
    assert.equal(s.solid, 1);
    // 7 waiting words x 3 cards each = 21 cards at 3 a day = 7 days
    assert.equal(Math.round((s.finish - (now + 30 * DAY)) / DAY), 7);
    updateList('hsk-1', { paused: true }, db);
    assert.equal(listLists(now, db).lists[0].fetched.finish, null);
  });
});

test('fetching the same list twice at once (a double click) stores it once', async () => {
  const both = await Promise.all([fetchList('hsk-1', { download }, db), fetchList('hsk-1', { download }, db)]);
  try { assert.deepEqual(both.map((l) => l.total), [8, 8]); } finally { removeList('hsk-1', db); }
});

test('the tag of a fetched list can be renamed but not deleted', async () => {
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  await withList({ listNewPerDay: 2 }, () => {
    feedLists(quietDay(), db);
    const tag = listTags(db).find((t) => t.name === 'HSK 1').id;
    assert.throws(() => deleteTag(tag, db), (e) => e.status === 409 && /word list HSK 1/.test(e.message));
    renameTag(tag, 'exam words', db);
    assert.equal(state().tag, 'exam words');
    assert.throws(() => deleteTag(tag, db), (e) => e.status === 409);       // still the list's tag under its new name
  });
});

test('removing a list keeps its cards and their tag', async () => {
  setSettings({ listNewPerDay: 2 });
  await fetchList('hsk-1', { download }, db);
  feedLists(quietDay(), db);
  removeList('hsk-1', db);
  assert.equal(state(), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM list_words').get().n, 0);
  const notes = db.prepare("SELECT id FROM notes WHERE source = 'list'").all();
  assert.equal(notes.length, 2);
  assert.ok(notes.every((n) => getNote(n.id, db).tags.includes('HSK 1')));
  notes.forEach((n) => deleteNote(n.id, db));
  await assert.rejects(fetchList('nope', { download }, db), (e) => e.status === 404);
});

// ---------- when the source changes a list ----------
// The source as the tests play it: it holds one version of the file at a time, and answers
// "unchanged" when asked with that version's fingerprint, exactly as the real server does.
function source(text, etag) {
  const s = { text, etag, asked: [], set(t, e) { s.text = t; s.etag = e; } };
  s.download = async (entry, known = '') => { s.asked.push(known); return known === s.etag ? { unchanged: true } : { text: s.text, etag: s.etag }; };
  return s;
}
const V1 = 'No.,Word,Pinyin,Meaning\n1,苹果,píngguǒ,apple\n2,香蕉,xiāngjiāo,banana\n3,西瓜,xīguā,watermelon\n4,葡萄,pútao,grape\n5,橘子,júzi,tangerine\n';
// apple reworded, banana reworded, watermelon as before, grape dropped, tangerine as before, strawberry and pear new
const V2 = 'No.,Word,Pinyin,Meaning\n1,苹果,píngguǒ,apple (the fruit)\n2,香蕉,xiāngjiāo,banana (the fruit)\n3,西瓜,xīguā,watermelon\n5,橘子,júzi,tangerine\n6,草莓,cǎoméi,strawberry\n7,梨,lí,pear\n';
const HOUR = 60 * MIN;
const tidyLists = () => {
  for (const { id } of db.prepare('SELECT id FROM word_lists').all()) removeList(id, db);
  for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
};

test('a change at the source is found without a download while there is none, and only put aside when there is one', async () => {
  const pandarin = source(V1, '"v1"');
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    // just fetched: not asked again within ten minutes, unless asked to
    assert.equal(await checkLists({ download: pandarin.download, now: now + MIN }, db), 0);
    assert.deepEqual(pandarin.asked, [''], 'only the fetch itself has gone out');
    assert.equal(await checkLists({ download: pandarin.download, now: now + HOUR }, db), 0);
    assert.deepEqual(pandarin.asked, ['', '"v1"'], 'asked with the fingerprint of the version held');
    assert.equal(state().update, null);
    assert.equal(state().checkedAt, now + HOUR);

    // the source changes: the new version is put aside, and nothing else is touched
    feedLists(now, db);
    const cardsBefore = db.prepare('SELECT hanzi, english FROM notes ORDER BY id').all();
    const wordsBefore = db.prepare("SELECT key, senses FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all();
    pandarin.set(V2, '"v2"');
    assert.equal(await checkLists({ download: pandarin.download, now: now + 2 * HOUR }, db), 1);
    assert.deepEqual(state().update, { foundAt: now + 2 * HOUR, added: 2, removed: 1, changed: 2 });
    assert.deepEqual(db.prepare('SELECT hanzi, english FROM notes ORDER BY id').all(), cardsBefore);
    assert.deepEqual(db.prepare("SELECT key, senses FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all(), wordsBefore);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM list_changes').get().n, 0);
    // asked again later: the waiting version's fingerprint is sent, so it is not downloaded twice, nor counted as found twice
    assert.equal(await checkLists({ download: pandarin.download, now: now + 3 * HOUR }, db), 0);
    assert.equal(pandarin.asked.at(-1), '"v2"');
    assert.equal(state().update.foundAt, now + 2 * HOUR);
    // the source takes its change back: nothing waits any more
    pandarin.set(V1, '"v1-again"');
    await checkLists({ download: pandarin.download, now: now + 4 * HOUR }, db);
    assert.equal(state().update, null);
    // unreachable, or answering with something that is not a list: nothing breaks, nothing is put aside
    const offline = async () => { throw new Error('offline'); };
    assert.equal(await checkLists({ download: offline, now: now + 5 * HOUR }, db), 0);
    assert.equal(state().checkProblem, null, 'the background check says nothing when the source cannot be reached');
    assert.equal(state().checkedAt, now + 4 * HOUR, 'and the list does not count as checked');
    assert.equal(await checkLists({ download: offline, force: true }, db), 0);
    assert.match(state().checkProblem, /Couldn’t reach Pandarin\. Check your internet connection/, 'a check you asked for says so');
    assert.equal(await checkLists({ download: async () => ({ text: '<html>moved</html>', etag: '"x"' }), force: true }, db), 0);
    assert.equal(state().update, null);
    assert.match(state().checkProblem, /This word list couldn’t be read\. Its format may have changed/);
    await checkLists({ download: pandarin.download, force: true }, db);
    assert.equal(state().checkProblem, null);
  } finally { tidyLists(); }
});

test('taking a change in: the list, the cards that follow it, and a record of every word', async () => {
  setSettings({ listNewPerDay: 9, oneNewLimit: false });
  const pandarin = source(V1, '"v1"');
  const own = createNote({ hanzi: '葡萄', english: 'grapes, my wording' }, db);   // a card you made yourself, on the list
  const pear = createNote({ hanzi: '梨', english: 'pear, mine' }, db);            // one you made, which the list will gain
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    feedLists(now, db); // 苹果 香蕉 西瓜 橘子 become list cards
    const idOf = (hanzi) => db.prepare('SELECT id FROM notes WHERE hanzi = ?').get(hanzi).id;
    db.prepare("UPDATE notes SET english = 'a yellow fruit' WHERE hanzi = '香蕉'").run(); // you reworded this one
    const schedule = () => db.prepare('SELECT id, state, due, stability, reps FROM cards ORDER BY id').all();
    answer(nextCard(now, db).id, 3, { now }, db);
    const scheduleBefore = schedule();

    pandarin.set(V2, '"v2"');
    await checkLists({ download: pandarin.download, now: now + HOUR }, db);
    const preview = listUpdate('hsk-1', db).items;
    const by = (items) => Object.fromEntries(items.map((i) => [i.hanzi, i]));
    assert.deepEqual(Object.keys(by(preview)).sort(), ['苹果', '香蕉', '葡萄', '草莓', '梨'].sort(), 'only the words that differ');
    const p = by(preview);
    assert.deepEqual([p['苹果'].kind, p['苹果'].before, p['苹果'].after], ['changed', 'píng guǒ · apple', 'píng guǒ · apple (the fruit)']);
    assert.deepEqual([p['苹果'].card, p['苹果'].cardBefore, p['苹果'].cardAfter, p['苹果'].noteId], ['updated', 'píng guǒ · apple', 'píng guǒ · apple (the fruit)', idOf('苹果')]);
    assert.deepEqual([p['香蕉'].card, p['香蕉'].cardBefore, p['香蕉'].cardAfter], ['edited', 'xiāng jiāo · a yellow fruit', 'xiāng jiāo · a yellow fruit'], 'reworded by you: kept');
    assert.deepEqual([p['葡萄'].kind, p['葡萄'].card, p['葡萄'].noteId], ['removed', 'own', own]);
    assert.deepEqual([p['草莓'].kind, p['草莓'].card, p['草莓'].noteId], ['added', 'none', null]);
    assert.deepEqual([p['梨'].kind, p['梨'].card, p['梨'].noteId], ['added', 'own', pear]);
    assert.equal(db.prepare('SELECT english FROM notes WHERE hanzi = ?').get('苹果').english, 'apple', 'looking changes nothing');

    const done = applyListUpdate('hsk-1', now + 2 * HOUR, db);
    assert.equal(done.applied, 5);
    assert.equal(done.list.update, null);
    const english = (hanzi) => db.prepare('SELECT english FROM notes WHERE hanzi = ?').get(hanzi).english;
    assert.deepEqual(['苹果', '香蕉', '葡萄', '梨', '西瓜'].map(english), ['apple (the fruit)', 'a yellow fruit', 'grapes, my wording', 'pear, mine', 'watermelon']);
    assert.deepEqual(schedule(), scheduleBefore, 'no schedule moved');
    // your copy of the list is the new one
    assert.deepEqual(db.prepare("SELECT hanzi FROM list_words WHERE list_id = 'hsk-1'").all().map((w) => w.hanzi).sort(), ['苹果', '香蕉', '西瓜', '橘子', '草莓', '梨'].sort());
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_words WHERE list_id = 'hsk-1' AND met IS NULL").get().n, 0, 'the new words are classified');
    assert.ok(getNote(pear, db).tags.includes('HSK 1'), 'your card for a word the list gained joins the list');
    assert.ok(getNote(own, db).tags.includes('HSK 1'), 'a card for a word the list dropped keeps its tag');
    assert.equal(state().waiting, 1, 'the new word 草莓 waits to become a card');
    // the record: one row per changed word, saying what the list and the card said before and after
    const record = by(listChanges('hsk-1', db));
    assert.equal(done.list.changesRecorded, 5);
    assert.deepEqual({ ...record['苹果'], id: 0 }, {
      id: 0, ts: now + 2 * HOUR, applied: true, kind: 'changed', hanzi: '苹果', before: 'píng guǒ · apple', after: 'píng guǒ · apple (the fruit)',
      card: 'updated', cardBefore: 'píng guǒ · apple', cardAfter: 'píng guǒ · apple (the fruit)', noteId: idOf('苹果'), cardSince: null,
    });
    // a word that was no card when the change was taken in, and became one afterwards, is linked from the record
    assert.equal(record['草莓'].cardSince, null);
    feedLists(now + 3 * HOUR, db);
    assert.equal(by(listChanges('hsk-1', db))['草莓'].cardSince, idOf('草莓'));
    assert.deepEqual([record['香蕉'].card, record['葡萄'].kind, record['葡萄'].after, record['草莓'].before], ['edited', 'removed', '', '']);
    // a card deleted later stays in the record, without a link
    deleteNote(idOf('苹果'), db);
    assert.equal(by(listChanges('hsk-1', db))['苹果'].noteId, null);
    // nothing is waiting now, and the source says "unchanged" to the new fingerprint
    assert.throws(() => applyListUpdate('hsk-1', now, db), (e) => e.status === 409);
    await checkLists({ download: pandarin.download, now: now + 5 * HOUR }, db);
    assert.equal(pandarin.asked.at(-1), '"v2"');
    assert.equal(state().update, null);
    // the record outlives the list
    removeList('hsk-1', db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_changes WHERE list_id = 'hsk-1'").get().n, 5);
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('a change can be set aside: nothing is taken in, it is on the record, and it is offered again with the next change', async () => {
  const pandarin = source(V1, '"v1"');
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    feedLists(now, db);
    pandarin.set(V2, '"v2"');
    await checkLists({ download: pandarin.download, now: now + HOUR }, db);
    const after = ignoreListUpdate('hsk-1', now + 2 * HOUR, db);
    assert.equal(after.list.update, null);
    assert.equal(db.prepare('SELECT english FROM notes WHERE hanzi = ?').get('苹果').english, 'apple');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_words WHERE list_id = 'hsk-1'").get().n, 5, 'your copy of the list is as it was');
    const record = listChanges('hsk-1', db);
    assert.equal(record.length, 5);
    assert.ok(record.every((c) => c.applied === false));
    assert.deepEqual(record.find((c) => c.hanzi === '苹果').cardAfter, 'píng guǒ · apple', 'the record says the card was left as it was');
    // asked again: the same version is not offered a second time …
    await checkLists({ download: pandarin.download, now: now + 3 * HOUR }, db);
    assert.equal(state().update, null);
    // … but a further change is compared with your copy, so it brings back what was set aside
    pandarin.set(V2 + '8,桃,táo,peach\n', '"v3"');
    await checkLists({ download: pandarin.download, now: now + 4 * HOUR }, db);
    assert.deepEqual(state().update, { foundAt: now + 4 * HOUR, added: 3, removed: 1, changed: 2 });
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('a changed list updates a card that another list shares, in the merged meaning', async () => {
  await fetchList('hsk-1', { download: source(FILE_1B, '"a"').download }, db);
  await fetchList('hsk-3', { download: async () => FILE_3 }, db);
  try {
    const now = Date.now();
    judgeWord('hsk-1', '只', false, now, db); // 只 becomes a list card with both lists' meanings
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '只'").get().english, 'measure word for animals; (zhǐ) only');
    const changed = source(FILE_1B.replace('measure word for animals', 'measure word for animals and birds'), '"b"');
    await checkLists({ download: async (entry, known) => (entry.id === 'hsk-1' ? changed.download(entry, known) : { unchanged: true }), now: now + HOUR }, db);
    const [item] = listUpdate('hsk-1', db).items;
    assert.deepEqual([item.hanzi, item.card, item.cardAfter], ['只', 'updated', 'zhī · measure word for animals and birds; (zhǐ) only']);
    assert.equal(state('hsk-3').update, null);
    applyListUpdate('hsk-1', now + HOUR, db);
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '只'").get().english, 'measure word for animals and birds; (zhǐ) only');
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('a download is read only up to a size limit, whatever the server announces', async () => {
  const { readUpTo, MAX_DOWNLOAD } = await import('../lib/list-sources.js');
  assert.equal(MAX_DOWNLOAD, 10 * 1024 * 1024);
  const tooLarge = (e) => e.tooLarge === true && e.status === 502 && /too large for a word list\. The limit is 1 MB/.test(e.message);
  const MB = 1024 * 1024;
  // within the limit: the text, Chinese included
  assert.equal(await readUpTo(new Response('Word,Meaning\n你好,hello\n'), MB), 'Word,Meaning\n你好,hello\n');
  assert.equal((await readUpTo(new Response('x'.repeat(MB)), MB)).length, MB, 'exactly the limit is allowed');
  // announced as too large: refused before anything is read
  await assert.rejects(readUpTo(new Response('small', { headers: { 'content-length': String(MB + 1) } }), MB), tooLarge);
  // announces nothing, and keeps sending: given up as soon as the limit is passed, long before the end
  let sent = 0, cancelled = false;
  const endless = new ReadableStream({
    pull(c) { sent++; c.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readUpTo(new Response(endless), MB), tooLarge);
  assert.ok(cancelled && sent < 40, `stopped after ${sent} pieces of 64 KB`);
});

test('lists fetched before 便宜 was read correctly are repaired once, and the repair is in the record', async () => {
  const FILE_READINGS = 'No.,Word,Pinyin,Meaning\n1,便宜,piányi,cheap\n2,重点,zhòngdiǎn,key point\n3,大夫,dàifu,doctor\n4,苹果,píngguǒ,apple\n5,东西,dōngxi,thing\n6,嗯,ǹg,mm; uh-huh\n7,告诉,gàosu,to tell\n';
  setSettings({ newPerDay: 12, listNewPerDay: 40, oneNewLimit: false, directions: 'both', listening: true });
  await fetchList('hsk-1', { download: async () => FILE_READINGS }, db);
  try {
    feedLists(quietDay(), db);
    // as an older version left them: the app's first choice of reading, on the list's copy and on the cards
    // 东西, 嗯 and 告诉 are what the first repair (mark without a number) still left wrong
    const old = { 便宜: 'biàn yí', 重点: 'chóng diǎn', 大夫: 'dà fū', 东西: 'dōng xī', 嗯: 'en', 告诉: 'gào sù' };
    for (const [hanzi, pinyin] of Object.entries(old)) {
      db.prepare('UPDATE list_words SET pinyin = ? WHERE hanzi = ?').run(pinyin, hanzi);
      db.prepare('UPDATE notes SET pinyin = ? WHERE hanzi = ?').run(pinyin, hanzi);
    }
    db.prepare("UPDATE notes SET pinyin = 'dài fu (mine)' WHERE hanzi = '重点'").run(); // pinyin you edited yourself
    db.prepare("UPDATE notes SET pinyin = 'gào sù' , english = 'to tell (my wording)' WHERE hanzi = '告诉'").run(); // your meaning, the lists' old pinyin
    db.prepare("DELETE FROM settings WHERE key LIKE 'repaired:list-readings%'").run();
    db.prepare("INSERT INTO settings(key, value) VALUES('repaired:list-readings', '1')").run(); // the first repair has run: this one must run all the same
    const schedule = () => JSON.stringify(db.prepare('SELECT id, state, due, stability, difficulty, reps FROM cards ORDER BY id').all());
    const scheduled = schedule();
    assert.equal(repairReadings(Date.now(), db), 6);
    assert.equal(schedule(), scheduled, 'only the pinyin changes: nothing about when a card is due');
    const card = (hanzi) => db.prepare('SELECT pinyin FROM notes WHERE hanzi = ?').get(hanzi).pinyin;
    assert.deepEqual([card('便宜'), card('大夫'), card('苹果')], ['pián yi', 'dài fu', 'píng guǒ']);
    assert.deepEqual([card('东西'), card('嗯'), card('告诉')], ['dōng xi', 'ǹg', 'gào su'], 'an unedited card a list made follows, a single character too');
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '告诉'").get().english, 'to tell (my wording)', 'your meaning is not touched');
    assert.equal(card('重点'), 'dài fu (mine)'); // left alone
    assert.equal(db.prepare("SELECT pinyin FROM list_words WHERE hanzi = '重点'").get().pinyin, 'zhòng diǎn'); // the list's copy is right all the same
    const record = listChanges('hsk-1', db);
    assert.deepEqual(record.map((c) => [c.hanzi, c.card]).sort(), [['便宜', 'updated'], ['大夫', 'updated'], ['重点', 'edited'], ['东西', 'updated'], ['嗯', 'updated'], ['告诉', 'updated']].sort());
    assert.match(record.find((c) => c.hanzi === '便宜').before, /biàn yí/);
    assert.match(record.find((c) => c.hanzi === '便宜').after, /pián yi/);
    assert.equal(repairReadings(Date.now(), db), 0); // once only
    assert.equal(listChanges('hsk-1', db).length, 6);
    assert.equal(getNote(db.prepare("SELECT id FROM notes WHERE hanzi = '便宜'").get().id, db).english, 'cheap');
  } finally {
    removeList('hsk-1', db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    db.exec('DELETE FROM list_changes');
    db.prepare("DELETE FROM settings WHERE key LIKE 'repaired:list-readings%'").run();
    setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false });
  }
});
