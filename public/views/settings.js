// The Settings page. Each control saves as soon as it changes; there is no Save button.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast } from '../ui/common.js';
import { DEPTHS } from '../shared/tree-depth.js';

const DIRECTIONS = [['both', 'Both directions'], ['zh2en', 'Chinese → English only'], ['en2zh', 'English → Chinese only']];
const RETENTION = [[0.85, '85% — fewer reviews'], [0.9, '90% — balanced'], [0.95, '95% — more reviews']];
const TONE_SAMPLES = [['mā', 1], ['má', 2], ['mǎ', 3], ['mà', 4], ['ma', 5]];

export async function settingsView(ctx) {
  const s = session.settings; // fresh: route() reloads it on every navigation

  /** Saves one or more settings. The server validates them and replies with all settings as stored. */
  async function save(patch) {
    session.settings = await api('PUT', '/settings', patch);
    toast('Saved');
  }

  const options = (pairs, current) => pairs.map(([value, label]) => h('option', { value, selected: current === value }, label));
  const checkbox = (key, label) => h('label', { style: 'display:flex; gap:8px; align-items:center; color:var(--ink); font-size:15px' },
    h('input', { type: 'checkbox', checked: s[key], onchange: (e) => save({ [key]: e.target.checked }) }),
    label);
  // keep what was typed inside 0-500 whole cards, the range the server accepts
  const saveNewPerDay = (e) => save({ newPerDay: Math.min(500, Math.max(0, Math.round(Number(e.target.value)) || 0)) });

  fill(ctx.page,
    h('h1', {}, 'Settings'),
    h('label', {}, 'New cards per day'),
    h('input', { type: 'number', min: 0, max: 500, value: s.newPerDay, onchange: saveNewPerDay }),
    h('label', {}, 'Directions to study'),
    h('select', { onchange: (e) => save({ directions: e.target.value }) }, options(DIRECTIONS, s.directions)),
    h('label', {}, 'Target recall when a card comes due'),
    h('select', { onchange: (e) => save({ retention: Number(e.target.value) }) }, options(RETENTION, s.retention)),
    h('label', {}, 'A breakdown first opens showing (you can open more, or less, on the breakdown itself)'),
    h('select', { onchange: (e) => save({ breakdownDepth: e.target.value }) },
      options(DEPTHS.map(([depth, , longLabel]) => [depth, longLabel]), s.breakdownDepth)),
    h('div', { style: 'height:16px' }),
    checkbox('toneColors', 'Colour characters and pinyin by tone'),
    checkbox('showPinyinOnFront', 'Show pinyin on the question side of Chinese → English cards'),
    h('h2', {}, 'Tone colours'),
    h('p', { class: 'zh tones', style: 'font-size:20px' },
      TONE_SAMPLES.map(([syllable, tone]) => h('span', { class: 't' + tone, style: 'margin-right:16px' }, syllable))));
}
