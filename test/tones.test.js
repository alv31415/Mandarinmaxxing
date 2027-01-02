// The Tones page (lib/tones.js): which pair a word sounds like, what is asked next, and what an answer does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quietDay, withServer, inZone } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb } from '../lib/db.js';
import { createNote } from '../lib/notes.js';
import { dayStart, dayEnd, shiftDay } from '../lib/scheduler.js';
import { wordTones, nextTone, practiceTone, answerTone, toneState, PAIRS, describePair } from '../lib/tones.js';

const MIN = 60000, DAY = 24 * 60 * MIN;
const first = () => 0; // "chance" that always picks the first word, so the tests know which one comes

test('a word belongs to the pair it sounds like, which is not always the one it is written with', () => {
  assert.deepEqual(wordTones('学校', 'xué xiào'), { written: '2+4', spoken: '2+4', note: '' });
  assert.deepEqual(wordTones('朋友', 'péng you'), { written: '2+5', spoken: '2+5', note: '' });
  const hello = wordTones('你好', 'nǐ hǎo'); // two third tones: the first is said rising
  assert.deepEqual([hello.written, hello.spoken], ['3+3', '2+3']);
  assert.match(hello.note, /third tones/);
  const dont = wordTones('不要', 'bù yào'); // 不 before a fourth tone is said bú
  assert.deepEqual([dont.written, dont.spoken], ['4+4', '2+4']);
  assert.equal(wordTones('不好', 'bù hǎo').spoken, '4+3', '不 keeps its tone before any other tone');
  // not usable: 一 (its tone changes, but not always), three characters, pinyin in one piece, a toneless first syllable, punctuation
  for (const [hanzi, pinyin] of [['一起', 'yī qǐ'], ['西瓜汁', 'xī guā zhī'], ['大家', 'dàjiā'], ['的话', 'de huà'], ['好！', 'hǎo']]) {
    assert.equal(wordTones(hanzi, pinyin), null, hanzi);
  }
  // 这儿 is written with two syllables and said as one ("zhèr"): no second tone to hear. 女儿 is two real syllables.
  for (const [hanzi, pinyin] of [['这儿', 'zhè r'], ['哪儿', 'nǎ r'], ['玩儿', 'wán r']]) assert.equal(wordTones(hanzi, pinyin), null, hanzi);
  assert.equal(wordTones('女儿', 'nǚ ér').spoken, '3+2');
  assert.equal(PAIRS.length, 19);
  assert.equal(PAIRS.includes('3+3'), false, 'two third tones are never heard as such');
  assert.equal(describePair('2+4'), 'rising, then falling');
});

test('new pairs are introduced a few a day, asked with changing words, and scheduled like cards', () => {
  const db = openDb();
  // Noon, and not the moment the test runs: the minutes added below would otherwise cross 04:00 on a run
  // just before it, a new study day would begin, and "no more new pairs today" would no longer be true.
  let now = quietDay();
  const opening = nextTone({ now, random: first });
  assert.deepEqual([opening.due, opening.fresh, opening.question.pair, opening.question.isNew, opening.question.reps], [0, 3, PAIRS[0], true, 0]);
  assert.equal(opening.question.examples.length, 2, 'a new pair comes with two words to listen to first');
  assert.equal(opening.question.word.plain.includes('ā'), false, 'the pinyin shown while listening has no tones');
  assert.equal(opening.question.word.spoken, PAIRS[0]);

  // a right answer: the pair is being learned, and the next question is the second new pair
  const said = answerTone({ pair: PAIRS[0], heard: PAIRS[0], word: opening.question.word.hanzi, reps: 0 }, { now });
  assert.deepEqual([said.right, said.contrast], [true, null]);
  assert.equal(db.prepare('SELECT state, reps FROM tone_pairs WHERE pair = ?').get(PAIRS[0]).state, 1);
  // the same answer sent twice (a double press) is refused, and counted once
  assert.throws(() => answerTone({ pair: PAIRS[0], heard: PAIRS[0], reps: 0 }, { now }), (e) => e.status === 409);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tone_answers').get().n, 1);
  assert.equal(nextTone({ now }).question.pair, PAIRS[1]);

  // a wrong answer gives a word of the pair you chose, to compare, and the pair comes back within minutes
  const wrong = answerTone({ pair: PAIRS[1], heard: '1+2', reps: 0 }, { now });
  assert.deepEqual([wrong.right, wrong.contrast.spoken], [false, '1+2']);
  assert.ok(wrong.nextDue - now <= 2 * MIN);
  answerTone({ pair: PAIRS[2], heard: PAIRS[2], reps: 0 }, { now });

  // three pairs met: no more new ones today. What is left is finishing the ones being learned, each with another word.
  const after = nextTone({ now });
  assert.deepEqual([after.fresh, after.question.isNew], [0, false]);
  const again = nextTone({ now, avoid: after.question.word.hanzi });
  assert.equal(again.question.pair, after.question.pair);
  assert.notEqual(again.question.word.hanzi, after.question.word.hanzi);
  for (let i = 0; i < 6; i++) { // answer everything right until nothing is left
    const { question } = nextTone({ now });
    if (!question) break;
    answerTone({ pair: question.pair, heard: question.pair, reps: question.reps }, { now });
    now += MIN;
  }
  const done = nextTone({ now });
  assert.deepEqual([done.question, done.due, done.fresh], [null, 0, 0]);
  assert.ok(done.nextDue > now + DAY / 2, 'the pairs are now due in days, not minutes');
  assert.equal(done.dayEnds, dayEnd(now), 'and the page is told when today ends, to look again for new pairs');

  // the next day: three more new pairs; a learned pair that is due comes before them
  const tomorrow = now + 2 * DAY;
  const next = nextTone({ now: tomorrow });
  assert.equal(next.fresh, 3);
  assert.ok(PAIRS.slice(0, 3).includes(next.question.pair) || next.due === 0);

  // the table: answers counted per pair, and what a pair is mistaken for
  const second = toneState(now).pairs.find((p) => p.pair === PAIRS[1]);
  // the second pair was asked twice above: once answered "1+2" (wrong), then once right
  assert.deepEqual([second.met, second.asked, second.right, second.mistakenFor], [true, 2, 1, '1+2']);
  assert.equal(toneState(now).pairs.find((p) => p.pair === PAIRS[5]).met, false);
});

test('your own cards are asked too; a word written 3+3 may be answered either way; extra practice leaves the schedule alone', () => {
  const db = openDb();
  const now = Date.now();
  const mine = createNote({ hanzi: '水果！', pinyin: 'shuǐ guǒ', english: 'fruit' }); // written 3+3, heard 2+3
  const asked = practiceTone({ pair: '2+3', now, random: first }).question; // your cards come first in the pool
  assert.deepEqual([asked.word.hanzi, asked.word.noteId, asked.word.written, asked.practice, asked.isNew], ['水果', mine, '3+3', true, false]);
  assert.match(asked.word.note, /third tones/);
  // "3+3" is right for this word (you know how it is written), and so is "2+3" (what is heard)
  assert.equal(answerTone({ pair: '2+3', heard: '3+3', written: '3+3', practice: true }, { now }).right, true);
  assert.equal(answerTone({ pair: '2+3', heard: '2+3', written: '3+3', practice: true }, { now }).right, true);
  // for a word really written 2+3, "3+3" is wrong, and the answer says why the two sound alike
  const mixed = answerTone({ pair: '2+3', heard: '3+3', written: '2+3', practice: true }, { now });
  assert.deepEqual([mixed.right, mixed.contrast], [false, null]);
  assert.match(mixed.contrastNote, /always sounds like/);
  // practice is recorded, but no pair has a schedule because of it
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tone_answers WHERE practice = 1').get().n, 3);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM tone_pairs').get().n, 0);
  assert.deepEqual([toneState(now).doneToday, toneState(now).pairs.find((p) => p.pair === '2+3').asked], [0, 3]);
  // the pinyin shown while listening has no tones, and keeps ü: "lü xing", which is not the sound "lu xing"
  createNote({ hanzi: '旅行', pinyin: 'lǚ xíng', english: 'to travel' });
  assert.equal(practiceTone({ pair: '3+2', now, random: first }).question.word.plain, 'lü xing');
  // a card ending in the 儿 that is only an "r" is never asked
  createNote({ hanzi: '哪儿', pinyin: 'nǎ r', english: 'where' });
  assert.notEqual(practiceTone({ pair: '3+5', now, random: first }).question.word.hanzi, '哪儿');
  // without a pair, practice picks one itself
  assert.ok(PAIRS.includes(practiceTone({ now }).question.pair));
  // bad input is refused
  for (const bad of [{ pair: '3+3', heard: '2+3' }, { pair: '2+4', heard: '5+1' }, { pair: '2+4', heard: 'x' }, { pair: 'nope', heard: '1+1' }]) {
    assert.throws(() => answerTone(bad, { now }), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => practiceTone({ pair: '3+3' }), (e) => e.status === 400);
});

test('the Tones routes: a question, an answer, the state', () => withServer(async ({ base }) => {
  const page = { 'content-type': 'application/json', 'x-mandarinmaxxing': 'page' };
  const get = async (p) => (await fetch(base + p, { headers: page })).json();
  const { question } = await get('/api/tones/next');
  assert.equal(question.pair, PAIRS[0]);
  const res = await fetch(base + '/api/tones/answer', { method: 'POST', headers: page, body: JSON.stringify({ pair: question.pair, heard: '4+1', word: question.word.hanzi, reps: question.reps }) });
  const body = await res.json();
  assert.deepEqual([res.status, body.right, body.contrast.spoken], [200, false, '4+1']);
  const twice = await fetch(base + '/api/tones/answer', { method: 'POST', headers: page, body: JSON.stringify({ pair: question.pair, heard: '4+1', reps: question.reps }) });
  assert.equal(twice.status, 409);
  assert.equal((await get('/api/tones')).pairs[0].mistakenFor, '4+1');
  assert.equal((await get('/api/tones/practice?pair=' + encodeURIComponent('2+4'))).question.practice, true);
}));

test('a pair in review is due from 04:00 on its day, as a card is', () => {
  // the day's own arithmetic, not sums of hours: on a day when the clocks change, noon is not eight hours after four
  const db = openDb(), HOUR = 60 * 60 * 1000, noon = quietDay(), four = dayStart(noon), tomorrowAtFour = shiftDay(four, 1), pair = PAIRS[0];
  const opening = nextTone({ now: noon, random: first });
  answerTone({ pair, heard: pair, word: opening.question.word.hanzi, reps: 0 }, { now: noon });
  const set = (state, due) => db.prepare('UPDATE tone_pairs SET state = ?, due = ? WHERE pair = ?').run(state, due, pair);
  const dueOf = () => toneState(noon, db).pairs.find((p) => p.pair === pair).due;
  set(2, tomorrowAtFour + 17 * HOUR); // nine tomorrow evening: it opens with tomorrow, at four in the morning
  assert.deepEqual([toneState(noon, db).due, toneState(noon, db).nextDue, dueOf()], [0, tomorrowAtFour, tomorrowAtFour]);
  set(2, noon + 9 * HOUR);  // nine tonight: due all of today, and the first pair asked
  assert.deepEqual([toneState(noon, db).due, dueOf(), nextTone({ now: noon, random: first }).question.pair], [1, four, pair]);
  assert.equal(toneState(four - 60000, db).due, 0, 'a minute before four it is still yesterday');
  assert.equal(db.prepare('SELECT due FROM tone_pairs WHERE pair = ?').get(pair).due, noon + 9 * HOUR, 'the date saved with the pair is not touched');
  set(3, noon + 9 * HOUR);  // misheard and being learnt again: that one keeps its hour
  assert.deepEqual([toneState(noon, db).due, toneState(noon, db).nextDue], [0, noon + 9 * HOUR]);
});

test('a pair answered today is not due again today, even on the day the clocks go back', () => inZone('Europe/London', () => {
  // the study day that starts on 24 October 2026 has 25 hours in London (see the same test for cards in scheduler.test.js)
  const db = openDb(), now = new Date(2026, 9, 24, 4, 10).getTime(), tomorrow = shiftDay(dayStart(now), 1), pair = PAIRS[0];
  const opening = nextTone({ now, random: first });
  answerTone({ pair, heard: pair, word: opening.question.word.hanzi, reps: 0 }, { now });
  // a pair misheard a few minutes ago and being learnt again: heard right now, it goes back to review, due in one day
  db.prepare('UPDATE tone_pairs SET state = 3, due = ?, stability = 0.5, difficulty = 8, lapses = 1, last_review = ? WHERE pair = ?').run(now, now - 10 * 60000, pair);
  assert.equal(toneState(now, db).due, 1);
  answerTone({ pair, heard: pair, word: opening.question.word.hanzi }, { now });
  const row = db.prepare('SELECT state, due FROM tone_pairs WHERE pair = ?').get(pair);
  assert.deepEqual([row.state, row.due, toneState(now + 60000, db).due], [2, tomorrow, 0]);
}));
