// The memory model (lib/fsrs.js): how intervals grow and shrink.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, fresh } from './helpers.js'; // first: it points the app at a throwaway data folder
import { schedule, preview, knownCard, State, intervalFor, retrievability } from '../lib/fsrs.js';

test('fsrs: new card steps and graduation', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(schedule(fresh, 1, t0).due - t0, 1 * MIN);
  const good = schedule(fresh, 3, t0);
  assert.equal(good.state, State.Learning);
  assert.equal(good.due - t0, 10 * MIN);
  const grad = schedule(good, 3, t0 + 10 * MIN);
  assert.equal(grad.state, State.Review);
  assert.ok(grad.due - (t0 + 10 * MIN) >= DAY);
  const easy = schedule(fresh, 4, t0);
  assert.equal(easy.state, State.Review);
  assert.ok(easy.due - t0 > 5 * DAY);
});

test('fsrs: reviews grow intervals, lapses shrink them, buttons are ordered', () => {
  let c = schedule(fresh, 4, 0), now = c.due;
  const first = c.due;
  const [h, g, e] = [2, 3, 4].map((r) => schedule(c, r, now).due - now);
  assert.ok(h < g && g < e, `hard ${h} < good ${g} < easy ${e}`);
  const c2 = schedule(c, 3, now);
  assert.ok(c2.due - now > first, 'interval grows after a successful review');
  assert.ok(c2.stability > c.stability);
  const lapse = schedule(c2, 1, c2.due);
  assert.equal(lapse.state, State.Relearning);
  assert.equal(lapse.lapses, 1);
  assert.ok(lapse.stability < c2.stability);
  assert.ok(lapse.difficulty > c2.difficulty);
});

test('fsrs: interval is the time at which recall drops to the target', () => {
  assert.equal(intervalFor(10, 0.9), 10);
  assert.ok(Math.abs(retrievability(10, 10) - 0.9) < 1e-9);
  assert.ok(intervalFor(10, 0.95) < 10 && intervalFor(10, 0.85) > 10);
});

// ---------- the numbers themselves ----------
// The tests above say which way things move. These say by how much. Every expected number below was worked
// out apart from lib/fsrs.js, from the formulas FSRS-5 publishes and its default weights, so that a changed
// weight or a slip in a formula cannot agree with itself. (Reference: the link at the top of lib/fsrs.js.)
const T0 = 1_700_000_000_000;
/** Equal to six figures: the expected numbers are written with six decimals. */
const near = (got, want, what) => assert.ok(Math.abs(got - want) <= 5e-6 * Math.max(1, Math.abs(want)), `${what}: got ${got}, expected ${want}`);
const all = (got, want, what) => want.forEach((w, i) => near(got[i], w, `${what} [${i}]`));
/** A card in review: remembered for `stability` days, last seen `ago` days before T0. */
const inReview = (stability, difficulty, ago) => ({ state: State.Review, due: T0, stability, difficulty, reps: 3, lapses: 0, last_review: T0 - ago * DAY });
const learning = (state, stability, difficulty, ago) => ({ ...inReview(stability, difficulty, ago), state });
const GRADES = [1, 2, 3, 4]; // again, hard, good, easy

test('fsrs: the first answer sets the memory from the weights, one value for each button', () => {
  all(GRADES.map((g) => schedule(fresh, g, T0).stability), [0.40255, 1.18385, 3.173, 15.69105], 'stability');
  all(GRADES.map((g) => schedule(fresh, g, T0).difficulty), [7.1949, 6.488305, 5.282434, 3.224502], 'difficulty');
});

test('fsrs: a review changes stability and difficulty by exactly what the formulas say', () => {
  // remembered for 10 days, difficulty 5, seen again after 10 days: the chance of recall is then 0.9
  const card = inReview(10, 5, 10);
  all(GRADES.map((g) => schedule(card, g, T0).stability), [2.107696, 15.313912, 32.954264, 78.628658], 'stability');
  all(GRADES.map((g) => schedule(card, g, T0).difficulty), [6.607035, 5.799434, 4.991833, 4.184232], 'difficulty');
  // a hard card seen early, and an easy one seen very late: other corners of the same formulas
  all(GRADES.map((g) => schedule(inReview(3, 8, 1), g, T0).stability), [0.851432, 3.329028, 4.421288, 7.249367], 'a hard card, early');
  all([1, 3].map((g) => schedule(inReview(100, 2, 200), g, T0).stability), [7.808446, 576.104399], 'an easy card, late');
  // difficulty stays between 1 and 10
  near(schedule(inReview(10, 9.5, 10), 1, T0).difficulty, 9.632653, 'near the top');
  assert.equal(schedule(inReview(10, 1.2, 10), 4, T0).difficulty, 1);
  all([5, 10, 30].map((days) => retrievability(days, 10)), [0.946059, 0.9, 0.766131], 'the chance of recall');
});

test('fsrs: a card still being learnt uses the short formula on the same day, and the long one a day later', () => {
  for (const state of [State.Learning, State.Relearning]) {
    all(GRADES.map((g) => schedule(learning(state, 2, 5, 10 / 1440), g, T0).stability), [1.002057, 1.679683, 2.815542, 4.71951], 'ten minutes later');
    all(GRADES.map((g) => schedule(learning(state, 2, 5, 10 / 1440), g, T0).difficulty), [6.607035, 5.799434, 4.991833, 4.184232], 'difficulty');
    all([1, 3].map((g) => schedule(learning(state, 1.5, 6, 2), g, T0).stability), [0.662415, 6.14149], 'two days later');
    near(schedule(learning(state, 2, 5, 23 / 24), 3, T0).stability, 2.815542, 'still the same day after 23 hours');
  }
  // stability never falls below 0.01 of a day
  assert.equal(schedule(learning(State.Learning, 0.011, 5, 10 / 1440), 1, T0).stability, 0.01);
});

test('fsrs: every button leads to the right step or the right number of days', () => {
  const after = (card, g) => { const c = schedule(card, g, T0); return [c.state, c.due - T0]; };
  const { New, Learning, Review, Relearning } = State;
  assert.deepEqual(GRADES.map((g) => after(fresh, g)), [[Learning, MIN], [Learning, 5 * MIN], [Learning, 10 * MIN], [Review, 16 * DAY]], 'a new card');
  assert.deepEqual(GRADES.map((g) => after(learning(Learning, 2, 5, 10 / 1440), g)), [[Learning, MIN], [Learning, 5 * MIN], [Review, 3 * DAY], [Review, 5 * DAY]], 'a card in its first steps');
  assert.deepEqual(GRADES.map((g) => after(learning(Relearning, 2, 5, 10 / 1440), g)), [[Relearning, 5 * MIN], [Relearning, 10 * MIN], [Review, 3 * DAY], [Review, 5 * DAY]], 'a forgotten card');
  assert.deepEqual(GRADES.map((g) => after(inReview(10, 5, 10), g)), [[Relearning, 5 * MIN], [Review, 15 * DAY], [Review, 33 * DAY], [Review, 79 * DAY]], 'a card in review');
  assert.equal(New, 0);
  // a card you say you know already: in review at once, due in the days given, with the difficulty of a first "good"
  const known = knownCard(30, T0);
  assert.deepEqual([known.state, known.due - T0, known.stability, known.reps, known.lapses, known.last_review], [Review, 30 * DAY, 30, 0, 0, T0]);
  near(known.difficulty, 5.282434, 'the difficulty of a known card');
  // what the buttons show is what pressing them does
  assert.deepEqual(preview(inReview(10, 5, 10), T0), { 1: 5 * MIN, 2: 15 * DAY, 3: 33 * DAY, 4: 79 * DAY });
  // three buttons that would all come to the same day are spread out, so that each still means something
  assert.deepEqual(preview(inReview(0.1, 9, 0.1), T0), { 1: 5 * MIN, 2: DAY, 3: 2 * DAY, 4: 3 * DAY });
  // each answer is counted and dated, and only "again" on a card in review counts as forgetting it
  const lapse = schedule(inReview(10, 5, 10), 1, T0);
  assert.deepEqual([lapse.reps, lapse.lapses, lapse.last_review], [4, 1, T0]);
  assert.deepEqual(GRADES.map((g) => schedule(learning(Relearning, 2, 5, 0), g, T0).lapses), [0, 0, 0, 0]);
});

test('fsrs: one card followed through learning, review, forgetting and relearning', () => {
  let now = T0, card = schedule(fresh, 3, now);                                  // new, "good": ten minutes
  card = schedule(card, 3, now += 10 * MIN);                                     // "good" again: it graduates
  all([card.stability, card.difficulty], [4.466858, 5.272968], 'graduated');
  assert.deepEqual([card.state, card.due - now], [State.Review, 4 * DAY]);
  now = card.due;
  assert.deepEqual(preview(card, now), { 1: 5 * MIN, 2: 7 * DAY, 3: 14 * DAY, 4: 34 * DAY });
  card = schedule(card, 3, now);                                                 // on time, "good"
  all([card.stability, card.difficulty], [14.217284, 5.263545], 'first review');
  assert.equal(card.due - now, 14 * DAY);
  card = schedule(card, 1, now = card.due);                                      // on time, "again": forgotten
  all([card.stability, card.difficulty], [2.50417, 6.784232], 'forgotten');
  assert.deepEqual([card.state, card.lapses, card.due - now], [State.Relearning, 1, 5 * MIN]);
  card = schedule(card, 3, now += 5 * MIN);                                      // relearnt
  all([card.stability, card.difficulty], [3.525299, 6.767857], 'relearnt');
  assert.deepEqual([card.state, card.due - now, card.reps], [State.Review, 4 * DAY, 5]);
});

test('fsrs: the chance of recall you aim for sets how long the intervals are', () => {
  assert.deepEqual([0.8, 0.85, 0.9, 0.95].map((r) => intervalFor(10, r)), [24, 16, 10, 5]);
  assert.deepEqual([0.8, 0.9, 0.95].map((r) => intervalFor(100, r)), [240, 100, 46]);
  assert.deepEqual([intervalFor(0.01, 0.9), intervalFor(1e9, 0.9)], [1, 36500], 'never under a day, never over a hundred years');
  // and it reaches every place an interval is worked out: a first "easy", a graduation, each button of a review
  assert.equal(schedule(fresh, 4, T0, 0.8).due - T0, 38 * DAY);
  assert.equal(schedule(learning(State.Learning, 2, 5, 10 / 1440), 3, T0, 0.8).due - T0, 7 * DAY);
  assert.deepEqual(preview(inReview(10, 5, 10), T0, 0.8), { 1: 5 * MIN, 2: 37 * DAY, 3: 79 * DAY, 4: 189 * DAY });
  assert.deepEqual([2, 3, 4].map((g) => schedule(inReview(10, 5, 10), g, T0, 0.8).due - T0), [37 * DAY, 79 * DAY, 189 * DAY]);
});
