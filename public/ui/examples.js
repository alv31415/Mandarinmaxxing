// "In context": the example sentences of a card (see lib/examples.js for where they come from).
// One list, shown in three places: a card's page, the card in the side panel, and the answer side
// of a card being reviewed.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, zh, toast, withBusy } from './common.js';
import { speakButton } from './speak.js';
import { opinionBar } from './opinion.js';

/** One sentence: Chinese with pinyin, a play button, the English, and what the word means here. */
const sentence = (e) => h('div', { class: 'example' },
  h('div', {}, zh(e.hanzi, e.pinyin), speakButton(e.hanzi)),
  h('div', { class: 'muted small' },
    e.english,
    e.sense ? h('span', { class: 'chip sense', title: 'What the word means in this sentence' }, e.sense) : null,
    e.source === 'text' ? h('span', { class: 'chip' }, e.title) : null));

/** The plain list, for the answer side of a review card. Null when there is nothing to show. */
export const exampleList = (examples) => (examples?.length ? h('div', { class: 'examples' }, examples.map(sentence)) : null);

/**
 * The list plus, when an AI is set up, a button that asks for new sentences. The AI's sentences can
 * be judged as a set; what you say is told to it the next time it writes examples, for any card.
 */
export function examplesBox(noteId, examples) {
  const box = h('div');
  const draw = (list) => {
    const ask = (e) => withBusy(e.target, `Asking ${session.aiName}…`, async () => {
      const r = await api('POST', `/notes/${noteId}/examples`).catch((err) => ({ ok: false, reason: err.message }));
      if (r.ok) draw(r.examples); else toast(r.reason);
    });
    const fromAi = list.some((e) => e.source === 'ai');
    fill(box,
      exampleList(list) || h('p', { class: 'muted small' },
        'No examples yet. Longer cards and lines of your texts that contain this word show up here by themselves.'),
      session.ai ? h('div', { class: 'row mt12' },
        h('button', { class: 'btn', onclick: ask, title: 'Three short sentences showing its different uses' },
          fromAi ? `Ask ${session.aiName} for different ones` : `Ask ${session.aiName} for examples`)) : null,
      fromAi ? opinionBar({
        kind: 'example', text: list.filter((e) => e.source === 'ai').map((e) => e.hanzi).join(' / '),
        question: `Are ${session.ai ? session.aiName : 'the AI'}'s sentences useful?`,
      }) : null);
  };
  draw(examples || []);
  return box;
}
