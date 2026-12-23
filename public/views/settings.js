// The Settings page. Each control saves as soon as it changes; there is no Save button.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast } from '../ui/common.js';
import { DEPTHS } from '../shared/tree-depth.js';
import { speakButton } from '../ui/speak.js';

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

  // The API key. It is typed here, sent once to this app's own server, written to .env, and never
  // sent back: afterwards the page only knows how it ends.
  const keyBox = h('input', { id: 'apikey', type: 'password', class: 'grow', autocomplete: 'off', spellcheck: false, placeholder: 'sk-ant-…' });
  /** Saves the key, or removes it when `key` is empty, then draws the page again to show the result. */
  async function saveKey(key) {
    if (!key.trim() && !session.keyHint) { toast('Paste the key first'); return; }
    try {
      Object.assign(session, await api('PUT', '/key', { key }));
    } catch (e) {
      toast(e.message); // not shaped like a key: say so and leave things as they were
      return;
    }
    toast(key.trim() ? 'Key saved' : 'Key removed');
    settingsView(ctx);
  }
  let keyStatus = ['No API key. The app works fully without one, using the dictionary. With a key (pay as you go) Claude drafts cards, '
    + 'suggests words, translates texts and explains sentences. Create one at ',
    h('a', { href: 'https://platform.claude.com', target: '_blank', rel: 'noopener' }, 'platform.claude.com'), ' and paste it here.'];
  if (session.keyHint) keyStatus = `An API key is set up (it ends in ${session.keyHint.slice(1)}).`;
  if (session.keyHint && session.aiOff) keyStatus += ' Claude is switched off for this run, so it is not being used.';

  const options = (pairs, current) => pairs.map(([value, label]) => h('option', { value, selected: current === value }, label));
  const checkbox = (key, label) => h('label', { class: 'check' },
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
    checkbox('listening', 'Also study listening cards: hear the Chinese, then type what you heard'),
    h('label', {}, 'Target recall when a card comes due'),
    h('select', { onchange: (e) => save({ retention: Number(e.target.value) }) }, options(RETENTION, s.retention)),
    h('label', {}, 'A breakdown first opens showing (you can open more, or less, on the breakdown itself)'),
    h('select', { onchange: (e) => save({ breakdownDepth: e.target.value }) },
      options(DEPTHS.map(([depth, , longLabel]) => [depth, longLabel]), s.breakdownDepth)),
    h('div', { class: 'spacer' }),
    checkbox('toneColors', 'Colour characters and pinyin by tone'),
    checkbox('showPinyinOnFront', 'Show pinyin on the question side of Chinese → English cards'),
    checkbox('autoSpeak', 'Say the Chinese out loud when the answer is shown'),
    h('p', { class: 'muted small' }, 'The voice is the one built into this computer. ', speakButton('你好，我们开始学习吧', { label: 'Try it' })),
    h('h2', {}, 'Claude'),
    h('p', { class: 'muted small' }, keyStatus),
    session.sandbox ? h('p', { class: 'muted small' }, 'This is the sandbox: it uses the real app’s key, which can only be changed there.') : [
      h('label', { for: 'apikey' }, session.keyHint ? 'Replace the API key' : 'API key'),
      h('div', { class: 'row' },
        keyBox,
        h('button', { class: 'btn primary', onclick: () => saveKey(keyBox.value) }, 'Save key'),
        session.keyHint ? h('button', { class: 'btn', onclick: () => saveKey('') }, 'Remove key') : null),
      h('p', { class: 'muted small mt6' }, 'It is stored only on this computer (the .env file in the app’s folder) and is only ever sent to Anthropic.'),
    ],

    h('h2', {}, 'Tone colours'),
    h('p', { class: 'zh tones tone-samples' },
      TONE_SAMPLES.map(([syllable, tone]) => h('span', { class: 't' + tone }, syllable))));
}
