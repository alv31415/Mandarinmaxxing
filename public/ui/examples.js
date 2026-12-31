// "In context": the example sentences of a card (see lib/examples.js for where they come from).
// One list, shown in three places: a card's page, the card in the side panel, and the answer side
// of a card being reviewed.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, zh, toast, askAi, deckChanged } from './common.js';
import { speakButton } from './speak.js';
import { opinionBar } from './opinion.js';
import { isSentence } from '../shared/limits.js';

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
 * The "In context" section of a card: its heading, the list and, when an AI is set up, a button
 * that asks for new sentences. The AI's sentences can be judged as a set; what you say is told to
 * it the next time it writes examples, for any card.
 *
 * A card that is a sentence already (isSentence) has no button, and no section at all unless
 * something was found: a longer card or a line of a text that contains it. Null in that case.
 *   onNew(list)  called with the new list after the AI has written sentences
 */
export function examplesBox(note, examples, { onNew = () => {} } = {}) {
  const noteId = note.id, canAsk = !isSentence(note.hanzi);
  if (!canAsk && !examples?.length) return null;
  const box = h('div');
  const draw = (list) => {
    const ask = (e) => askAi(e.target, async () => {
      const r = await api('POST', `/notes/${noteId}/examples`).catch((err) => ({ ok: false, reason: err.message }));
      if (!r.ok) { toast(r.reason); return; }
      draw(r.examples);
      onNew(r.examples); // first tell whoever drew this box what it now shows,
      deckChanged();     // then the page behind: a card being reviewed under the side panel shows these sentences too
    });
    const fromAi = list.some((e) => e.source === 'ai');
    fill(box,
      exampleList(list) || h('p', { class: 'muted small' },
        'No examples yet. Longer cards and lines of your texts that contain this word show up here by themselves.'),
      session.ai && canAsk ? h('div', { class: 'row mt12' },
        h('button', { class: 'btn', onclick: ask, title: 'Three short sentences showing its different uses' },
          fromAi ? `Ask ${session.aiName} for different ones` : `Ask ${session.aiName} for examples`)) : null,
      fromAi ? opinionBar({
        kind: 'example', text: list.filter((e) => e.source === 'ai').map((e) => e.hanzi).join(' / '),
        question: `Are ${session.ai ? session.aiName : 'the AI'}'s sentences useful?`,
      }) : null);
  };
  draw(examples || []);
  return [h('h2', {}, 'In context'), box];
}
