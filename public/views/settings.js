// The Settings page. Each control saves as soon as it changes; only the API keys have a Save button.
// The settings are in groups. A menu at the side names the groups, and the one you click is shown
// beside it. Each group has an address of its own (#/settings/ai), so the back button and a reload
// keep your place, and another page can link straight to a group.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, problem, plural, checkBox, outsideLink } from '../ui/common.js';
import { DEPTHS } from '../shared/tree-depth.js';
import { speakButton } from '../ui/speak.js';
import { lookBox } from '../ui/look.js';
import { backupBox } from '../ui/backup.js';
import { AI_OFF } from '../shared/messages.js';
import { TONE_SOUNDS } from '../shared/pinyin.js';

const DIRECTIONS = [['both', 'Both directions'], ['zh2en', 'Chinese → English only'], ['en2zh', 'English → Chinese only']];
const RETENTION = [[0.85, '85% — fewer reviews'], [0.9, '90% — balanced'], [0.95, '95% — more reviews']];
// The five tones, for the examples in Look: [a syllable in that tone, its number, its name]. How each sounds is in TONE_SOUNDS.
const TONE_SAMPLES = [['mā', 1, '1st tone'], ['má', 2, '2nd tone'], ['mǎ', 3, '3rd tone'], ['mà', 4, '4th tone'], ['ma', 5, 'Neutral tone']];
// The samples are syllables said alone, and alone the third tone sounds different from how it sounds inside
// a word: it dips and then rises. TONE_SOUNDS only says "low", which is what you hear inside a word, so the
// table adds the rest.
const SAID_ALONE = { 3: ' (said alone, it dips and then rises)' };
// The groups, in the order of the menu: [the name in the address, the name you read].
const GROUPS = [['study', 'Studying'], ['cards', 'Cards'], ['look', 'Look'], ['ai', 'AI'], ['backup', 'Backup']];

export async function settingsView(ctx) {
  const s = session.settings; // fresh: route() reloads it on every navigation
  // which group to show: the one in the address, or the first when there is none (or one that does not exist)
  const group = GROUPS.some(([id]) => id === ctx.arg) ? ctx.arg : GROUPS[0][0];

  /** Saves one or more settings. The server validates them and replies with all settings as stored. */
  async function save(patch) {
    session.settings = await api('PUT', '/settings', patch);
    toast('Saved');
  }

  /**
   * save() for a control that shows one setting: if it could not be saved, the control goes back to what is
   * stored, so that the page never shows a choice that does not hold. Resolves with whether it was saved.
   */
  async function saveFrom(control, key, value) {
    try { await save({ [key]: value }); return true; } catch (e) {
      problem(e.message);
      if (control.type === 'checkbox') control.checked = session.settings[key]; else control.value = session.settings[key];
      return false;
    }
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
        return problem(e.message); // not shaped like a key: say so and leave things as they were
      }
      toast(key ? 'Key saved' : 'Key removed');
      drawAi();
    }
    const savePasted = () => (keyBox.value.trim() ? saveKey(keyBox.value) : toast('Paste a key first'));
    const saveModel = async (e) => {
      try { await save({ models: { ...session.settings.models, [p.id]: e.target.value.trim() } }); } catch (err) {
        // 400 is the server refusing the name; anything else (the server stopped) is said as it is
        problem(err.status === 400 ? 'That is not a model name' : err.message);
        drawAi();
      }
    };
    fill(aiBox,
      h('p', { class: 'muted small' }, 'Add an API key to have an AI draft cards, translate texts, write example sentences, explain how a sentence or character is built and suggest new words. To get suggestions without a key, use “Copy prompt” on the Discover page with any chatbot.'),
      h('label', { for: 'provider' }, 'Which AI to use'),
      h('select', { id: 'provider', onchange: async (e) => {
        if (!await saveFrom(e.target, 'provider', e.target.value)) return;
        Object.assign(session, await api('GET', '/ai'));
        drawAi();
      } }, session.providers.map((x) => h('option', { value: x.id, selected: x.id === p.id },
        (x.name === x.company ? x.name : `${x.name} (${x.company})`) + (x.keyHint ? ' — key saved' : '')))),
      session.sandbox ? h('p', { class: 'muted small' },
        p.keyHint ? `A ${p.name} key is saved (it ends in ${p.keyHint.slice(1)}). ` : `No ${p.name} key is saved. `,
        'The sandbox uses the real app’s keys. You can only change them there.') : [
        h('label', { for: 'apikey' }, p.keyHint ? `Replace the ${p.name} key (the saved one ends in ${p.keyHint.slice(1)})` : `${p.name} API key`),
        h('div', { class: 'row' },
          keyBox,
          h('button', { class: 'btn primary', onclick: savePasted }, 'Save key'),
          p.keyHint ? h('button', { class: 'btn', onclick: () => saveKey('') }, 'Remove key') : null),
        h('p', { class: 'muted small mt6' },
          p.keyHint ? null : ['Create one at ', outsideLink(p.keyUrl, p.keyUrl.replace('https://', '')), '. '],
          'Your key is saved on this computer, in the app’s .env file, and is only sent to the AI provider you choose.'),
      ],
      session.aiOff ? h('p', { class: 'muted small' }, AI_OFF) : null,
      h('label', { for: 'model' }, 'Model'),
      h('input', { id: 'model', type: 'text', list: 'models', autocomplete: 'off', spellcheck: false, value: settings.models[p.id], onchange: saveModel }),
      h('datalist', { id: 'models' }, p.models.map((m) => h('option', { value: m }))),
      h('p', { class: 'muted small mt6' }, `For example ${p.models.join(', ')}, or any other model from ${p.company}.`));
  }
  drawAi();

  // ---------- your opinions of what the AI wrote (thumbs given around the app; lib/opinions.js) ----------
  const opinionsBox = h('div');
  const KIND = { suggestion: 'Suggestion', example: 'Example sentences', why: 'Why it’s built this way', sentence: 'Sentence explanation' };
  const short = (t, max = 110) => (t.length > max ? t.slice(0, max - 1) + '…' : t);
  async function drawOpinions() {
    const { opinions, told } = await api('GET', '/opinions');
    const remove = async (o) => { await api('DELETE', '/opinions/' + o.id); drawOpinions(); };
    fill(opinionsBox,
      h('p', { class: 'muted small' },
        'The AI looks at your latest 👍 and 👎 (up to 8 of each) to write things you’ll find more useful.'),
      opinions.length ? h('ul', { class: 'opinions' }, opinions.map((o) => h('li', {},
        h('span', { title: o.verdict > 0 ? 'It helped' : 'It did not help' }, o.verdict > 0 ? '👍' : '👎'),
        h('div', {},
          h('div', {}, h('span', { class: 'muted small' }, KIND[o.kind] + (o.kind !== 'suggestion' && o.context ? ` · ${short(o.context, 30)}` : '') + ': '), short(o.text)),
          o.reason ? h('div', { class: 'muted small' }, `“${o.reason}”`) : null),
        h('button', { class: 'btn quiet small', onclick: () => remove(o) }, 'Remove'))))
        : h('p', { class: 'muted small' }, 'None yet.'),
      // the very text that is sent, so that what an opinion does is not a guess
      told.length ? h('details', {}, h('summary', { class: 'muted small' }, 'See exactly what the AI is sent'),
        told.map((t) => [
          h('p', { class: 'muted small' }, `Sent whenever it writes this: ${KIND[t.kind]}`),
          h('pre', { class: 'told' }, t.text)])) : null);
  }
  if (group === 'ai') await drawOpinions(); // asked for only when it is going to be shown

  const options = (pairs, current) => pairs.map(([value, label]) => h('option', { value, selected: current === value }, label));
  const checkbox = (key, label) => checkBox(s[key], (e) => saveFrom(e.target, key, e.target.checked), label);
  /**
   * A box for one of the three daily limits. What is typed is brought inside 0-500 whole cards, the
   * range the server accepts, and the box then shows the number that was saved (9999 becomes 500).
   * An emptied box saves nothing and gets its number back: empty must not mean 0, which would
   * switch new cards off.
   */
  const limitBox = (key) => h('input', { id: key, type: 'number', min: 0, max: 500, value: s[key], onchange: async (e) => {
    const box = e.target, typed = box.value.trim() === '' ? NaN : Number(box.value);
    if (!Number.isFinite(typed)) { box.value = session.settings[key]; return; }
    const n = Math.min(500, Math.max(0, Math.round(typed)));
    box.value = n;
    if (await saveFrom(box, key, n)) drawLoad();
  } });
  // What the limits add up to. The factor is a rule of thumb, not a measurement: with the
  // standard 90% recall, each new card a day ends up costing roughly nine reviews a day after a year.
  const load = h('p', { class: 'muted small' });
  function drawLoad() {
    const t = session.settings, perDay = t.newPerDay + (t.oneNewLimit ? 0 : t.listNewPerDay + t.textNewPerDay);
    fill(load, `That’s up to ${plural(perDay, 'new card')} a day. After a year, expect around ${perDay * 9} reviews a day.`);
  }
  drawLoad();

  // What each group holds. They are functions, so only the group that is shown gets built.
  const PANES = {
    study: () => [
      h('label', { for: 'newPerDay' }, 'New cards per day (your own cards)'),
      limitBox('newPerDay'),
      h('label', { for: 'listNewPerDay' }, 'New cards per day (word lists)'),
      limitBox('listNewPerDay'),
      h('label', { for: 'textNewPerDay' }, 'New cards per day (texts)'),
      limitBox('textNewPerDay'),
      checkBox(s.oneNewLimit, (e) => saveFrom(e.target, 'oneNewLimit', e.target.checked).then(drawLoad),
        'Use the first limit for everything'),
      h('p', { class: 'muted small' }, '10 new cards is about 5 new words, since you learn each one in both directions.'),
      load,
      h('label', { for: 'directions' }, 'Directions to study'),
      h('select', { id: 'directions', onchange: (e) => saveFrom(e.target, 'directions', e.target.value) }, options(DIRECTIONS, s.directions)),
      checkbox('listening', 'Listening cards (hear the Chinese and type it)'),
      h('p', { class: 'muted small mt6' }, 'You’ll get a listening card for every word and line in your deck, a few each day. If you turn this off, your progress is kept in case you come back to them.'),
      h('label', { for: 'retention' }, 'How likely you should be to remember a card when it comes back'),
      h('select', { id: 'retention', onchange: (e) => saveFrom(e.target, 'retention', Number(e.target.value)) }, options(RETENTION, s.retention)),
      h('div', { class: 'spacer' }),
      checkbox('mixUps', 'Point out words that are easy to mix up'),
      h('p', { class: 'muted small mt6' }, 'Also introduces similar words, like 买 and 卖, on different days.'),
    ],
    cards: () => [
      h('label', { for: 'breakdownDepth' }, 'When you open a breakdown, show'),
      h('select', { id: 'breakdownDepth', onchange: (e) => saveFrom(e.target, 'breakdownDepth', e.target.value) },
        options(DEPTHS.map(([depth, , longLabel]) => [depth, longLabel]), s.breakdownDepth)),
      h('div', { class: 'spacer' }),
      checkbox('showPinyinOnFront', 'Show pinyin on the question side of Chinese → English cards'),
      checkbox('autoSpeak', 'Read the Chinese aloud when the answer is shown'),
      h('p', { class: 'muted small mt6' }, speakButton('你好，我们开始学习吧', { label: 'Try the voice' })),
    ],
    look: () => [
      lookBox(),
      h('div', { class: 'spacer' }),
      // the page is drawn again, so that the examples below gain or lose their colours at once
      checkBox(s.toneColors, (e) => saveFrom(e.target, 'toneColors', e.target.checked).then((saved) => saved && ctx.reload()), 'Colour characters and pinyin by tone'),
      h('h2', {}, 'What the tone colours mean'),
      h('table', {}, TONE_SAMPLES.map(([syllable, tone, name]) => h('tr', {},
        h('td', { class: 'zh tone-samples' + (s.toneColors ? ' tones' : ''), lang: 'zh-Hans' }, h('span', { class: 't' + tone }, syllable)),
        h('td', {}, name), h('td', { class: 'muted' }, TONE_SOUNDS[tone] + (SAID_ALONE[tone] ?? ''))))),
    ],
    ai: () => [
      aiBox,
      checkbox('autoWhy', 'Explain characters and words automatically'),
      h('p', { class: 'muted small' }, 'You’ll get an explanation as soon as you open a new character or word, but each one is a small paid request. If you leave this off, you can still ask with a button.'),
      h('h2', {}, 'Your feedback to the AI'),
      opinionsBox,
    ],
    backup: () => [backupBox()],
  };

  fill(ctx.page,
    h('h1', {}, 'Settings'),
    h('div', { class: 'settings' },
      // the menu: ordinary links, so the keyboard, the back button and "open in a new tab" all work
      h('nav', { class: 'side', 'aria-label': 'Settings' },
        GROUPS.map(([id, name]) => h('a', { href: '#/settings/' + id, class: id === group ? 'on' : '', 'aria-current': id === group ? 'page' : null }, name))),
      h('div', { class: 'pane' },
        h('h2', {}, GROUPS.find(([id]) => id === group)[1]),
        PANES[group]())));
}
