// Statistics. Everything is computed on demand from notes, cards and the review log —
// nothing here is stored, so the numbers can never drift out of sync with your data.
import { openDb, getSettings } from './db.js';
import { charTable, uniqueHan, cardKey } from './dictionary.js';
import { allComponents } from './breakdown.js';
import { dayStart, shiftDay, studiedDirections } from './scheduler.js';


export function stats(now = Date.now(), db = openDb()) {
  const one = (sql, ...a) => db.prepare(sql).get(...a);
  const start = dayStart(now);
  const notes = db.prepare('SELECT id, hanzi, english FROM notes').all();

  // --- characters, radicals, components across the deck ---
  const chars = new Map(); // char -> { count (notes containing it), notes[] }
  for (const n of notes) {
    for (const c of uniqueHan(n.hanzi)) {
      if (!chars.has(c)) chars.set(c, { ch: c, count: 0, notes: [] });
      const entry = chars.get(c);
      entry.count++;
      entry.notes.push(n.hanzi);
    }
  }
  const table = charTable();
  const radicals = new Map(), components = new Map(); // part -> the deck characters that have it
  const file = (map, part, c) => {
    if (!map.has(part)) map.set(part, []);
    map.get(part).push(c);
  };
  for (const c of chars.keys()) {
    const radical = table.get(c)?.radical;
    if (radical) file(radicals, radical, c);
    for (const component of allComponents(c)) file(components, component, c);
  }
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
  // (The names come from a fixed list in lib/scheduler.js, never from user text, so they can go into the SQL.)
  const STUDIED = `direction IN (${studiedDirections(getSettings(db)).map((d) => `'${d}'`).join(', ')})`;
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

  // HSK words you have as cards. Compared by characters only (cardKey), so 你好！ counts as 你好.
  const have = new Set(notes.map((n) => cardKey(n.hanzi)));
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
           SUM(c.state != 0 AND c.due <= ?) AS due
    FROM tags t JOIN note_tags nt ON nt.tag_id = t.id JOIN cards c ON c.note_id = nt.note_id AND c.${STUDIED}
    GROUP BY t.id ORDER BY t.name COLLATE NOCASE`).all(now).map((t) => {
    const r = reviewsByTag.get(t.id);
    return { ...t, attempts: r?.attempts || 0, recall: r?.attempts ? r.recalled / r.attempts : null };
  });

  return {
    tags,
    totals: {
      notes: notes.length,
      characters: chars.size,
      radicals: radicals.size,
      reviews: one('SELECT COUNT(*) n FROM reviews').n,
      reviewsToday: one('SELECT COUNT(*) n FROM reviews WHERE ts >= ?', start).n,
      retention: mature.n ? mature.ok / mature.n : null,
      streak,
      new: cardsByState[0] || 0, learning: (cardsByState[1] || 0) + (cardsByState[3] || 0), review: cardsByState[2] || 0,
    },
    activity, forecast,
    // the page lists the top 40 of each
    radicals: [...radicals].map(describe).sort(byCount).slice(0, 40),
    components: [...components].map(describe).sort(byCount).slice(0, 40),
    characters: [...chars.values()].sort(byCount).slice(0, 40).map((c) => ({ ...c, notes: c.notes.slice(0, 6) })), // 6 example cards each
    cards, hsk,
  };
}
