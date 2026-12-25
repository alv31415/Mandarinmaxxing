// The Settings page. Each control saves as soon as it changes; only the API keys have a Save button.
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

  /**
   * The part about AI. Drawn again after every change in it, so it always shows the chosen provider.
   * A key is typed here, sent once to this app's own server, written to .env, and never sent back:
   * afterwards the page only knows how it ends.
   */
  const aiBox = h('div');
  function drawAi() {
    const settings = session.settings, p = session.providers.find((x) => x.id === settings.provider);
    const keyBox = h('input', { id: 'apikey', class: 'grow', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: p.placeholder });
    /** Saves (or, with '', removes) the key of this provider. */
    async function saveKey(key) {
      try {
        Object.assign(session, await api('PUT', '/key', { provider: p.id, key }));
      } catch (e) {
        return toast(e.message); // not shaped like a key: say so and leave things as they were
      }
      toast(key ? 'Key saved' : 'Key removed');
      drawAi();
    }
    const savePasted = () => (keyBox.value.trim() ? saveKey(keyBox.value) : toast('Paste a key first'));
    const saveModel = async (e) => {
      try { await save({ models: { ...session.settings.models, [p.id]: e.target.value.trim() } }); } catch { toast('That is not a model name'); drawAi(); }
    };
    fill(aiBox,
      h('p', { class: 'muted small' }, 'Everything else works without it. With an API key, an AI can also draft cards, suggest words, translate texts, '
        + 'write example sentences and explain how a sentence or character is built. You pay the provider for what you use. '
        + 'Without a key, “Copy prompt” on the Discover page works with any chatbot.'),
      h('label', { for: 'provider' }, 'Which AI to use'),
      h('select', { id: 'provider', onchange: async (e) => {
        await save({ provider: e.target.value });
        Object.assign(session, await api('GET', '/ai'));
        drawAi();
      } }, session.providers.map((x) => h('option', { value: x.id, selected: x.id === p.id },
        (x.name === x.company ? x.name : `${x.name} (${x.company})`) + (x.keyHint ? ' — key saved' : '')))),
      session.sandbox ? h('p', { class: 'muted small' },
        p.keyHint ? `A ${p.name} key is set up (it ends in ${p.keyHint.slice(1)}). ` : `No ${p.name} key is set up. `,
        'This is the sandbox: it uses the real app’s keys, which can only be changed there.') : [
        h('label', { for: 'apikey' }, p.keyHint ? `Replace the ${p.name} key (the saved one ends in ${p.keyHint.slice(1)})` : `${p.name} API key`),
        h('div', { class: 'row' },
          keyBox,
          h('button', { class: 'btn primary', onclick: savePasted }, 'Save key'),
          p.keyHint ? h('button', { class: 'btn', onclick: () => saveKey('') }, 'Remove key') : null),
        h('p', { class: 'muted small mt6' },
          p.keyHint ? null : ['Create one at ', h('a', { href: p.keyUrl, target: '_blank', rel: 'noopener' }, p.keyUrl.replace('https://', '')), '. '],
          `Kept only on this computer (in the .env file of the app folder) and sent only to ${p.company}. You can save a key for each AI and switch between them.`),
      ],
      session.aiOff ? h('p', { class: 'muted small' }, 'The AI is switched off for this run, so no key is being used.') : null,
      h('label', { for: 'model' }, 'Model'),
      h('input', { id: 'model', type: 'text', list: 'models', autocomplete: 'off', spellcheck: false, value: settings.models[p.id], onchange: saveModel }),
      h('datalist', { id: 'models' }, p.models.map((m) => h('option', { value: m }))),
      h('p', { class: 'muted small mt6' }, `For example ${p.models.join(', ')}. Any other ${p.company} model name works too.`));
  }
  drawAi();

  // ---------- your opinions of what the AI wrote (thumbs given around the app; lib/opinions.js) ----------
  const opinionsBox = h('div');
  const KIND = { suggestion: 'Suggestion', example: 'Examples', why: 'Why it is built this way', sentence: 'Sentence explanation' };
  const short = (t, max = 110) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
  async function drawOpinions() {
    const { opinions, told } = await api('GET', '/opinions');
    const remove = async (o) => { await api('DELETE', '/opinions/' + o.id); drawOpinions(); };
    fill(opinionsBox,
      h('p', { class: 'muted small' },
        'The thumbs you give under suggestions, example sentences and explanations. The 8 most recent liked and the 8 most recent disliked of each kind are told to the AI the next time it writes that kind of thing. Answers already saved do not change, unless you ask for one to be written again.'),
      opinions.length ? h('ul', { class: 'opinions' }, opinions.map((o) => h('li', {},
        h('span', { title: o.verdict > 0 ? 'It helped' : 'It did not help' }, o.verdict > 0 ? '👍' : '👎'),
        h('div', {},
          h('div', {}, h('span', { class: 'muted small' }, KIND[o.kind] + (o.kind !== 'suggestion' && o.context ? ` · ${short(o.context, 30)}` : '') + ': '), short(o.text)),
          o.reason ? h('div', { class: 'muted small' }, `“${o.reason}”`) : null),
        h('button', { class: 'btn quiet small', onclick: () => remove(o) }, 'Remove'))))
        : h('p', { class: 'muted small' }, 'None yet.'),
      // the very text that is sent, so that what an opinion does is not a guess
      told.length ? h('details', {}, h('summary', { class: 'muted small' }, 'See what the AI reads from your opinions'),
        told.map((t) => [
          h('p', { class: 'muted small' }, `Sent whenever it writes this: ${KIND[t.kind]}`),
          h('pre', { class: 'told' }, t.text)])) : null);
  }
  await drawOpinions();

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
    h('h2', {}, 'AI (optional)'),
    aiBox,
    h('h2', {}, 'What you told the AI'),
    opinionsBox,

    h('h2', {}, 'Tone colours'),
    h('p', { class: 'zh tones tone-samples' },
      TONE_SAMPLES.map(([syllable, tone]) => h('span', { class: 't' + tone }, syllable))));
}
