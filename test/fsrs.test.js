// The memory model (lib/fsrs.js): how intervals grow and shrink.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, fresh } from './helpers.js'; // first: it points the app at a throwaway data folder
import { schedule, State, intervalFor, retrievability } from '../lib/fsrs.js';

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
