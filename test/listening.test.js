// Listening cards: hear the Chinese, type it. A setting that starts off (setListening in lib/db.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, withNotes, quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { nextCard, answer, counts, wordDirections, studiedDirections } from '../lib/scheduler.js';
import { getSettings, setSettings } from '../lib/db.js';
import { getNote, listNotes, createNote } from '../lib/notes.js';
import { createText } from '../lib/texts.js';
import { stats } from '../lib/stats.js';
import { soundsSame } from '../lib/similar.js';
import { checkTyped, compareTyped } from '../public/shared/pinyin.js';
import { reviewKeyAction, suggestedGrade } from '../public/shared/review-logic.js';

const directions = (id) => getNote(id).cards.map((c) => c.direction);

test('off to start with: no listening card exists, so nothing can offer or count one', async () => {
  assert.equal(getSettings().listening, false);
  await withNotes([['桌子', 'table']], ({ ids }) => {
    assert.deepEqual(directions(ids[0]), ['zh2en', 'en2zh']);
    assert.deepEqual(wordDirections(getSettings()), ['zh2en', 'en2zh']);
    assert.deepEqual(studiedDirections(getSettings()), ['zh2en', 'en2zh', 'next']);
    assert.equal(counts(quietDay()).newTotal, 2);
  });
  assert.throws(() => setSettings({ listening: 'yes' }), { status: 400 });
});

test('switching it on gives every phrase one listening card, and so does adding a phrase while it is on', async () => {
  await withNotes([['桌子', 'table']], ({ ids }) => {
    createText({ title: '试验', lines: [{ hanzi: '床前明月光', english: 'Before my bed, the bright moonlight' }] });
    const line = listNotes('床前')[0].id;
    for (let i = 0; i < 2; i++) setSettings({ listening: true }); // twice: still one each
    const later = createNote({ hanzi: '椅子', english: 'chair' });
    assert.deepEqual([ids[0], later, line].map(directions), [['zh2en', 'en2zh', 'listen'], ['zh2en', 'en2zh', 'listen'], ['zh2en', 'en2zh', 'listen', 'next']]);
  });
});

test('switching it off removes the unstudied ones and keeps what a studied one remembers', async () => {
  await withNotes([['桌子', 'table'], ['面包', 'bread']], ({ ids, cardOf }) => {
    setSettings({ listening: true });
    const now = quietDay();
    answer(cardOf(ids[0], 'listen').id, 3, { now });
    const studied = cardOf(ids[0], 'listen');
    setSettings({ listening: false });
    assert.deepEqual(directions(ids[1]), ['zh2en', 'en2zh'], 'never studied: gone');
    assert.deepEqual(cardOf(ids[0], 'listen'), studied, 'studied: kept exactly as it was');
    // …but unseen: not offered, not counted, not in the statistics
    for (let day = 0; day < 40; day += 13) assert.notEqual(nextCard(now + day * DAY)?.direction, 'listen');
    assert.equal(stats(now + 30 * DAY).forecast.reduce((n, d) => n + d.due, 0), 0);
    // on again: the studied one goes on from where it was, the other starts as a new card
    setSettings({ listening: true });
    assert.deepEqual(cardOf(ids[0], 'listen'), studied);
    assert.equal(cardOf(ids[1], 'listen').state, 0);
  });
});

test('a listening card comes after the two others of its word, a day apart, and has its own switch', async () => {
  setSettings({ listening: true, newPerDay: 500, directions: 'both' });
  await withNotes([['桌子', 'table']], ({ ids }) => {
    const now = quietDay(), met = [];
    for (let day = 0; day < 3; day++) {
      const card = nextCard(now + day * DAY);
      met.push(card.direction);
      answer(card.id, 4, { now: now + day * DAY });
      assert.equal(nextCard(now + day * DAY + 1000), null, 'one card of a word a day');
    }
    assert.deepEqual(met, ['zh2en', 'en2zh', 'listen']);
  });
  await withNotes([['面包', 'bread']], () => {
    setSettings({ directions: 'zh2en' }); // one direction only: the listening card is still studied
    assert.deepEqual(wordDirections(getSettings()), ['zh2en', 'listen']);
  });
});

test('a deck from before the switch keeps its listening cards, unseen, until the box is ticked', async () => {
  // Older versions gave every note a listening card and studied them unless told otherwise. Nothing
  // converts such a deck: its cards stay where they are, and ticking the box brings them back as they were.
  await withNotes([['桌子', 'table'], ['面包', 'bread']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    for (const id of ids) db.prepare("INSERT INTO cards(note_id, direction, due) VALUES(?, 'listen', ?)").run(id, now - DAY);
    db.prepare('UPDATE cards SET state = 2, stability = 9, difficulty = 5, reps = 3, last_review = ?, due = ? WHERE id = ?').run(now - 9 * DAY, now - DAY, cardOf(ids[0], 'listen').id);
    const before = ids.map((id) => cardOf(id, 'listen'));
    assert.equal(getSettings().listening, false, 'the setting was never stored, so it reads as off');
    assert.equal(counts(now).newTotal, 4, 'two words, two cards each: the listening cards are not counted');
    assert.notEqual(nextCard(now)?.direction, 'listen', 'nor offered, even the one that is due');
    setSettings({ listening: true });
    assert.deepEqual(ids.map((id) => cardOf(id, 'listen')), before, 'ticking the box: every card as it was, progress included');
    assert.equal(nextCard(now).direction, 'listen', 'and the due one is asked first');
  });
});

test('other characters with the same sound are told apart from a mistake', async () => {
  await withNotes([['他', 'he'], ['再见', 'goodbye'], ['妈妈', 'mum'], ['绿', 'green'], ['我得走', 'I must go']], ({ ids, db }) => {
    db.prepare("UPDATE notes SET pinyin = 'wǒ děi zǒu' WHERE id = ?").run(ids[4]);
    const same = (i, typed) => soundsSame(ids[i], typed);
    assert.equal(same(0, '她'), true);
    assert.equal(same(0, '它'), true);
    assert.equal(same(0, '塔'), false, 'tǎ: the same letters with another tone is another sound');
    assert.equal(same(0, '他'), false, 'the card itself is not "other characters"');
    assert.equal(same(0, '她们'), false, 'one character too many');
    assert.equal(same(1, '在见'), true);
    assert.equal(same(1, '在贱'), true, 'every character may differ');
    assert.equal(same(1, '再建'), true);
    assert.equal(same(1, '再间'), false, 'jiān');
    assert.equal(same(2, '妈吗'), true, 'the card says the second 妈 without a tone: 吗 is said so too');
    assert.equal(same(2, '妈马'), true, 'and any tone of ma matches a toneless ma');
    assert.equal(same(3, '路'), false, 'lù is not lǜ: ü is its own sound');
    assert.equal(same(3, '律'), true);
    assert.equal(same(4, '我得走'), false);
    assert.equal(same(4, '我的走'), false, '的 is never read děi');
    assert.equal(same(0, 'ta'), false, 'pinyin is not characters');
    assert.equal(same(0, ''), false);
    assert.equal(soundsSame(987654, '她'), false, 'no such card');
  });
  // what the page then does with it
  assert.equal(checkTyped('她', { hanzi: '他', pinyin: 'tā' }), 'no', 'the plain check cannot know: it has no dictionary');
  assert.equal(suggestedGrade('sound'), 2);
  // and through the server, as the page asks
  await withServer(async ({ base }) => {
    const id = createNote({ hanzi: '在', english: 'at' });
    const ask = async (body) => (await fetch(base + '/api/review/sound', { method: 'POST', headers: { 'content-type': 'application/json', 'x-mandarinmaxxing': 'page' }, body: JSON.stringify(body) })).json();
    assert.deepEqual(await ask({ noteId: id, typed: '再' }), { same: true });
    assert.deepEqual(await ask({ noteId: id, typed: '菜' }), { same: false });
  });
});

test('an accent typed as a separate character counts as the accented letter', () => {
  const card = { hanzi: '你好', pinyin: 'nǐ hǎo' };
  const apart = 'nǐ hǎo'.normalize('NFD'); // i + accent, a + accent: what some keyboards produce
  assert.notEqual(apart, 'nǐ hǎo');
  assert.equal(checkTyped(apart, card), 'ok');
  assert.deepEqual(compareTyped(apart, card).map((p) => `${p.text}:${p.mark}`), ['nǐ:ok', 'hǎo:ok']);
  assert.equal(checkTyped('nǚ'.normalize('NFD'), { hanzi: '女', pinyin: 'nǚ' }), 'ok', 'ü with a tone is two accents on one letter');
  assert.equal(checkTyped(apart, { hanzi: '你好', pinyin: apart }), 'ok', 'also when the card itself is written that way');
});

test('on a listening card p plays the sound before the answer shows, and t does nothing', () => {
  assert.deepEqual(reviewKeyAction({ key: 'p' }, { flipped: false, listen: true }), { do: 'speak' });
  assert.equal(reviewKeyAction({ key: 'p' }, { flipped: false }), null);
  assert.equal(reviewKeyAction({ key: 't' }, { flipped: false, listen: true }), null);
  assert.deepEqual(reviewKeyAction({ key: 't' }, { flipped: false }), { do: 'mode' });
});
