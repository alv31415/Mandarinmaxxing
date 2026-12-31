// The Stats page. All numbers come from one request, GET /api/stats (lib/stats.js); this file only draws them.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { dayLabel, directionLabel, plural, hskLevel } from '../ui/common.js';
import { openPanel } from '../ui/panel.js';

const percent = (fraction) => Math.round(fraction * 100) + '%';
const headerRow = (...titles) => h('tr', {}, titles.map((title) => h('th', {}, title)));

const tile = (number, label) => h('div', { class: 'tile' }, h('b', {}, number), h('span', {}, label));

/** A row of vertical bars, one per day, with the first and last date underneath. */
function dayBars(rows, value, tooltip) {
  const max = Math.max(1, ...rows.map(value));
  // A style: attribute sets a bar's size from the data, which a fixed rule in style.css cannot do.
  // (The progress bar of a word list in ui/wordlists.js does the same.)
  const bar = (r) => h('div', { 'data-tip': tooltip(r) }, h('i', { style: `height:${(value(r) / max) * 100}%` }));
  return h('div', {},
    h('div', { class: 'bars' }, rows.map(bar)),
    h('div', { class: 'axis' }, h('span', {}, dayLabel(rows[0].day)), h('span', {}, dayLabel(rows[rows.length - 1].day))));
}

/** Horizontal bars for "how many of your characters contain this part". Clicking one opens the side panel. */
function partBars(rows, type) {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return rows.map((r) => h('div', {
    class: 'hbar', 'data-tip': r.chars.join(' '), onclick: () => openPanel({ text: r.ch, type }),
  },
    h('span', { class: 'zh' }, r.ch),
    h('span', { class: 'muted' }, (r.meaning || '').split(/[;,]/)[0]),
    h('span', { class: 'track' }, h('i', { style: `width:${(r.count / max) * 100}%` })),
    h('span', { class: 'n' }, r.count)));
}

const PART_TABS = [
  // `type` is what the side panel calls an item of this tab when you click it
  { key: 'radicals', type: 'radical', label: 'Radicals', about: 'How many of your characters are filed under each radical.' },
  { key: 'components', type: 'component', label: 'All components', about: 'How many of your characters contain each building block, at any depth.' },
  { key: 'characters', type: 'char', label: 'Characters', about: 'How many of your cards each character appears in.' },
];

export async function statsView(ctx) {
  ctx.page.className = 'wide';
  const s = await api('GET', '/stats');
  const t = s.totals;
  // A card added, edited or deleted in the side panel changes the numbers: draw the page again.
  // (The router keeps the scroll position; the chosen tab is kept through ctx.keep below.)
  ctx.onDeckChanged(ctx.reload);

  // ---------- "what your characters are made of": three tabs sharing one area ----------
  let tab = PART_TABS.some((p) => p.key === ctx.kept?.tab) ? ctx.kept.tab : 'radicals';
  ctx.keep(() => ({ tab }));
  const tabs = h('div', { class: 'tabs' });
  const partBox = h('div');
  function drawParts() {
    const selectTab = (key) => { tab = key; drawParts(); };
    fill(tabs, PART_TABS.map((p) => h('button', { class: tab === p.key ? 'on' : '', onclick: () => selectTab(p.key) }, p.label)));
    // characters arrive in a different shape from radicals/components; give them the same one
    const rows = tab === 'characters'
      ? s.characters.map((c) => ({ ch: c.ch, meaning: '', count: c.count, chars: c.notes }))
      : s[tab];
    const { about, type } = PART_TABS.find((p) => p.key === tab);
    fill(partBox, h('p', { class: 'muted small' }, about), partBars(rows, type));
  }
  drawParts();

  // ---------- tables ----------
  const tagRow = (g) => h('tr', {},
    h('td', {}, g.name), h('td', {}, g.notes), h('td', {}, g.new), h('td', {}, g.learning), h('td', {}, g.review), h('td', {}, g.due),
    h('td', { 'data-tip': g.attempts ? `${plural(g.attempts, 'answer')} so far` : 'No reviews yet' }, g.recall == null ? '—' : percent(g.recall)));
  const byTag = !s.tags.length ? null : [
    h('h2', {}, 'By tag'),
    h('p', { class: 'muted small' },
      'A card with several tags is counted under each of them. The columns after “Phrases” count cards: a phrase has one for each way of asking that you study (Settings), and a line of a text has one more, “what comes next”.'),
    h('table', {}, headerRow('Tag', 'Phrases', 'New', 'Learning', 'Long-term', 'Due now', 'Recalled'), s.tags.map(tagRow)),
  ];

  const difficultyRow = (c) => h('tr', {},
    h('td', { class: 'zh' }, h('a', { href: '#/note/' + c.note_id }, c.hanzi)),
    h('td', {}, directionLabel(c.direction)),
    h('td', {}, c.attempts),
    h('td', {}, c.failures),
    h('td', {}, (c.avg_ms / 1000).toFixed(1) + ' s'),
    h('td', {}, c.stability ? c.stability.toFixed(1) + ' d' : '—'));
  const byDifficulty = s.cards.length
    ? h('table', {}, headerRow('Card', 'Direction', 'Attempts', 'Forgot', 'Avg. time', 'Stability'), s.cards.map(difficultyRow))
    : h('p', { class: 'muted' }, 'Appears after your first reviews.');

  const mixupRow = (m) => h('tr', {},
    h('td', { class: 'zh' }, h('a', { href: '#/note/' + m.noteId }, m.hanzi)), h('td', {}, m.english),
    h('td', { class: 'zh' }, m.otherId ? h('a', { href: '#/note/' + m.otherId }, m.otherHanzi) : m.otherHanzi), h('td', {}, m.otherEnglish),
    h('td', {}, m.count));
  const mixups = !s.mixups.length ? null : [
    h('h2', {}, 'Words you mix up'),
    h('p', { class: 'muted small' }, 'Typed answers in Review that were wrong, but were another word. The two are shown side by side from then on.'),
    h('table', {}, headerRow('Card', '', 'You answered', '', 'Times'), s.mixups.map(mixupRow)),
  ];

  const hskRow = (r) => h('tr', {}, h('td', {}, hskLevel(r.level)), h('td', {}, r.known), h('td', {}, r.total));

  const activityTip = (r) => {
    const recalled = r.reviews ? `, ${percent(r.correct / r.reviews)} recalled` : '';
    return `${dayLabel(r.day)}: ${plural(r.reviews, 'review')}${recalled}`;
  };

  fill(ctx.page,
    h('h1', {}, 'Stats'),
    h('div', { class: 'tiles' },
      tile(t.notes, 'phrases'),
      tile(t.characters, 'unique characters'),
      tile(t.radicals, 'radicals met'),
      tile(t.reviewsToday, t.reviewsToday === 1 ? 'review today' : 'reviews today'),
      // whole minutes, so a few quick answers would read as 0: "<1" says there was something
      tile(t.minutesToday || (t.reviewsToday ? '<1' : 0), t.minutesToday === 1 || (!t.minutesToday && t.reviewsToday) ? 'minute reviewing today' : 'minutes reviewing today'),
      tile(t.reviews, t.reviews === 1 ? 'review in total' : 'reviews in total'),
      tile(t.retention == null ? '—' : percent(t.retention), 'recall on mature cards'),
      tile(t.streak, 'day streak')),
    h('p', { class: 'muted small mt12' },
      `Cards: ${t.new} new · ${t.learning} learning · ${t.review} in long-term review.`),

    h('h2', {}, 'Reviews per day, last 30 days'),
    dayBars(s.activity, (r) => r.reviews, activityTip),
    h('h2', {}, 'Cards coming due, next 14 days'),
    dayBars(s.forecast, (r) => r.due, (r) => `${dayLabel(r.day)}: ${r.due} due`),

    h('h2', {}, 'What your characters are made of'), tabs, partBox,
    byTag,
    h('h2', {}, 'Cards by difficulty'), byDifficulty,
    mixups,
    h('h2', {}, 'HSK words in your deck'),
    h('table', {}, headerRow('Level', 'In your deck', 'Words at this level'), s.hsk.map(hskRow)));
}
