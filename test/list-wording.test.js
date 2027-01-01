// What a card says when a word list makes it, and when a list may reword it (lib/list-wording.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, quietDay } from './helpers.js'; // first: it points the app at a throwaway data folder
import { FILE_1B, FILE_3, LINK, play, clean } from './list-helpers.js';
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote, getNote, updateNote } from '../lib/notes.js';
import { fetchList, removeList, updateList, feedLists, moreNow, checkWords, judgeWord, listLists, previewLink, addLink } from '../lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate } from '../lib/list-updates.js';

const db = openDb();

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

test('a list from a link never rewords a card you already have', () => clean(async () => {
  // a ready-made list has two of the words; one of your own cards a third
  const HSK = 'No.,Word,Pinyin,Meaning\n1,葡萄,pútao,grapes (HSK)\n2,你好,nǐhǎo,hello (HSK)\n';
  await fetchList('hsk-1', { download: async () => HSK }, db);
  const own = createNote({ hanzi: '草莓', english: 'my strawberry' }, db);
  const now = quietDay();
  feedLists(now, db);
  const card = (hanzi) => db.prepare('SELECT english, pinyin, needs_check AS flagged, source FROM notes WHERE hanzi = ?').get(hanzi);
  const before = { grape: { ...card('葡萄') }, hello: { ...card('你好') } };
  assert.equal(before.grape.english, 'grapes (HSK)');
  // the linked file gives 葡萄 another meaning, and 你好 none at all (so the dictionary's guess)
  const first = await addLink(LINK, { name: 'Class', trust: true, download: play() }, db);
  assert.deepEqual({ ...card('葡萄') }, before.grape);  // not "grapes (HSK); grape"
  assert.deepEqual({ ...card('你好') }, before.hello);   // and no dictionary guess added to a real meaning
  assert.equal(getNote(own.id ?? own, db).english, 'my strawberry');
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === first.id).fetched.merged, []); // nothing to announce
  // a second linked list with other wording changes nothing on the first one's cards either
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card('香蕉').english, 'banana');
  await addLink('https://lists.example/second.csv', { name: 'Second', download: play('Word,Meaning\n香蕉,a yellow fruit\n的,possessive\n') }, db);
  assert.equal(card('香蕉').english, 'banana');
  assert.equal(card('的').english, 'of');
  // a ready-made list fetched later leaves it alone too: the linked list gave a meaning of its own, and you may be learning it
  await fetchList('hsk-2', { download: async () => 'No.,Word,Pinyin,Meaning\n1,香蕉,xiāngjiāo,banana (HSK)\n' }, db);
  assert.equal(card('香蕉').english, 'banana');
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === 'hsk-2').fetched.merged, []);
}));

test('a ready-made list replaces the dictionary’s guess on a card, and nothing else', () => clean(async () => {
  const now = quietDay();
  const card = (hanzi) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE hanzi = ?').get(hanzi) });
  const hsk = (rows) => async () => ({ text: 'No.,Word,Pinyin,Meaning\n' + rows.map((r, i) => `${i + 1},${r}`).join('\n') + '\n', etag: `"${rows.length}"`, modified: '' });
  const HSK1 = ['你好,nǐhǎo,hello (HSK)', '葡萄,pútao,grapes (HSK)', '香蕉,xiāngjiāo,banana (HSK)', '苹果,píngguǒ,apple (HSK)'];
  // three words without a meaning (the dictionary's guess, marked "check") and one with its own
  const first = await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n你好,\n葡萄,grape\n香蕉,\n西瓜,\n') }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card('你好').flagged, 1);
  // saving a card by hand takes the "check" flag off, also with the meaning unchanged: it is no longer a guess
  const banana = db.prepare("SELECT id, pinyin, english FROM notes WHERE hanzi = '香蕉'").get();
  updateNote(banana.id, { hanzi: '香蕉', pinyin: banana.pinyin, english: banana.english }, db);
  assert.deepEqual(card('香蕉'), { english: banana.english, flagged: 0 });
  const melon = card('西瓜');
  await fetchList('hsk-1', { download: hsk(HSK1) }, db);
  assert.deepEqual([card('你好'), card('葡萄').english, card('香蕉').english, card('西瓜')], [{ english: 'hello (HSK)', flagged: 0 }, 'grape', banana.english, melon]);
  // the page is told which cards were replaced
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === 'hsk-1').fetched.merged.map((m) => [m.hanzi, m.after, m.replaced]), [['你好', 'hello (HSK)', true]]);
  // a word that becomes a card only now takes the ready-made meaning from the start
  await addLink('https://lists.example/late.csv', { name: 'Late', download: play('Word,Meaning\n苹果,\n') }, db);
  feedLists(now, db);
  assert.deepEqual(card('苹果'), { english: 'apple (HSK)', flagged: 0 });
  // a ready-made list that gains the word later, in an update: the replacement is shown like any other change
  await checkLists({ download: async (entry) => (entry.id === 'hsk-1' ? hsk([...HSK1, '西瓜,xīguā,watermelon (HSK)'])() : { unchanged: true }), now: now + DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card, i.cardAfter]), [['西瓜', 'updated', 'xī guā · watermelon (HSK)']]);
  applyListUpdate('hsk-1', now + DAY, db);
  assert.deepEqual(card('西瓜'), { english: 'watermelon (HSK)', flagged: 0 });
  // the linked list later gives 你好 a meaning of its own: the card says what the ready-made list says, so it is kept
  await checkLists({ download: async (entry) => (entry.url === LINK ? { text: 'Word,Meaning\n你好,hi there\n葡萄,grape\n香蕉,\n西瓜,\n', etag: '', modified: '' } : { unchanged: true }), now: now + 2 * DAY, force: true }, db);
  assert.deepEqual(listUpdate(first.id, db).items.map((i) => [i.hanzi, i.card]), [['你好', 'kept']]);
  applyListUpdate(first.id, now + 2 * DAY, db);
  assert.equal(card('你好').english, 'hello (HSK)');
}));

test('a new card takes its wording from the list that makes it, however it is made', () => clean(async () => {
  const now = quietDay();
  const card = (hanzi) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE hanzi = ?').get(hanzi) });
  // the ready-made list is added first, and has every word
  await fetchList('hsk-1', { download: async () => 'No.,Word,Pinyin,Meaning\n1,葡萄,pútao,grape (HSK)\n2,香蕉,xiāngjiāo,banana (HSK)\n3,西瓜,xīguā,watermelon (HSK)\n4,苹果,píngguǒ,apple (HSK)\n5,草莓,cǎoméi,strawberry (HSK)\n' }, db);
  updateList('hsk-1', { paused: true }, db); // so that every card below is made by the linked list
  const TEACHER = 'Word,Meaning\n葡萄,grape (teacher)\n香蕉,banana (teacher)\n西瓜,watermelon (teacher)\n苹果,\n草莓,strawberry (teacher)\n';
  const seen = await previewLink(LINK, { trust: true, download: play(TEACHER) }, db);
  assert.equal(seen.sample[0].english, 'grape (teacher)');
  const { id } = await addLink(LINK, { name: 'Class', trust: true, download: play(TEACHER) }, db);
  // the check, both answers
  judgeWord(id, '香蕉', true, now, db);
  judgeWord(id, '西瓜', false, now, db);
  assert.deepEqual([card('香蕉').english, card('西瓜').english], ['banana (teacher)', 'watermelon (teacher)']);
  // "More now": the card says what the preview said, not what the list added earlier says
  moreNow(id, now, db);
  assert.equal(card('葡萄').english, 'grape (teacher)');
  // the daily words: the word without a meaning takes the ready-made one, the other its own
  db.exec('DELETE FROM notes');
  updateList(id, { paused: false }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now + DAY, db);
  assert.deepEqual([card('葡萄'), card('苹果'), card('草莓').english], [{ english: 'grape (teacher)', flagged: 0 }, { english: 'apple (HSK)', flagged: 0 }, 'strawberry (teacher)']);
  // and a card the ready-made list makes says what that list says
  db.exec('DELETE FROM notes');
  updateList(id, { paused: true }, db); updateList('hsk-1', { paused: false }, db);
  feedLists(now + 2 * DAY, db);
  assert.equal(card('葡萄').english, 'grape (HSK)');
}));

test('a card that follows a ready-made list keeps following it, whatever a linked list says later', () => clean(async () => {
  const now = quietDay();
  const card = () => ({ ...db.prepare("SELECT english, needs_check AS flagged FROM notes WHERE hanzi = '葡萄'").get() });
  const hsk = (meaning, etag) => async (entry) => (entry.id === 'hsk-1' ? { text: `No.,Word,Pinyin,Meaning\n1,葡萄,pútao,${meaning}\n`, etag, modified: '' } : { unchanged: true });
  const link = (meaning) => async (entry) => (entry.url === LINK ? { text: `Word,Meaning\n葡萄,${meaning}\n`, etag: '', modified: '' } : { unchanged: true });
  // a linked list with no meaning makes the card; the ready-made list replaces the guess
  const { id } = await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n葡萄,\n') }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card().flagged, 1);
  await fetchList('hsk-1', { download: hsk('grape (HSK)', '"1"') }, db);
  assert.deepEqual(card(), { english: 'grape (HSK)', flagged: 0 });
  // the linked list gains a meaning of its own, and the update is taken in: the card says what HSK says, so it is kept
  await checkLists({ download: link('grape (teacher)'), now: now + DAY, force: true }, db);
  assert.deepEqual(listUpdate(id, db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'kept']]);
  applyListUpdate(id, now + DAY, db);
  assert.equal(card().english, 'grape (HSK)');
  // the ready-made list corrects its meaning: the card was following it, so it takes the correction
  await checkLists({ download: hsk('grape (HSK corrected)', '"2"'), now: now + 2 * DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card, i.cardAfter]), [['葡萄', 'updated', 'pú tao · grape (HSK corrected)']]);
  applyListUpdate('hsk-1', now + 2 * DAY, db);
  assert.deepEqual(card(), { english: 'grape (HSK corrected)', flagged: 0 });
  // the other way round: a card saying what the linked list gave it follows that list, and not the ready-made one
  db.exec('DELETE FROM notes');
  updateList('hsk-1', { paused: true }, db);
  feedLists(now + 3 * DAY, db);
  assert.equal(card().english, 'grape (teacher)');
  await checkLists({ download: hsk('grape (HSK again)', '"3"'), now: now + 4 * DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'edited']]);
  applyListUpdate('hsk-1', now + 4 * DAY, db);
  await checkLists({ download: link('grape (new teacher)'), now: now + 5 * DAY, force: true }, db);
  assert.deepEqual(listUpdate(id, db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'updated']]);
  applyListUpdate(id, now + 5 * DAY, db);
  assert.equal(card().english, 'grape (new teacher)');
}));
