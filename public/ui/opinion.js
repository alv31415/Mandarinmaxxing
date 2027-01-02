// Saying what you think of something the AI wrote: a thumb up or down and, if you like, why.
// The opinions are kept in your deck and told to the AI the next times it writes that kind of
// thing (lib/opinions.js). Something you judged can also be written again there and then; the new
// version is shown in its place, and until you say you keep it you can ask for another or go back.
import { h, fill } from './dom.js';
import { api } from './api.js';
import { session, toast, problem } from './common.js';
import { isSubmitEnter, composing } from '../shared/keys.js';
import { oneAtATime } from '../shared/one-at-a-time.js';

/**
 * The row of controls under something the AI wrote.
 *   kind      'suggestion' | 'example' | 'why' | 'sentence'
 *   text      what is judged, as plain text
 *   context   what it was for (the word, the sentence), told to the AI with the opinion
 *   question  the words before the thumbs: "Did this help?"
 *   rewrite   optional: a function that asks the AI to write it again and redraws the result.
 *             The button for it appears once you have said the text did not help. It is called
 *             with true when this is another try at a rewrite you have not kept yet.
 *   undo      optional: given when `text` is a rewrite just made. A function that puts the previous
 *             version back (undoRewrite below) and redraws it. While it is there, the bar asks
 *             whether to keep the new version, try another, or go back.
 *   onSaved   optional: called with the verdict (1 or -1) after an opinion is saved
 */
export function opinionBar({ kind, text, context = '', question = 'Did this help?', rewrite = null, undo = null, onSaved = null }) {
  const box = h('div', { class: 'opinion', onclick: (e) => e.stopPropagation() });
  let mine = null;     // your opinion on this text, once known: { verdict, reason }
  let choosing = 0;    // the thumb just pressed, while the reason is being typed
  let busy = false;    // true while the AI is writing it again
  let undecided = Boolean(undo); // a new version on screen that you have not said you keep
  const saving = oneAtATime(); // Enter and the Save button pressed together save once

  async function save(verdict, reason) {
    const saved = await saving.run(() => api('POST', '/opinions', { kind, verdict, reason, text, context }).catch((e) => { problem(e.message); }));
    if (!saved) return; // it failed, or this press was the second one and did nothing
    mine = saved;
    choosing = 0;
    toast(`Thanks, ${session.ai ? session.aiName : 'the AI'} will take this into account`);
    draw();
    onSaved?.(verdict);
  }

  async function again() {
    busy = true; draw();
    try { await rewrite(undecided); } catch (e) { problem(e.message); }
    busy = false; draw();
  }

  async function back() {
    busy = true; draw();
    try { await undo(); } catch (e) { problem(e.message); }
    busy = false; draw();
  }

  function draw() {
    const thumb = (verdict, face, title) => h('button', {
      type: 'button', class: 'thumb' + ((choosing || mine?.verdict) === verdict ? ' on' : ''), title, 'aria-label': title,
      onclick: () => { choosing = verdict; draw(); box.querySelector('input')?.focus(); },
    }, face);
    const reason = h('input', {
      type: 'text', maxlength: 500, value: mine?.reason || '', 'aria-label': 'Your reason (optional)',
      placeholder: choosing > 0 ? 'What did you like? (optional)' : 'What could be better? (optional)',
      // the page behind may listen for keys (space and 1–4 on the Review page): typing here is not for it
      onkeydown: (e) => {
        e.stopPropagation();
        if (isSubmitEnter(e)) { e.preventDefault(); save(choosing, reason.value); } // not the Enter that confirms Chinese input
        if (e.key === 'Escape' && !composing(e)) { choosing = 0; draw(); }
      },
      onkeyup: (e) => e.stopPropagation(), onkeypress: (e) => e.stopPropagation(),
    });
    fill(box,
      h('div', { class: 'row' },
        h('span', { class: 'muted small' }, question),
        thumb(1, '👍', 'It helped'), thumb(-1, '👎', 'It did not help'),
        mine && !choosing ? h('span', { class: 'muted small' }, mine.reason ? `“${mine.reason}”` : 'Saved') : null,
        rewrite && session.ai && mine?.verdict === -1 && !choosing && !undecided
          ? h('button', { type: 'button', class: 'btn quiet small', disabled: busy, onclick: again }, busy ? `${session.aiName} is writing…` : 'Write it again')
          : null),
      undecided ? h('div', { class: 'row' },
        h('span', { class: 'muted small' }, 'This is a new version.'),
        h('button', { type: 'button', class: 'btn small', disabled: busy, onclick: () => { undecided = false; draw(); } }, 'Keep this'),
        rewrite && session.ai ? h('button', { type: 'button', class: 'btn quiet small', disabled: busy, onclick: again }, busy ? `${session.aiName} is writing…` : 'Another') : null,
        h('button', { type: 'button', class: 'btn quiet small', disabled: busy, onclick: back }, 'Go back to the previous one')) : null,
      choosing ? h('div', { class: 'row' }, reason,
        h('button', { type: 'button', class: 'btn small', onclick: () => save(choosing, reason.value) }, 'Save'),
        h('button', { type: 'button', class: 'btn quiet small', onclick: () => { choosing = 0; draw(); } }, 'Cancel')) : null);
  }

  draw();
  // what you already said of this very text, if anything
  api('GET', `/opinions?kind=${kind}&text=${encodeURIComponent(text)}`)
    .then((r) => { if (r.mine && !choosing && !mine) { mine = r.mine; draw(); } })
    .catch((e) => console.error(e)); // the thumbs still work without it; the console says what went wrong
  return box;
}

/**
 * Puts back the saved answer that a rewrite replaced. `key` is the `undo` that came with the
 * rewrite. The caller then asks for the answer again, which is the previous one once more.
 */
export async function undoRewrite(key) {
  const r = await api('POST', '/answers/undo', { key });
  if (!r.ok) problem('The previous version is no longer kept.');
}
