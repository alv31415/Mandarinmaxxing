// Saying what you think of something the AI wrote: a thumb up or down and, if you like, why.
// The opinions are kept in your deck and told to the AI the next times it writes that kind of
// thing (lib/opinions.js). Something you judged can also be written again there and then.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast } from './common.js';

/**
 * The row of controls under something the AI wrote.
 *   kind      'suggestion' | 'example' | 'why' | 'sentence'
 *   text      what is judged, as plain text
 *   context   what it was for (the word, the sentence), told to the AI with the opinion
 *   question  the words before the thumbs: "Did this help?"
 *   rewrite   optional: a function that asks the AI to write it again and redraws the result.
 *             The button for it appears once you have said the text did not help.
 *   onSaved   optional: called with the verdict (1 or -1) after an opinion is saved
 */
export function opinionBar({ kind, text, context = '', question = 'Did this help?', rewrite = null, onSaved = null }) {
  const box = h('div', { class: 'opinion', onclick: (e) => e.stopPropagation() });
  let mine = null;     // your opinion on this text, once known: { verdict, reason }
  let choosing = 0;    // the thumb just pressed, while the reason is being typed
  let busy = false;    // true while the AI is writing it again

  async function save(verdict, reason) {
    try { mine = await api('POST', '/opinions', { kind, verdict, reason, text, context }); } catch (e) { toast(e.message); return; }
    choosing = 0;
    toast(`Saved: ${session.ai ? session.aiName : 'the AI'} will be told next time.`);
    draw();
    onSaved?.(verdict);
  }

  async function again() {
    busy = true; draw();
    try { await rewrite(); } catch (e) { toast(e.message); }
    busy = false; draw();
  }

  function draw() {
    const thumb = (verdict, face, title) => h('button', {
      type: 'button', class: 'thumb' + ((choosing || mine?.verdict) === verdict ? ' on' : ''), title, 'aria-label': title,
      onclick: () => { choosing = verdict; draw(); box.querySelector('input')?.focus(); },
    }, face);
    const reason = h('input', {
      type: 'text', maxlength: 500, value: mine?.reason || '',
      placeholder: choosing > 0 ? 'What is good about it? (optional)' : 'What is wrong with it? (optional, but it helps a lot)',
      // the page behind may listen for keys (space and 1–4 on the Review page): typing here is not for it
      onkeydown: (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') { e.preventDefault(); save(choosing, reason.value); }
        if (e.key === 'Escape') { choosing = 0; draw(); }
      },
      onkeyup: (e) => e.stopPropagation(), onkeypress: (e) => e.stopPropagation(),
    });
    fill(box,
      h('div', { class: 'row' },
        h('span', { class: 'muted small' }, question),
        thumb(1, '👍', 'It helped'), thumb(-1, '👎', 'It did not help'),
        mine && !choosing ? h('span', { class: 'muted small' }, mine.reason ? `“${mine.reason}”` : 'Saved') : null,
        rewrite && session.ai && mine?.verdict === -1 && !choosing
          ? h('button', { type: 'button', class: 'btn quiet small', disabled: busy, onclick: again }, busy ? `${session.aiName} is writing…` : 'Write it again')
          : null),
      choosing ? h('div', { class: 'row' }, reason,
        h('button', { type: 'button', class: 'btn small', onclick: () => save(choosing, reason.value) }, 'Save'),
        h('button', { type: 'button', class: 'btn quiet small', onclick: () => { choosing = 0; draw(); } }, 'Cancel')) : null);
  }

  draw();
  // what you already said of this very text, if anything
  api('GET', `/opinions?kind=${kind}&text=${encodeURIComponent(text)}`)
    .then((r) => { if (r.mine && !choosing && !mine) { mine = r.mine; draw(); } }).catch(() => {});
  return box;
}
