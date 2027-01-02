// "Easy to mix up" (lib/similar.js): which words count as alike, what a card is shown beside, and
// what a wrong typed answer leaves behind.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withServer, quietDay, DAY } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote } from '../lib/notes.js';
import { nextCard, counts, answer, undo } from '../lib/scheduler.js';
import { waitingNote } from '../public/shared/review-logic.js';
import { describe } from '../lib/lookup.js';
import { stats } from '../lib/stats.js';
import { shapeAlike, compare, lookalikes, recordMixup } from '../lib/similar.js';

const word = (key, pinyin) => ({ key, pinyin });
const add = (hanzi, pinyin, english) => createNote({ hanzi, pinyin, english });
const studied = (noteId) => openDb().prepare('UPDATE cards SET state = 2 WHERE note_id = ?').run(noteId);

test('two characters look alike when they differ by a radical, share their parts, or are a known pair', () => {
  assert.match(shapeAlike('请', '清'), /both contain 青/, 'the same character with another radical');
  assert.match(shapeAlike('很', '跟'), /both contain 艮/);
  assert.equal(shapeAlike('未', '末'), 'similar shape', 'written down: a stroke apart');
  assert.equal(shapeAlike('人', '入'), 'similar shape');
  assert.equal(shapeAlike('己', '已'), 'similar shape');
  assert.equal(shapeAlike('加', '另'), 'built from the same parts');
  // a part that hundreds of characters use makes nothing look alike
  for (const [a, b] of [['他', '们'], ['你', '好'], ['欢', '对'], ['河', '海'], ['吃', '喝'], ['好', '好']]) {
    assert.equal(shapeAlike(a, b), null, a + b);
  }
});

test('two words are compared by shape, by sound and by order', () => {
  assert.deepEqual(compare(word('他', 'tā'), word('她', 'tā')), { kind: 'shape', why: 'similar shape: both contain 也; same sound' });
  assert.deepEqual(compare(word('买', 'mǎi'), word('卖', 'mài')), { kind: 'shape', why: 'similar shape; same sound, different tone' });
  assert.deepEqual(compare(word('是', 'shì'), word('十', 'shí')), { kind: 'sound', why: 'same sound, different tone' });
  assert.deepEqual(compare(word('眼睛', 'yǎn jing'), word('眼镜', 'yǎn jìng')), { kind: 'sound', why: 'same sound, different tones' });
  assert.deepEqual(compare(word('蜜蜂', 'mì fēng'), word('蜂蜜', 'fēng mì')), { kind: 'order', why: 'same characters, different order' });
  assert.equal(compare(word('他们', 'tā men'), word('她们', 'tā men')).kind, 'shape', 'one character of a word differs');
  // not alike: other sounds, other lengths, the same word, pinyin that does not fit, sentences
  assert.equal(compare(word('你好', 'nǐ hǎo'), word('再见', 'zài jiàn')), null);
  assert.equal(compare(word('他', 'tā'), word('他们', 'tā men')), null);
  assert.equal(compare(word('他', 'tā'), word('他', 'tā')), null);
  assert.equal(compare(word('是', 'shì'), word('十', '')), null);
  assert.equal(compare(word('我是他的朋友', 'wǒ shì tā de péng you'), word('我是她的朋友', 'wǒ shì tā de péng you')), null);
});

test('ü and u are different sounds: 女 (nǚ) and 努 (nǔ) are not "the same sound"', () => {
  assert.equal(compare({ key: '女', pinyin: 'nǚ' }, { key: '努', pinyin: 'nǔ' }), null);
  assert.equal(compare({ key: '路', pinyin: 'lù' }, { key: '绿', pinyin: 'lǜ' }), null);
  assert.equal(compare({ key: '旅行', pinyin: 'lǚ xíng' }, { key: '鲁行', pinyin: 'lǔ xíng' }), null);
  assert.equal(compare({ key: '旅', pinyin: 'lǚ' }, { key: '绿', pinyin: 'lǜ' }).why, 'same sound, different tone');
  assert.equal(compare({ key: '路', pinyin: 'lù' }, { key: '鹿', pinyin: 'lù' }).why, 'same sound');
  // so meeting 女 does not hold 努 back for a day
  const before = setSettings({});
  setSettings({ mixUps: true, newPerDay: 20, oneNewLimit: false, directions: 'zh2en', listening: false });
  const ids = [createNote({ hanzi: '女', pinyin: 'nǚ', english: 'woman' }), createNote({ hanzi: '努', pinyin: 'nǔ', english: 'to strive' })];
  try {
    const now = quietDay();
    answer(nextCard(now).id, 4, { now });
    assert.deepEqual([counts(now).new, counts(now).newHeldAlike], [1, 0]);
  } finally { ids.forEach((id) => deleteNote(id)); setSettings({ mixUps: before.mixUps, newPerDay: before.newPerDay, oneNewLimit: before.oneNewLimit, directions: before.directions, listening: before.listening }); }
});

test('a card is shown beside the cards it resembles; a review only beside the ones already studied', () => {
  const he = add('他', 'tā', 'he'), she = add('她', 'tā', 'she'), it = add('它', 'tā', 'it');
  add('你好', 'nǐ hǎo', 'hello');
  const shown = lookalikes('他', { noteId: he, pinyin: 'tā' });
  assert.deepEqual(shown.map((l) => l.word), ['她', '它'], 'alike in two ways before alike in one');
  assert.deepEqual(shown[0], { word: '她', pinyin: 'tā', english: 'she', noteId: she, kind: 'shape', why: 'similar shape: both contain 也; same sound', times: 0 });
  assert.equal(shown[1].noteId, it);
  // in a review, a word you have not met yet is not put next to the answer
  assert.deepEqual(lookalikes('他', { noteId: he, pinyin: 'tā', studiedOnly: true }), []);
  studied(it);
  assert.deepEqual(lookalikes('他', { noteId: he, pinyin: 'tā', studiedOnly: true }).map((l) => l.word), ['它']);
  const card = nextCard(Date.now() + 1000);
  assert.ok(Array.isArray(card.lookalikes), 'every card to review says what it is easy to take for');
  // the Add form: text that is not a card yet is compared with your cards, with the dictionary's pinyin
  assert.deepEqual(describe('牠').lookalikes.map((l) => l.word).sort(), ['他', '她', '它'].sort());
  assert.deepEqual(describe('再见').lookalikes, []);
  // switched off in Settings, nothing is shown anywhere
  setSettings({ mixUps: false });
  assert.deepEqual(lookalikes('他', { noteId: he, pinyin: 'tā' }), []);
  assert.deepEqual(describe('牠').lookalikes, []);
});

test('a wrong typed answer that is another word is remembered, and the two are shown together from then on', () => {
  const buy = add('买', 'mǎi', 'to buy'), very = add('很', 'hěn', 'very'), root = add('根', 'gēn', 'root');
  const hello = add('你好', 'nǐ hǎo', 'hello'), bye = add('再见', 'zài jiàn', 'goodbye');
  // not another word: right, only the tones off, nothing typed, nonsense
  for (const typed of ['mai3', 'mai4', 'mai', '', 'zzz', 'xyz1']) assert.equal(recordMixup(buy, typed), null, typed);
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM mixups').get().n, 0);

  // pinyin of another card
  assert.deepEqual(recordMixup(very, 'gen1'), { word: '根', pinyin: 'gēn', english: 'root', noteId: root });
  assert.deepEqual(recordMixup(very, 'gēn'), { word: '根', pinyin: 'gēn', english: 'root', noteId: root });
  // characters of another card, however unlike the answer
  assert.equal(recordMixup(hello, '再见').noteId, bye);
  // characters of a word that is not a card, but is a real word resembling the answer
  assert.deepEqual(recordMixup(buy, '卖'), { word: '卖', pinyin: 'mài', english: recordMixup(buy, '卖').english, noteId: null });
  assert.equal(recordMixup(buy, '猫'), null, 'a real word that is nothing like the answer is a slip');

  const beside = lookalikes('很', { noteId: very, pinyin: 'hěn' });
  assert.deepEqual([beside[0].word, beside[0].times, beside[0].why], ['根', 2, 'similar shape: both contain 艮']);
  // the other card shows it too, and a pair that is not alike in any way says why it is there
  assert.deepEqual(lookalikes('根', { noteId: root, pinyin: 'gēn' }).map((l) => [l.word, l.times]), [['很', 2]]);
  assert.deepEqual(lookalikes('你好', { noteId: hello, pinyin: 'nǐ hǎo' }).map((l) => [l.word, l.why, l.times]), [['再见', 'you have given one for the other', 1]]);
  assert.deepEqual(lookalikes('买', { noteId: buy, pinyin: 'mǎi' }).map((l) => [l.word, l.noteId, l.times]), [['卖', null, 2]]);

  // several cards with the sounds typed and no tones to choose by: no guess
  add('跟', 'gēn', 'with'); add('亘', 'gèn', 'extending');
  assert.equal(recordMixup(very, 'gen'), null);
  assert.equal(recordMixup(very, 'gen4').word, '亘', 'the tone typed says which');

  const table = stats().mixups;
  assert.deepEqual(table.map((m) => m.hanzi + m.otherHanzi + m.count).slice(0, 2).sort(), ['买卖2', '很根2'].sort(), 'the most frequent first');
  assert.equal(table.find((m) => m.otherHanzi === '卖').otherId, null);
  // deleting a card takes its mix-ups with it
  deleteNote(very);
  assert.equal(openDb().prepare('SELECT COUNT(*) n FROM mixups WHERE note_id = ?').get(very).n, 0);
});

test('the routes: a card comes with its look-alikes, and a mix-up is recorded', async () => {
  const he = add('他', 'tā', 'he'), she = add('她', 'tā', 'she');
  await withServer(async ({ base }) => {
    const note = await (await fetch(`${base}/api/notes/${he}`)).json();
    assert.deepEqual(note.lookalikes.map((l) => l.noteId), [she]);
    const sent = await fetch(`${base}/api/review/mixup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ noteId: he, typed: '她' }) });
    assert.equal((await sent.json()).mixup.noteId, she);
    const none = await fetch(`${base}/api/review/mixup`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ noteId: he, typed: 'ta1' }) });
    assert.equal((await none.json()).mixup, null);
    // the Add page's lookup takes the pinyin you typed, and the English goes with that reading
    const asked = (more) => fetch(`${base}/api/breakdown?text=${encodeURIComponent('便宜')}${more}`).then((r) => r.json());
    assert.deepEqual([(await asked('')).english, (await asked('&pinyin=' + encodeURIComponent('piányi'))).english.split(';')[0]], ['convenient', 'cheap']);
    const saved = await fetch(`${base}/api/settings`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mixUps: false }) });
    assert.equal((await saved.json()).mixUps, false);
  });
});

test('two look-alikes are not met for the first time on the same day, and the count of new cards knows it', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const buy = add('买', 'mǎi', 'to buy'), sell = add('卖', 'mài', 'to sell'), hello = add('你好', 'nǐ hǎo', 'hello');
  const now = quietDay();
  const noteOf = (card) => card?.note_id ?? null;
  // three phrases are new, but only two can be shown today: once 买 is met, 卖 will wait
  assert.equal(counts(now).new, 2);
  assert.equal(counts(now).newHeldAlike, 0, 'nothing is held yet: no word has been met today');
  const first = nextCard(now);
  assert.equal(noteOf(first), buy);
  answer(first.id, 3, { now });
  const after = counts(now + 1000);
  assert.deepEqual([after.new, after.newHeldAlike], [1, 3], 'the three cards of 卖 wait; 你好 is still to come');
  const second = nextCard(now + 1000);
  assert.equal(noteOf(second), hello, '卖 was next in line, and is passed over');
  answer(second.id, 3, { now: now + 1000 });
  const done = counts(now + 2000);
  assert.equal(done.new, 0);
  assert.deepEqual([done.newHeld, done.newHeldAlike], [7, 3], '4 wait as the other cards of a phrase studied today, 3 as look-alikes');
  assert.equal(waitingNote(done), '7 new cards are coming tomorrow, since they’re too similar to ones you’ve seen today.');
  assert.equal(waitingNote({ newTotal: 3, newHeld: 3, newHeldAlike: 3 }), '3 new cards are coming tomorrow, since they’re too similar to ones you’ve seen today.');
  assert.equal(waitingNote({ newTotal: 1, newHeld: 1, newHeldAlike: 1 }), '1 new card is coming tomorrow, since it’s too similar to one you’ve seen today.');
  // taking the answer back lets 卖 through again
  undo(); undo();
  assert.equal(counts(now).newHeldAlike, 0);
  answer(first.id, 3, { now });
  // tomorrow it is 卖's turn, and it holds nothing back: 买 is no longer unmet
  const tomorrow = now + DAY;
  const news = [];
  for (let card; (card = nextCard(tomorrow)) && news.length < 6; ) { if (card.reps === 0) news.push(card.note_id); answer(card.id, 3, { now: tomorrow }); }
  assert.ok(news.includes(sell), '卖 is met the day after');
  assert.equal(counts(tomorrow + 1000).newHeldAlike, 0, 'a word you already study is never held by this rule');
});

test('the look-alike rule only keeps two first meetings apart, and the setting switches it off', () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const now = quietDay();
  // a sentence, and a word of another length, are never held
  add('他', 'tā', 'he'); add('他们', 'tā men', 'they'); const she = add('她', 'tā', 'she');
  answer(nextCard(now).id, 3, { now });
  assert.equal(counts(now + 1000).newHeldAlike, 3, 'only 她 waits');
  // switched off: 她 can come today as well
  setSettings({ mixUps: false });
  const off = counts(now + 1000);
  assert.deepEqual([off.new, off.newHeldAlike], [2, 0]);
  const shown = [];
  for (let card; (card = nextCard(now + 1000)) && shown.length < 8; ) { shown.push(card.note_id); answer(card.id, 3, { now: now + 1000 }); }
  assert.ok(shown.includes(she));
});
