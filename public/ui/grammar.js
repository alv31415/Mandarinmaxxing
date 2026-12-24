// "How this sentence works": a sentence explained chunk by chunk, and what each word does in it
// (lib/grammar.js). Shown under a breakdown, for anything longer than one word.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast } from './common.js';
import { opinionBar } from './opinion.js';

/**
 * Returns a box that fills itself in. It shows the offline notes at once, then swaps in the AI's
 * fuller answer when that arrives (saved on the server, so each sentence is asked about once).
 * Under the AI's answer you can say whether it helped, and have it written again.
 * The box stays empty, and takes no room, for a single word or when there is nothing to say.
 *   onWords(words)  called when the AI's per-word roles arrive, so the caller can put them in the tree
 */
export function grammarBox(text, { onWords = () => {} } = {}) {
  const box = h('div', { class: 'grammar', hidden: true });
  const path = '/grammar?text=' + encodeURIComponent(text);

  // Chinese with its pinyin in brackets after it, the way the explanation text itself writes it.
  const zhp = (hanzi, pinyin) => [h('span', { class: 'zh' }, hanzi), pinyin ? h('span', { class: 'py' }, ` (${pinyin})`) : null];

  // The AI's explanation as one text: what an opinion is attached to, and what a rewrite is told you have.
  const asText = (notes) => [notes.overview, ...notes.steps.map((s) => `${s.chunk}: ${s.text}`)].join(' ');
  const rewrite = async (notes) => {
    const next = await api('POST', '/grammar/rewrite', { text, current: asText(notes) });
    if (next.source !== 'ai') { toast(next.aiError || 'The AI could not write another one.'); return; }
    draw(next, false);
    if (next.words.length) onWords(next.words);
  };

  const draw = (notes, waiting) => {
    if (notes.source === 'none') return;
    const empty = !notes.steps.length && !notes.patterns.length && !notes.words.length;
    if (empty && !waiting) { box.hidden = true; return; }
    box.hidden = false;
    fill(box,
      h('h2', {}, 'How this sentence works'),
      // from the AI: the sentence in chunks, in the order it is read
      notes.overview ? h('p', {}, notes.overview) : null,
      notes.steps.map((s) => h('div', { class: 'pattern' },
        h('div', {}, zhp(s.chunk, s.pinyin)),
        h('div', { class: 'muted' }, s.text),
        s.without ? h('div', { class: 'muted without' }, h('b', {}, 'Without it: '), s.without) : null)),
      notes.reuse.length ? [
        h('div', { class: 'why-label mt16' }, 'Say it yourself'),
        notes.reuse.map((e) => h('div', { class: 'reuse' }, h('div', {}, zhp(e.hanzi, e.pinyin)), h('div', { class: 'muted' }, e.english))),
      ] : null,
      // offline: general notes on the common words in it
      notes.patterns.map((p) => h('div', { class: 'pattern' },
        h('div', { class: 'zh' }, p.pattern),
        h('div', { class: 'muted' }, p.note))),
      notes.words.length ? [
        h('div', { class: 'why-label mt16' }, 'Each word here'),
        h('div', { class: 'roles' }, notes.words.map((w) => [h('span', { class: 'zh' }, w.text), h('span', { class: 'muted' }, w.role)])),
      ] : null,
      waiting ? h('p', { class: 'muted small' }, `Asking ${session.aiName} for a fuller explanation…`) : null,
      notes.source === 'dictionary' && !waiting ? h('p', { class: 'muted small' },
        'These are general notes on the common words in it. With an AI set up in Settings, the explanation is about this sentence.') : null,
      notes.source === 'ai' ? opinionBar({
        kind: 'sentence', text: asText(notes), context: text, question: 'Did this explanation help?', rewrite: () => rewrite(notes),
      }) : null);
  };

  (async () => {
    const offline = await api('GET', path + '&ai=0');
    if (offline.source === 'none') return;
    draw(offline, session.ai);
    if (!session.ai) return;
    const full = await api('GET', path + '&ai=1').catch(() => offline); // the AI unreachable: keep the offline notes
    draw(full, false);
    if (full.words.length) onWords(full.words);
  })().catch(() => { box.hidden = true; });

  return box;
}
