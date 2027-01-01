// Statistics. Everything is computed on demand from notes, cards and the review log —
// nothing here is stored, so the numbers can never drift out of sync with your data.
import { openDb, getSettings } from './db.js';
import { charTable } from './dictionary.js';
import { deckIndex } from './breakdown.js';
import { allMixups } from './similar.js';
import { dayStart, dayEnd, shiftDay, studiedDirections, directionsSql } from './scheduler.js';


export function stats(now = Date.now(), db = openDb()) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const start = dayStart(now);

  // --- characters, radicals, components across the deck ---
  // Which cards hold which character, and which characters hold which component, is the deck index
  // that lookups use too (lib/breakdown.js): one place works it out. Radicals are only wanted here.
  const idx = deckIndex(db);
  const chars = [...idx.byChar].map(([ch, notes]) => ({ ch, count: notes.length, notes: notes.map((n) => n.hanzi) }));
  const table = charTable();
  const radicals = new Map(); // radical -> the deck characters that have it
  for (const c of idx.byChar.keys()) {
    const radical = table.get(c)?.radical;
    if (!radical) continue;
    if (!radicals.has(radical)) radicals.set(radical, []);
    radicals.get(radical).push(c);
  }
  const components = [...idx.byComponent].map(([part, set]) => [part, [...set]]);
  const describe = ([ch, list]) => ({ ch, meaning: table.get(ch)?.definition || '', count: list.length, chars: list });
  const byCount = (a, b) => b.count - a.count;

  // --- review activity ---
  // Days are study days (04:00 to 04:00) found with dayStart/shiftDay, never "24 hours ago", so the
  // chart, the forecast and the streak all agree with each other and stay right when the clocks change.
  const reviews = db.prepare('SELECT ts, rating FROM reviews').all();
  const perDay = new Map(); // start of a study day -> { reviews, correct }
  for (const r of reviews) {
    const day = dayStart(r.ts);
    const e = perDay.get(day) || { reviews: 0, correct: 0 };
    e.reviews++;
    if (r.rating > 1) e.correct++;
    perDay.set(day, e);
  }
  const activity = [];
  for (let d = -29; d <= 0; d++) {
    const day = shiftDay(start, d);
    activity.push({ day, reviews: perDay.get(day)?.reviews || 0, correct: perDay.get(day)?.correct || 0 });
  }
  // Cards are counted only in the directions you study (Settings), as Review does. Otherwise
  // switching a direction off would leave its cards "due" here for ever, with Review never offering them.
  const STUDIED = `direction IN (${directionsSql(studiedDirections(getSettings(db)))})`;
  const forecast = [];
  for (let d = 0; d < 14; d++) {
    const from = d === 0 ? 0 : shiftDay(start, d); // today's bar includes everything already overdue
    const due = one(`SELECT COUNT(*) n FROM cards WHERE state != 0 AND ${STUDIED} AND due >= ? AND due < ?`, from, shiftDay(start, d + 1)).n;
    forecast.push({ day: shiftDay(start, d), due });
  }
  // Streak: consecutive study days with at least one review, counted back from today. A day with no
  // reviews yet does not break it (you may still study today). It is not limited to the 30 days charted above.
  let streak = 0, day = perDay.has(start) ? start : shiftDay(start, -1);
  while (perDay.has(day)) { streak++; day = shiftDay(day, -1); }

  const mature = one('SELECT COUNT(*) n, SUM(rating > 1) ok FROM reviews r WHERE json_extract(prev, \'$.state\') = 2');
  const cardsByState = Object.fromEntries(db.prepare(`SELECT state, COUNT(*) n FROM cards WHERE ${STUDIED} GROUP BY state`).all().map((r) => [r.state, r.n]));

  const cards = db.prepare(`
    SELECT n.id AS note_id, n.hanzi, n.english, c.direction, c.state, c.stability, c.difficulty, c.lapses, c.due,
           COUNT(r.id) AS attempts, COALESCE(SUM(r.rating = 1), 0) AS failures, COALESCE(AVG(r.duration_ms), 0) AS avg_ms
    FROM cards c JOIN notes n ON n.id = c.note_id LEFT JOIN reviews r ON r.card_id = c.id
    GROUP BY c.id HAVING attempts > 0 ORDER BY failures * 1.0 / attempts DESC, attempts DESC LIMIT 25`).all();

  // HSK words you have as cards. Compared without punctuation (cardKey), so 你好！ counts as 你好.
  const have = idx.exact; // the characters of every card -> its id
  const byLevel = new Map();
  for (const w of db.prepare('SELECT simp, level FROM ref.hsk WHERE level IS NOT NULL').all()) {
    const e = byLevel.get(w.level) || { level: w.level, total: 0, known: 0 };
    e.total++;
    if (have.has(w.simp)) e.known++;
    byLevel.set(w.level, e);
  }
  const hsk = [...byLevel.values()].sort((a, b) => a.level - b.level);

  // --- per tag: how far along each of your groups is ---
  const reviewsByTag = new Map(db.prepare(`
    SELECT nt.tag_id AS id, COUNT(*) AS attempts, SUM(r.rating > 1) AS recalled
    FROM note_tags nt JOIN cards c ON c.note_id = nt.note_id JOIN reviews r ON r.card_id = c.id GROUP BY nt.tag_id`).all().map((r) => [r.id, r]));
  const tags = db.prepare(`
    SELECT t.id, t.name, COUNT(DISTINCT nt.note_id) AS notes,
           SUM(c.state = 0) AS new, SUM(c.state IN (1, 3)) AS learning, SUM(c.state = 2) AS review,
           SUM(CASE c.state WHEN 0 THEN 0 WHEN 2 THEN c.due < ? ELSE c.due <= ? END) AS due -- a review is due all of its day (lib/scheduler.js)
    FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN cards c ON c.note_id = nt.note_id AND c.${STUDIED}
    GROUP BY t.id ORDER BY t.name COLLATE NOCASE`).all(dayEnd(now), now).map((t) => {
    const r = reviewsByTag.get(t.id);
    return { ...t, attempts: r?.attempts || 0, recall: r?.attempts ? r.recalled / r.attempts : null };
  });

  return {
    tags,
    totals: {
      notes: one('SELECT COUNT(*) n FROM notes').n,
      characters: chars.length,
      radicals: radicals.size,
      reviews: one('SELECT COUNT(*) n FROM reviews').n,
      reviewsToday: one('SELECT COUNT(*) n FROM reviews WHERE ts >= ?', start).n,
      // Time spent on today's answers, in whole minutes. Each answer records how long its card was on
      // screen; one left open while you did something else counts as two minutes at most.
      minutesToday: Math.round(one('SELECT COALESCE(SUM(MIN(duration_ms, 120000)), 0) n FROM reviews WHERE ts >= ?', start).n / 60000),
      retention: mature.n ? mature.ok / mature.n : null,
      streak,
      new: cardsByState[0] || 0, learning: (cardsByState[1] || 0) + (cardsByState[3] || 0), review: cardsByState[2] || 0,
    },
    activity, forecast,
    // the page lists the top 40 of each
    radicals: [...radicals].map(describe).sort(byCount).slice(0, 40),
    components: components.map(describe).sort(byCount).slice(0, 40),
    characters: chars.sort(byCount).slice(0, 40).map((c) => ({ ...c, notes: c.notes.slice(0, 6) })), // 6 example cards each
    cards, hsk,
    mixups: allMixups(db), // the words you typed in place of another, most often first
  };
}
