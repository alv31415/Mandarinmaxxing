// "How this sentence works": a sentence explained chunk by chunk, and what each word does in it
// (lib/grammar.js). Shown under a breakdown, for anything longer than one word.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast, problem, deckChanged, askAi } from './common.js';
import { openPanel } from './panel.js';
import { opinionBar, undoRewrite } from './opinion.js';
import { IN_YOUR_CARDS, aiFailed } from '../shared/messages.js';

/**
 * Returns a box that fills itself in. It shows the built-in notes at once, or the AI's explanation
 * if this sentence was explained before (that is saved on the server, so showing it costs nothing).
 * A sentence never explained gets a button instead: the AI is asked only when you press it, because
 * for many sentences the built-in notes are enough.
 * Under the AI's answer you can say whether it helped, and have it written again.
 * The box stays empty, and takes no room, for a single word or when there is nothing to say.
 *   onWords(words)  called when the AI's per-word roles arrive, so the caller can put them in the tree
 */
export function grammarBox(text, { onWords = () => {} } = {}) {
  const box = h('div', { class: 'grammar', hidden: true });
  const path = '/grammar?text=' + encodeURIComponent(text);

  // Chinese with its pinyin in brackets after it, the way the explanation text itself writes it.
  const zhp = (hanzi, pinyin) => [h('span', { class: 'zh', lang: 'zh-Hans' }, hanzi), pinyin ? h('span', { class: 'py' }, ` (${pinyin})`) : null];

  /**
   * One "Say it yourself" sentence. Each word is a button that opens the side panel on it, where it
   * can be looked into and added as a card; "Add as card" adds the whole sentence as the AI wrote it.
   */
  const reuseRow = (e) => {
    // the sentence, word by word; what lies between the words (punctuation) is printed as it is
    const pieces = [];
    let rest = e.hanzi;
    for (const part of e.parts || []) {
      const at = rest.indexOf(part.text);
      if (at < 0) continue;
      if (at > 0) pieces.push(rest.slice(0, at));
      pieces.push(h('button', { type: 'button', class: 'word', title: 'See it, or add it as a card', onclick: () => openPanel(part) }, part.text));
      rest = rest.slice(at + part.text.length);
    }
    pieces.push(rest);
    const have = () => h('span', { class: 'muted small' }, IN_YOUR_CARDS);
    const addCard = async (ev) => {
      const button = ev.target;
      try {
        await api('POST', '/notes', { hanzi: e.hanzi, pinyin: e.pinyin, english: e.english, source: 'ai' });
        toast(`Added ${e.hanzi}`);
        deckChanged(); // the page behind recounts its cards
      } catch (err) {
        if (err.status !== 409) { problem(err.message); return; } // 409: it is a card already, which is what was wanted
      }
      button.replaceWith(have());
    };
    return h('div', { class: 'reuse' },
      h('div', {}, h('span', { class: 'zh', lang: 'zh-Hans' }, pieces), e.pinyin ? h('span', { class: 'py' }, ` (${e.pinyin})`) : null),
      h('div', { class: 'row' }, h('span', { class: 'muted' }, e.english),
        e.noteId ? have() : h('button', { type: 'button', class: 'btn quiet small', onclick: addCard }, 'Add as card')));
  };

  // The AI's explanation as one text: what an opinion is attached to, and what a rewrite is told you have.
  const asText = (notes) => [notes.overview, ...notes.steps.map((s) => `${s.chunk}: ${s.text}`)].join(' ');
  const rewrite = async (notes, another) => {
    const next = await api('POST', '/grammar/rewrite', { text, current: asText(notes), again: another });
    if (next.source !== 'ai') { problem(next.aiError || aiFailed(session.aiName)); return; }
    draw(next);
    if (next.words.length) onWords(next.words);
  };
  // After a rewrite: puts back the explanation it replaced, which is then the saved one again.
  const goBack = async (notes) => {
    await undoRewrite(notes.undo);
    const saved = await api('GET', path + '&ai=saved');
    draw(saved);
    if (saved.words.length) onWords(saved.words);
  };

  // The button for the fuller explanation: asks the AI, then shows its answer in place of the notes.
  const askFuller = (e) => askAi(e.target, async () => {
    const full = await api('GET', path + '&ai=1').catch((err) => ({ source: 'failed', aiError: err.message }));
    if (full.source !== 'ai') { problem(full.aiError || aiFailed(session.aiName)); return; }
    draw(full);
    if (full.words.length) onWords(full.words);
  });

  const draw = (notes) => {
    if (notes.source === 'none') return;
    const empty = !notes.steps.length && !notes.patterns.length && !notes.words.length;
    const canAsk = notes.source === 'dictionary' && session.ai; // not explained by the AI yet, and it could be
    if (empty && !canAsk) { box.hidden = true; return; }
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
        notes.reuse.map(reuseRow),
        h('p', { class: 'muted small' }, 'Click a word to see it, or “Add as card” to add the sentence.'),
      ] : null,
      // offline: general notes on the common words in it
      notes.patterns.map((p) => h('div', { class: 'pattern' },
        h('div', { class: 'zh', lang: 'zh-Hans' }, p.pattern),
        h('div', { class: 'muted' }, p.note))),
      notes.words.length ? [
        h('div', { class: 'why-label mt16' }, 'Each word here'),
        h('div', { class: 'roles' }, notes.words.map((w) => [h('span', { class: 'zh', lang: 'zh-Hans' }, w.text), h('span', { class: 'muted' }, w.role)])),
      ] : null,
      notes.source === 'dictionary' && notes.patterns.length ? h('p', { class: 'muted small' },
        'General notes on the common words in this sentence.',
        session.ai ? null : ' Set up AI in Settings to get a full explanation.') : null,
      canAsk ? h('div', { class: 'row mt12' },
        h('button', { class: 'btn', onclick: askFuller, title: 'What each part is doing in this sentence, in plain words' },
          `Ask ${session.aiName} to explain this sentence`)) : null,
      notes.source === 'ai' ? opinionBar({
        kind: 'sentence', text: asText(notes), context: text, question: 'Did this explanation help?', rewrite: (another) => rewrite(notes, another),
        undo: notes.undo ? () => goBack(notes) : null,
      }) : null);
  };

  (async () => {
    const notes = await api('GET', path + '&ai=saved'); // the AI's answer if it was asked before, else the built-in notes
    if (notes.source === 'none') return;
    draw(notes);
    if (notes.words.length) onWords(notes.words);
  })().catch((e) => { console.error(e); box.hidden = true; });

  return box;
}
