// The review queue and the study-day calendar (lib/scheduler.js, and the day maths lib/stats.js builds on).
// Run all tests with: npm test
import { test } from 'node:test';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DAY, MIN, withNotes, quietDay, inZone } from './helpers.js'; // first: it points the app at a throwaway data folder
import { getSettings, setSettings } from '../lib/db.js';
import { nextCard, nextDue, answer, undo, counts, readyNewNotes, dayStart, shiftDay, opensAt } from '../lib/scheduler.js';
import { stats } from '../lib/stats.js';

test('one showing of a card can be answered only once', async () => {
  await withNotes([['回归一', 'regression one']], ({ ids, db, cardOf }) => {
    const now = quietDay(), card = cardOf(ids[0], 'zh2en');
    answer(card.id, 3, { now, expectReps: card.reps });
    assert.throws(() => answer(card.id, 3, { now: now + 50, expectReps: card.reps }), (e) => e.status === 409);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM reviews WHERE card_id = ?').get(card.id).n, 1);
    answer(card.id, 3, { now: now + 11 * MIN, expectReps: cardOf(ids[0], 'zh2en').reps }); // the next showing is fine
  });
});

test('the new-card count never promises a card the queue will not give', async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  const before = getSettings().newPerDay;
  setSettings({ newPerDay: 500 });
  try {
    await withNotes([['回归二', 'regression two'], ['回归三', 'regression three']], ({ ids, db, cardOf }) => {
      const tag = Number(db.prepare("INSERT INTO tags(name) VALUES('reg-scope')").run().lastInsertRowid);
      ids.forEach((i) => db.prepare('INSERT INTO note_tags(note_id, tag_id) VALUES(?, ?)').run(i, tag));
      const now = quietDay();
      assert.equal(counts(now, db, tag).new, 2); // two phrases with three new cards each: a phrase gives one new card a day
      ids.forEach((i) => answer(cardOf(i, 'zh2en').id, 4, { now })); // "easy": both leave the learning queue
      const c = counts(now + 1000, db, tag);
      assert.equal(nextCard(now + 1000, db, tag), null);
      assert.deepEqual([c.new, c.newTotal, c.newHeld, c.limitReached], [0, 4, 4, false]); // held, not "limit reached"
      const tomorrow = counts(now + DAY, db, tag);
      assert.equal(tomorrow.new, 2);
      assert.equal(nextCard(now + DAY, db, tag).direction, 'en2zh');
      // studying one direction only: the other direction's cards are neither counted nor offered
      setSettings({ directions: 'zh2en', listening: false });
      const oneWay = counts(now + DAY, db, tag);
      assert.deepEqual([oneWay.new, oneWay.newTotal, nextCard(now + DAY, db, tag)], [0, 0, null]);
      // listening cards have their own switch, whatever the directions setting says
      setSettings({ listening: true });
      assert.equal(counts(now + DAY, db, tag).newTotal, 2);
      assert.equal(nextCard(now + DAY, db, tag).direction, 'listen');
      setSettings({ directions: 'both' });
      db.prepare('DELETE FROM tags WHERE id = ?').run(tag);
    });
  } finally { setSettings({ newPerDay: before }); }
});

test('study days follow the calendar and roll over at 04:00', async () => {
  const { dayStart, shiftDay } = await import('../lib/scheduler.js');
  const at = (y, m, d, h, min = 0) => new Date(y, m - 1, d, h, min).getTime();
  assert.equal(dayStart(at(2026, 3, 10, 3, 59)), at(2026, 3, 9, 4));    // before 04:00 still belongs to yesterday
  assert.equal(dayStart(at(2026, 3, 10, 4, 0)), at(2026, 3, 10, 4));
  // a whole year of consecutive study days, crossing any clock changes in this time zone
  let day = dayStart(at(2026, 1, 1, 12));
  for (let i = 0; i < 365; i++) {
    const next = shiftDay(day, 1);
    assert.equal(new Date(next).getHours(), 4);
    assert.equal(shiftDay(next, -1), day);
    assert.equal(dayStart(next + 12 * 3600000), next);
    day = next;
  }
  // reviews at 03:30 and 04:30 on the same morning fall on two different study days
  await withNotes([['凌晨', 'small hours']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'zh2en').id, base = quietDay();
    const morning = new Date(base); morning.setHours(3, 30, 0, 0);
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    log.run(card, morning.getTime());
    log.run(card, morning.getTime() + 3600000);
    const s = stats(morning.getTime() + 2 * 3600000);
    assert.equal(s.totals.streak, 2);
    assert.deepEqual(s.activity.slice(-2).map((d) => d.reviews), [1, 1]);
    assert.equal(s.activity.length, 30);
    assert.equal(s.forecast.length, 14);
  });
});

test('the streak counts every consecutive study day, however many', async () => {
  await withNotes([['回归四', 'regression four']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'zh2en').id, now = quietDay();
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, prev) VALUES(?, ?, 3, 'flip', '{}')");
    for (let d = 1; d <= 45; d++) log.run(card, now - d * DAY);       // 45 days in a row, none yet today
    assert.equal(stats(now).totals.streak, 45);
    log.run(card, now);
    assert.equal(stats(now).totals.streak, 46);
    assert.equal(stats(now + 2 * DAY).totals.streak, 0);              // a missed day ends it
  });
});

test('undo takes back the latest answer, one at a time, and only answers given in the last day', () => withNotes([['撤销', 'undo'], ['回去', 'go back']], ({ ids, db, cardOf }) => {
  const reviews = () => db.prepare('SELECT COUNT(*) n FROM reviews').get().n;
  const first = cardOf(ids[0], 'zh2en'), second = cardOf(ids[1], 'zh2en');
  assert.equal(undo(), null, 'nothing has been answered');

  answer(first.id, 3);
  answer(second.id, 1);
  answer(first.id, 4); // the same card a second time
  assert.equal(cardOf(ids[0], 'zh2en').reps, 2);
  assert.equal(undo(), first.id, 'the latest answer first');
  assert.equal(cardOf(ids[0], 'zh2en').reps, 1, 'back to how the card was after its first answer, not to new');
  assert.equal(undo(), second.id);
  assert.deepEqual({ ...cardOf(ids[1], 'zh2en') }, { ...second }, 'exactly as it was before being answered');
  assert.equal(undo(), first.id);
  assert.deepEqual({ ...cardOf(ids[0], 'zh2en') }, { ...first });
  assert.equal(undo(), null, 'every answer taken back');
  assert.equal(reviews(), 0);

  // an answer older than a day stays: undo is for a slip of the finger, not for rewriting history
  answer(first.id, 3, { now: Date.now() - DAY - MIN });
  assert.equal(undo(), null);
  assert.equal(reviews(), 1);
  assert.equal(cardOf(ids[0], 'zh2en').reps, 1);
  // … and it also blocks the way to anything before it, since only the latest answer is looked at
  answer(second.id, 3);
  assert.equal(undo(), second.id);
  assert.equal(undo(), null);
  assert.equal(reviews(), 1);
}));

test('the count of new cards leaves out a phrase whose other card is due now: answering that one will hold it', async () => {
  const { setSettings } = await import('../lib/db.js');
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  for (const mixUps of [true, false]) { // the count is worked out in two ways (lib/scheduler.js, showableNew): both must agree
    setSettings({ mixUps });
    await withNotes([['你好', 'hello'], ['谢谢', 'thank you']], ({ ids, db, cardOf }) => {
      const now = quietDay();
      const due = (direction, when) => db.prepare('UPDATE cards SET state = 2, stability = 5, difficulty = 5, reps = 1, last_review = ?, due = ? WHERE id = ?')
        .run(now - 5 * DAY, when, cardOf(ids[0], direction).id);
      // 你好: one card is a review due now, the other two are new. 谢谢: all three new.
      due('zh2en', now - 1000);
      assert.equal(counts(now).new, 1, 'only 谢谢 can still give a new card today');
      assert.equal(counts(now).newHeld, 0, 'nothing is held yet');
      const first = nextCard(now);
      assert.deepEqual([first.note_id, first.state], [ids[0], 2], 'what is due comes before anything new');
      answer(first.id, 3, { now });
      const after = counts(now + 1000);
      assert.deepEqual([after.new, after.newHeld], [1, 2], 'the number has not moved: it was right before the review was answered');
      assert.equal(nextCard(now + 1000).note_id, ids[1]);
      // a review due later today is due all day, so it holds the new card just the same; one due tomorrow holds nothing yet
      due('zh2en', now + 3 * 60 * MIN);
      db.prepare('DELETE FROM reviews').run();
      assert.equal(counts(now).new, 1);
      due('zh2en', now + DAY);
      assert.equal(counts(now).new, 2);
      // a due card of a kind you do not study will not be shown, so it holds nothing either
      db.prepare('UPDATE cards SET state = 0, due = 0, reps = 0, last_review = NULL WHERE id = ?').run(cardOf(ids[0], 'zh2en').id);
      due('listen', now - 1000);
      assert.equal(counts(now).new, 1);
      setSettings({ listening: false });
      assert.equal(counts(now).new, 2);
      setSettings({ listening: true });
    });
  }
});

test('new cards come phrase by phrase in the order they were made, whichever pool they are in; a pool that is full is passed over', async () => {
  const { setSettings, getSettings } = await import('../lib/db.js');
  const before = getSettings();
  setSettings({ newPerDay: 1, listNewPerDay: 2, textNewPerDay: 0, oneNewLimit: false, directions: 'both', listening: true });
  try {
    await withNotes([['排一', 'first'], ['排二', 'second'], ['排三', 'third'], ['排四', 'fourth']], ({ ids, db, cardOf }) => {
      const [own1, list1, own2, list2] = ids;
      db.prepare("UPDATE notes SET source = 'list' WHERE id IN (?, ?)").run(list1, list2);
      let now = quietDay();
      const shown = [];
      for (;;) {
        const numbers = counts(now, db), card = nextCard(now, db, null, numbers);
        if (!card) break;
        assert.ok(numbers.new > 0, 'a card is only offered when the number promised one');
        shown.push([card.note_id, card.direction, numbers.new]);
        answer(card.id, 4, { now }); // "easy": it leaves the queue for today
        now += MIN;
      }
      // your own limit is 1 and the lists' is 2: 排三 is yours and waits, 排四 is a list word and is reached past it.
      // Each phrase starts with Chinese → English, though the index holds its cards in another order.
      assert.deepEqual(shown, [[own1, 'zh2en', 3], [list1, 'zh2en', 2], [list2, 'zh2en', 1]]);
      const done = counts(now, db);
      assert.deepEqual([done.new, done.limitReached, done.newTotal, done.newHeld], [0, true, 9, 6]);
      assert.equal(cardOf(own2, 'zh2en').state, 0, 'the phrase over the limit was not touched');
    });
  } finally { setSettings(before); }
});

test('the numbers that explain why new cards wait can be left out while a card can still be shown', async () => {
  setSettings({ listening: true }); // written for a word with three cards: listening cards are on here (they start off)
  await withNotes([['说明一', 'explain one'], ['说明二', 'explain two']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    const all = counts(now, db), lazy = counts(now, db, null, { why: 'whenDone' }), bare = counts(now, db, null, { why: 'never' });
    assert.deepEqual([all.new, all.newTotal, all.newHeld, all.newHeldAlike], [2, 6, 0, 0]);
    const { newTotal, newHeld, newHeldAlike, ...rest } = all;
    assert.deepEqual(lazy, rest, 'a card can be shown: only the three explaining numbers are missing');
    assert.deepEqual(bare, rest);
    assert.deepEqual(nextCard(now, db, null, lazy), nextCard(now, db), 'the card is the same whichever way the numbers were asked for');
    // nothing left to show: the "done" screen needs the explanation, and gets it
    ids.forEach((i) => answer(cardOf(i, 'zh2en').id, 4, { now }));
    const after = counts(now + 1000, db);
    assert.deepEqual([after.new, after.newHeld], [0, 4]);
    assert.deepEqual(counts(now + 1000, db, null, { why: 'whenDone' }), after);
    assert.equal('newTotal' in counts(now + 1000, db, null, { why: 'never' }), false);
  });
});

test('the count of phrases in line for a new card: exact, by pool, and it stops at the number asked for', async () => {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { createText, deleteText } = await import('../lib/texts.js');
  const { openDb } = await import('../lib/db.js');
  const db = openDb(), now = quietDay();
  const ids = [
    ...['桌子', '椅子', '窗户'].map((hanzi) => createNote({ hanzi, english: 'own' })),
    ...['电脑', '手机', '钥匙', '雨伞'].map((hanzi) => createNote({ hanzi, english: 'list', source: 'list' })),
  ];
  const text = createText({ title: '数一数', lines: [{ hanzi: '一二三四五', english: 'x' }, { hanzi: '六七八九十', english: 'y' }] });
  const inLine = (options) => readyNewNotes(now, db, options);
  try {
    // 3 of your own, 4 of a list, 2 lines of a text: a line counts once although it is read twice (its own cards, and its "what comes next" card)
    assert.equal(inLine(), 9);
    assert.equal(inLine({ listOnly: true }), 4);
    // asked whether there are at least this many: the answer is exact below the number and stops at it
    assert.deepEqual([0, 1, 4, 9, 20].map((atMost) => inLine({ atMost })), [0, 1, 4, 9, 9]);
    assert.deepEqual([0, 3, 4, 5].map((atMost) => inLine({ listOnly: true, atMost })), [0, 3, 4, 4]);
    // a list word met as a new card today has had its turn: it is no longer in line, though two of its cards are still new
    answer(db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'zh2en'").get(ids[3]).id, 3, { now }, db);
    assert.deepEqual([inLine(), inLine({ listOnly: true }), inLine({ listOnly: true, atMost: 4 })], [8, 3, 3]);
    // a word that was only reviewed today (not met as new) still counts, or the list would send another in its place
    db.prepare('UPDATE cards SET state = 2, reps = 3, stability = 5, difficulty = 5, due = ?, last_review = ? WHERE note_id = ? AND direction = ?').run(now - 1, now - DAY, ids[4], 'zh2en');
    answer(db.prepare("SELECT id FROM cards WHERE note_id = ? AND direction = 'zh2en'").get(ids[4]).id, 3, { now }, db);
    assert.equal(inLine({ listOnly: true }), 3);
    // a word with no new card left is not in line
    db.prepare('UPDATE cards SET state = 2, due = ? WHERE note_id = ?').run(now + DAY, ids[5]);
    assert.equal(inLine({ listOnly: true }), 2);
  } finally {
    deleteText(text.id, { cards: true });
    ids.forEach((id) => deleteNote(id));
  }
});

test('Stats says how long you reviewed today: the time on each answer, a card left open counting two minutes at most', async () => {
  await withNotes([['午饭', 'lunch']], ({ ids, db, cardOf }) => {
    const card = cardOf(ids[0], 'zh2en').id, noon = quietDay();
    const log = db.prepare("INSERT INTO reviews(card_id, ts, rating, mode, duration_ms, prev) VALUES(?, ?, 3, 'flip', ?, '{}')");
    assert.equal(stats(noon).totals.minutesToday, 0);
    log.run(card, noon - DAY, 60000);            // yesterday: not counted
    for (const ms of [40000, 50000, 30000]) log.run(card, noon, ms); // two minutes of answers
    assert.equal(stats(noon + MIN).totals.minutesToday, 2);
    log.run(card, noon, 45 * MIN);               // left open over lunch: counts as two minutes
    log.run(card, noon, null);                   // an answer with no time recorded: nothing
    assert.equal(stats(noon + MIN).totals.minutesToday, 4);
    db.prepare('DELETE FROM reviews WHERE card_id = ?').run(card);
  });
});

test('the chance of recall chosen in Settings sets the interval of an answer and the ones shown on the buttons', async () => {
  const before = getSettings().retention;
  try {
    await withNotes([['记住', 'to remember'], ['忘记', 'to forget']], ({ ids, cardOf }) => {
      const now = quietDay();
      setSettings({ retention: 0.8 });
      assert.equal(nextCard(now).intervals[4], '1.3mo', '"easy" on a new card: 38 days when you aim for 80%');
      const card = cardOf(ids[0], 'zh2en');
      answer(card.id, 4, { now });
      assert.equal(cardOf(ids[0], 'zh2en').due - now, 38 * DAY);
      setSettings({ retention: 0.9 });
      assert.equal(nextCard(now + 1000).intervals[4], '16d', 'and 16 days when you aim for 90%');
      const other = cardOf(ids[1], 'zh2en');
      answer(other.id, 4, { now: now + 1000 });
      assert.equal(cardOf(ids[1], 'zh2en').due - (now + 1000), 16 * DAY);
    });
  } finally { setSettings({ retention: before }); }
});

test('due cards come in order: learning steps first, the earliest first; then reviews, the most overdue for its stability first', async () => {
  await withNotes([['一', 'one'], ['二', 'two'], ['三', 'three'], ['四', 'four']], ({ ids, db, cardOf }) => {
    const now = quietDay();
    const set = (id, state, due, stability = 1) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = ?, difficulty = 5 WHERE id = ?').run(state, due, stability, id);
    const later = (id) => set(id, 2, now + 100 * DAY, 50);
    for (const id of ids) for (const direction of ['zh2en', 'en2zh']) later(cardOf(id, direction).id); // nothing else is due or new
    const [a, b, c, d] = ids.map((id) => cardOf(id, 'zh2en').id);
    // Two reviews. `a` is ten days late but was remembered for a hundred; `b` is two days late and was
    // remembered for two, so more of it is lost by now: `b` comes first, though `a` is later in days.
    set(a, 2, now - 10 * DAY, 100);
    set(b, 2, now - 2 * DAY, 2);
    assert.equal(nextCard(now).id, b);
    // Two cards in their learning steps, one of them relearning: both come before any review, the earlier one first.
    set(c, 1, now - MIN);
    set(d, 3, now - 5 * MIN);
    assert.deepEqual([counts(now).learning, counts(now).review], [2, 2], 'a card being relearnt is counted with the learning ones');
    const order = [];
    for (let card; (card = nextCard(now)); later(card.id)) order.push(card.id);
    assert.deepEqual(order, [d, c, b, a]);
    // Two reviews due at nine tonight: neither is late yet, and the one remembered for a day still comes before
    // the one remembered for a hundred. (Counted to this minute, their lateness is below zero and the order flips.)
    set(a, 2, now + 9 * 60 * MIN, 100);
    set(b, 2, now + 9 * 60 * MIN, 1);
    assert.equal(nextCard(now).id, b);
    later(a); later(b);
    // Nothing is due. A forgotten card whose step ends in ten minutes is shown now, so that you need not sit and wait
    // for it; one further off than twenty minutes is not. The count says the same as the queue, both times.
    set(d, 3, now + 10 * MIN);
    assert.deepEqual([nextCard(now)?.id, counts(now).learning], [d, 1]);
    set(d, 3, now + 30 * MIN);
    assert.deepEqual([nextCard(now), counts(now).learning], [null, 0]);
  });
});

test('study days stay whole days when the clocks change, whatever time zone this computer is in', () => {
  // The test above walks through a year in this computer's time zone, which proves nothing where the clocks never
  // change. So here the same code runs as a program of its own in two zones where they do: Node reads TZ when it starts.
  const code = `const { dayStart, shiftDay } = await import('./lib/scheduler.js');
    const day = (y, m, d) => { const start = dayStart(new Date(y, m - 1, d, 12).getTime()), next = shiftDay(start, 1);
      return [new Date(start).getHours(), (next - start) / 3600000, new Date(next).getHours(), shiftDay(next, -1) === start]; };
    console.log(JSON.stringify(process.argv.slice(1).map((date) => day(...date.split('-').map(Number)))));`;
  const hours = (zone, ...dates) => {
    const run = spawnSync(process.execPath, ['--input-type=module', '-e', code, ...dates],
      { cwd: path.resolve(import.meta.dirname, '..'), encoding: 'utf8', env: { ...process.env, TZ: zone } });
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
  };
  // the day before the clocks go forward has 23 hours, the day before they go back 25, an ordinary day 24
  assert.deepEqual(hours('Europe/London', '2026-3-28', '2026-10-24', '2026-6-1'), [[4, 23, 4, true], [4, 25, 4, true], [4, 24, 4, true]]);
  assert.deepEqual(hours('America/New_York', '2026-3-7', '2026-10-31', '2026-6-1'), [[4, 23, 4, true], [4, 25, 4, true], [4, 24, 4, true]]);
  assert.deepEqual(hours('Asia/Shanghai', '2026-3-28'), [[4, 24, 4, true]]);
});

test('a review is due for the whole of its day, from 04:00; a card being learnt only when its step ends', async () => {
  const before = getSettings();
  setSettings({ newPerDay: 0, directions: 'both', listening: false }); // no new cards, so that only what is due is offered
  try {
    await withNotes([['小猫', 'kitten']], ({ ids, db, cardOf }) => {
      // the day's own arithmetic, not sums of hours: on a day when the clocks change, noon is not eight hours after four
      const HOUR = 60 * MIN, noon = quietDay(), four = dayStart(noon), tomorrowAtFour = shiftDay(four, 1);
      const id = cardOf(ids[0], 'zh2en').id;
      const set = (state, due) => db.prepare('UPDATE cards SET state = ?, due = ?, stability = 5, difficulty = 5, reps = 1, last_review = ? WHERE id = ?').run(state, due, noon - 5 * DAY, id);
      const at = (now) => [counts(now).review + counts(now).learning, nextCard(now)?.id ?? null];

      // a review due at nine tonight: there from four this morning, and not a minute before
      set(2, noon + 9 * HOUR);
      assert.deepEqual([at(four - MIN), at(four), at(noon)], [[0, null], [1, id], [1, id]]);
      assert.equal(cardOf(ids[0], 'zh2en').due, noon + 9 * HOUR, 'the date saved with the card is not touched');
      // the study day ends at four in the morning: due at three tonight is still today, due at four is tomorrow
      set(2, tomorrowAtFour - HOUR);
      assert.deepEqual(at(noon), [1, id]);
      set(2, tomorrowAtFour);
      assert.deepEqual(at(noon), [0, null]);
      // "Next card in …" counts to the moment it opens, not to the hour saved with it
      set(2, tomorrowAtFour + 17 * HOUR);
      assert.deepEqual([at(noon), nextDue(db)], [[0, null], tomorrowAtFour]);
      assert.equal(opensAt(2, tomorrowAtFour + 17 * HOUR), tomorrowAtFour);

      // a card being learnt, or learnt again after being forgotten, keeps its minutes
      for (const state of [1, 3]) {
        set(state, noon + 9 * HOUR);
        assert.deepEqual([at(noon), nextDue(db), at(noon + 9 * HOUR)], [[0, null], noon + 9 * HOUR, [1, id]], `state ${state}`);
      }
    });
  } finally { setSettings({ newPerDay: before.newPerDay, directions: before.directions, listening: before.listening }); }
});

test('a review answered today is not due again today, even on the day the clocks go back', () => inZone('Europe/London', () => withNotes([['钟', 'clock']], ({ ids, db, cardOf }) => {
  // In London the clocks go back on 25 October 2026, so the study day that starts on the 24th has 25 hours, and
  // "one day after 04:10" is 03:10 on the 25th: still the same study day. The card must wait for the next one.
  const id = cardOf(ids[0], 'zh2en').id;
  const weak = (now) => db.prepare('UPDATE cards SET state = 2, due = ?, stability = 0.5, difficulty = 5, reps = 3, lapses = 0, last_review = ? WHERE id = ?').run(now, now - DAY, id);
  const long = new Date(2026, 9, 24, 4, 10).getTime(), tomorrow = shiftDay(dayStart(long), 1);
  assert.equal(tomorrow - dayStart(long), 25 * 60 * MIN, 'the day has 25 hours');
  weak(long);
  assert.equal(counts(long).review, 1);
  const next = answer(id, 2, { now: long }); // "hard": the next interval is one day
  assert.deepEqual([next.state, next.due, cardOf(ids[0], 'zh2en').due], [2, tomorrow, tomorrow], 'moved on to the start of tomorrow');
  assert.deepEqual([counts(long + MIN).review, counts(tomorrow).review], [0, 1]);
  // on any other day the date is the one the memory maths gives, to the millisecond
  const plain = new Date(2026, 5, 1, 4, 10).getTime();
  weak(plain);
  assert.equal(answer(id, 2, { now: plain }).due, plain + DAY);
})));

test('with "Easy to mix up" off, a phrase that is your own card and a line of a text is still one new card today', async () => {
  const { createNote, deleteNote } = await import('../lib/notes.js');
  const { createText, deleteText } = await import('../lib/texts.js');
  const before = getSettings();
  const lines = ['床前明月光', '疑是地上霜', '举头望明月'];
  for (const mixUps of [false, true]) {
    setSettings({ mixUps, newPerDay: 20, oneNewLimit: false, directions: 'both', listening: false });
    const ids = lines.map((hanzi) => createNote({ hanzi, english: 'own' }));
    const text = createText({ title: '静夜思', lines: lines.map((hanzi) => ({ hanzi, english: 'a line' })) });
    try {
      // each phrase has new cards in two pools (your own, and the text's "what comes next"), and gives one new card a day
      const now = quietDay(), promised = counts(now).new;
      let shown = 0;
      for (let card; (card = nextCard(now)); answer(card.id, 4, { now })) if (card.state === 0) shown++;
      assert.deepEqual([promised, shown], [3, 3], `mixUps ${mixUps}: before, 6 were promised with the setting off`);
    } finally { deleteText(text.id, { cards: true }); ids.forEach((id) => deleteNote(id)); }
  }
  setSettings({ mixUps: before.mixUps, newPerDay: before.newPerDay, oneNewLimit: before.oneNewLimit, directions: before.directions, listening: before.listening });
});
