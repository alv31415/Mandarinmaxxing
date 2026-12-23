// One text's page: its lines in order, the words in it you have no card for, and deleting it.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { toast, zh, plural, remember } from '../ui/common.js';
import { openPanel, openCardPanel } from '../ui/panel.js';
import { speak, speakButton, canSpeak } from '../ui/speak.js';

export async function textView(ctx) {
  const text = await apiOrNull('/texts/' + ctx.arg);
  if (!text) {
    fill(ctx.page, h('p', {}, 'That text no longer exists. ', h('a', { href: '#/texts' }, 'Back to texts')));
    return;
  }
  // A card edited, added or deleted in the side panel can change a line or the missing words.
  ctx.onDeckChanged(ctx.reload);

  // Review narrows to one tag through the same remembered choice as its own menu (views/review.js).
  const reviewThis = () => {
    remember('scope', text.tagId);
    location.hash = '#/review';
  };

  const linked = text.lines.filter((l) => l.next_state === 2).length;
  const line = (l, i) => h('div', { class: 'line' },
    h('span', { class: 'n' }, i + 1),
    h('div', { class: 'body', title: 'Open this line’s card', onclick: () => openCardPanel(l.note_id) },
      zh(l.hanzi, l.pinyin),
      h('div', { class: 'muted small' }, l.english, l.needs_check ? h('span', { class: 'chip flag' }, 'check') : null)),
    speakButton(l.hanzi));

  // Shown only after "Delete" is pressed: the two ways of deleting, spelled out.
  const deleteChoice = h('div', { class: 'row', hidden: true },
    h('span', { class: 'muted small' }, 'Delete this text and…'),
    h('button', { class: 'btn', onclick: () => remove(false) }, 'keep its cards'),
    h('button', { class: 'btn danger', onclick: () => remove(true) }, 'delete its cards too'),
    h('button', { class: 'btn quiet', onclick: () => { deleteChoice.hidden = true; } }, 'Cancel'));
  async function remove(cards) {
    await api('DELETE', '/texts/' + text.id + (cards ? '?cards=1' : ''));
    toast(`Deleted “${text.title}”`);
    location.hash = '#/texts';
  }

  fill(ctx.page,
    h('p', {}, h('a', { class: 'muted small', href: '#/texts' }, '← Texts')),
    h('h1', { class: 'zh' }, text.title),
    h('p', { class: 'muted' }, `${plural(text.lines.length, 'line')} · ${linked} linked to the line before`),
    h('div', { class: 'row' },
      text.tagId ? h('button', { class: 'btn primary', onclick: reviewThis }, 'Review this text') : null,
      canSpeak() ? h('button', { class: 'btn', onclick: () => speak(text.lines.map((l) => l.hanzi).join('\n')) }, '🔊 Play it all') : null),

    h('div', { class: 'passage-lines' }, text.lines.map(line)),

    text.missing.length ? [
      h('h2', {}, `${plural(text.missing.length, 'word')} here you have no card for`),
      h('p', { class: 'muted small' }, 'Click one to see it and add it as a card.'),
      h('div', { class: 'pills' }, text.missing.map((w) =>
        h('button', { class: 'pill', title: `${w.pinyin} · ${w.gloss}`, onclick: () => openPanel({ text: w.text, type: 'word', pinyin: w.pinyin, gloss: w.gloss }) }, w.text))),
    ] : null,

    h('div', { class: 'row mt20' },
      h('button', { class: 'btn quiet danger', onclick: () => { deleteChoice.hidden = false; } }, 'Delete text')),
    deleteChoice);
}
