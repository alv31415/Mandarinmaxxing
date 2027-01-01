// The numbers on the Stats page (lib/stats.js), on a small deck whose every answer is written down here.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, setSettings } from '../lib/db.js';
import { createNote, getNote } from '../lib/notes.js';
import { dayStart, shiftDay } from '../lib/scheduler.js';
import { stats } from '../lib/stats.js';

test('the Stats page counts what this deck holds, number by number', () => {
  const db = openDb();
  setSettings({ directions: 'both' });
  // noon on a quiet day, far ahead; the study day it belongs to began at 04:00
  const noon = new Date(Date.now() + 2000 * DAY); noon.setHours(12, 0, 0, 0);
  const now = noon.getTime(), today = dayStart(now);
  const card = (hanzi, english, tags) => getNote(createNote({ hanzi, english, tags })).cards.find((c) => c.direction === 'zh2en').id;
  const table = card('桌子', 'table', ['家']), chair = card('椅子', 'chair', ['家']), dog = card('狗', 'dog', ['动物']), cat = card('猫', 'cat', ['动物']);
  const set = (id, state, due, lapses = 0) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = 5, difficulty = 5, lapses = ? WHERE id = ?').run(state, due, lapses, id);
  set(table, 2, now - 3 * DAY);                  // in review, overdue: counts as due today
  set(chair, 3, now - MIN, 2);                    // forgotten and being relearnt: due today
  set(dog, 2, shiftDay(today, 2) + 3600000);     // in review, due the day after tomorrow
  set(cat, 1, shiftDay(today, 1) + 3600000);     // in its first steps, due tomorrow
  // every answer ever given: [card, when, grade, the state the card was in, time on screen]
  const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev, duration_ms) VALUES(?, ?, ?, 'flip', json_object('state', ?), ?)");
  const answers = [
    [table, today + 3600000, 3, 2, 30000],              // today: a review remembered
    [table, today + 2 * 3600000, 2, 2, 30000],          // today: "hard" is still remembered
    [chair, today + 3 * 3600000, 1, 2, 600000],         // today: a review forgotten, with the card left on screen for ten minutes
    [chair, today - 3600000, 1, 2, 60000],              // yesterday, an hour before the day turned: forgotten
    [chair, today - 2 * 3600000, 3, 0, 60000],          // yesterday: a first meeting, which is not a review
    [dog, shiftDay(today, -1) - 3600000, 4, 2, 60000],  // the day before yesterday
    [cat, shiftDay(today, -1) - 2 * 3600000, 3, 1, 60000], // the day before yesterday: a card in its first steps
  ];
  for (const a of answers) log.run(...a);

  const s = stats(now), t = s.totals;
  assert.deepEqual([t.notes, t.reviews, t.reviewsToday, t.minutesToday], [4, 7, 3, 3], 'the ten minutes count as two: longer than that, you had walked away');
  assert.equal(t.retention, 3 / 5, 'of the five answers to a card in review, three were remembered');
  assert.equal(t.streak, 3);
  // the cards of the directions you study, by where they are: the other direction of each phrase is still new
  assert.deepEqual([t.new, t.learning, t.review], [4, 2, 2], 'a card being relearnt counts as learning');
  // the last three days of the chart: how many answers, and how many of them remembered
  assert.deepEqual(s.activity.slice(-3).map((d) => [d.day, d.reviews, d.correct]),
    [[shiftDay(today, -2), 2, 2], [shiftDay(today, -1), 2, 1], [today, 3, 2]]);
  // what comes due: today (with everything overdue), tomorrow, the day after
  assert.deepEqual(s.forecast.slice(0, 4).map((d) => [d.day, d.due]), [[today, 2], [shiftDay(today, 1), 1], [shiftDay(today, 2), 1], [shiftDay(today, 3), 0]]);
  // the hardest cards: the one forgotten most often, for the times it was asked, comes first
  assert.deepEqual(s.cards.map((c) => [c.hanzi, c.attempts, c.failures]), [['椅子', 3, 2], ['桌子', 2, 0], ['狗', 1, 0], ['猫', 1, 0]]);
  // with each of them: how long it was on screen on average, how often it was forgotten, and when it is due
  const hardest = s.cards[0];
  assert.deepEqual([hardest.avg_ms, hardest.lapses, hardest.due, hardest.direction], [(600000 + 60000 + 60000) / 3, 2, now - MIN, 'zh2en']);
  // by tag: the cards of each, and how often an answer to one of them was right
  const tag = (name) => { const { notes, learning, review, due, attempts, recall, new: unmet } = s.tags.find((x) => x.name === name); return { notes, unmet, learning, review, due, attempts, recall }; };
  assert.deepEqual(tag('家'), { notes: 2, unmet: 2, learning: 1, review: 1, due: 2, attempts: 5, recall: 3 / 5 });
  assert.deepEqual(tag('动物'), { notes: 2, unmet: 2, learning: 1, review: 1, due: 0, attempts: 2, recall: 1 });
  // studying one direction only: the cards of the other are not counted, here the four that were still new
  setSettings({ directions: 'zh2en' });
  const oneWay = stats(now).totals;
  assert.deepEqual([oneWay.new, oneWay.learning, oneWay.review], [0, 2, 2]);
  setSettings({ directions: 'both' });
  // the characters in the deck, and the radicals and components they are built from, the commonest first
  assert.deepEqual([t.characters, t.radicals], [5, 3]);
  assert.deepEqual(s.characters.map((c) => [c.ch, c.count])[0], ['子', 2]);
  assert.deepEqual(s.radicals.map((r) => [r.ch, r.count, r.chars]), [['木', 2, ['桌', '椅']], ['犭', 2, ['狗', '猫']], ['子', 1, ['子']]]);
  assert.deepEqual(s.components.slice(0, 2).map((c) => [c.ch, c.count]), [['一', 3], ['丨', 2]]);
  assert.ok(s.components.every((c, i, all) => i === 0 || all[i - 1].count >= c.count), 'the commonest component first');
  // "Due" beside a tag counts a review for the whole of its day, as Review does, and a card being learnt from its minute
  const dueIn = (name) => stats(now).tags.find((x) => x.name === name).due;
  set(dog, 2, now + 3 * 3600000);
  assert.equal(dueIn('动物'), 1, 'a review due at three this afternoon is due today');
  set(dog, 1, now + 3 * 3600000);
  assert.equal(dueIn('动物'), 0, 'a card being learnt is not due until then');
  // HSK: the four words are all on the lists, so four are known in all, out of thousands
  assert.equal(s.hsk[0].level, 1);
  assert.equal(s.hsk.reduce((sum, level) => sum + level.known, 0), 4);
  assert.ok(s.hsk.reduce((sum, level) => sum + level.total, 0) > 2000);
});
