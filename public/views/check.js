// "Check what I already know" for one word list (#/check/hsk-1). One word at a time: guess what it
// means, see the answer, say whether you knew it. A known word is set aside for about three weeks;
// an unknown one becomes a new card. Guessing before seeing the answer is the point: a wrong guess
// that is corrected is remembered better than an answer that was simply read.
//
// The check asks only about words you have probably met, going by your cards (lib/wordlists.js works
// that out). The other words are taken to be new. #/check/hsk-1?rest=1 is the optional second pass
// over those, offered when the first is done.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { session, toast, zh, kbd, plural } from '../ui/common.js';
import { speak } from '../ui/speak.js';
import { oneAtATime } from '../shared/one-at-a-time.js';

export async function checkView(ctx) {
  const id = ctx.arg;
  const rest = ctx.params.get('rest') === '1';            // the second pass?
  const url = `/lists/${id}/check` + (rest ? '?rest=1' : '');
  let batch;
  try { batch = await api('GET', url); } catch (e) {
    fill(ctx.page, h('h1', {}, 'Check'), h('p', {}, e.message, ' ', h('a', { href: '#/discover' }, 'Back to Discover')));
    return;
  }
  let words = batch.words, left = batch.left;
  let restLeft = batch.restLeft; // words the first pass does not ask about
  let shown = false;      // is the answer on screen?
  let last = null;        // the verdict just given, for undo: { word, noteId }
  let knew = 0, learn = 0;
  let stuck = false;      // the next handful of words could not be loaded (the server stopped, say)

  /** Loads the next handful. The count is read again too, since the daily feed may have turned some words into cards meanwhile. */
  async function loadMore() {
    try {
      const next = await api('GET', url);
      words = next.words; left = next.left; restLeft = next.restLeft;
      stuck = false;
    } catch (e) {
      stuck = true; // not "no words left": the page says so instead of claiming the check is finished
      toast(e.message);
    }
  }

  function reveal() {
    if (shown || !words.length) return;
    shown = true;
    if (session.settings.autoSpeak) speak(words[0].hanzi);
    draw();
  }

  // While a verdict or an undo is being saved, further presses are ignored. Without this, two fast
  // presses would both act on the same word: it would be counted twice and the next word skipped.
  const saving = oneAtATime();
  /** Runs one of the actions below under that guard, and redraws when it is over. */
  const act = (work) => saving.run(async () => {
    try { await work(); } finally { draw(); } // also after a failure, so the page never keeps showing a word with dead buttons
  });

  const judge = (verdict) => shown && words.length && act(async () => {
    try {
      const word = words[0];
      let r;
      try { r = await api('POST', `/lists/${id}/check`, { hanzi: word.hanzi, knew: verdict, rest }); } catch (e) {
        if (e.status !== 409) { toast(e.message); return; } // 409: it became a card meanwhile, so just move on
        r = { noteId: null, left: left - 1 };
      }
      if (verdict) knew++; else learn++;
      last = { word, noteId: r.noteId, verdict };
      left = r.left;
      words = words.slice(1);
      shown = false;
      if (!words.length) await loadMore();
    } catch (e) { toast(e.message); }
  });

  /** Takes back the verdict just given: its card is deleted, so the word is waiting again and comes first. */
  const undo = () => last?.noteId && act(async () => {
    try {
      await api('DELETE', '/notes/' + last.noteId);
      if (last.verdict) knew--; else learn--;
      words = [last.word, ...words];
      left++;
      last = null;
      shown = false;
    } catch (e) { toast(e.message); }
  });

  const retry = () => act(loadMore);

  function draw() {
    const word = words[0];
    if (!word && stuck) {
      fill(ctx.page, h('h1', {}, `Check: ${batch.title}`),
        h('p', {}, 'The next words could not be loaded. Your verdicts so far are saved.'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: retry }, 'Try again'),
          h('a', { class: 'btn', href: '#/discover' }, 'Back to Discover')));
      return;
    }
    const tally = h('p', { class: 'muted small center' }, `${plural(left, 'word')} left ${rest ? 'of the ones taken to be new' : 'to check'} in ${batch.title} · this time: ${knew} known, ${learn} to learn`);
    if (!word) {
      const judged = knew + learn;
      fill(ctx.page, h('h1', {}, `Check: ${batch.title}`),
        h('p', {}, judged ? (rest ? 'You have been through every waiting word of this list.' : 'You have checked every word you had probably met.')
          : rest ? 'No words of this list are waiting.'
          : 'Nothing to check: none of the waiting words appear in your cards or are made of characters you have.'),
        judged ? h('p', { class: 'muted' }, `This time: ${plural(knew, 'word')} you knew will come back once in about three weeks. ${plural(learn, 'word')} to learn will arrive as new cards at your daily pace.`) : null,
        !rest && restLeft ? h('p', { class: 'muted' }, `The other ${restLeft === 1 ? 'word has' : restLeft + ' words have'} a character you have never had in a card, so ${restLeft === 1 ? 'it is' : 'they are'} taken to be new and will arrive at your daily pace. `
          + 'If you think you know some of them anyway, you can go through them too.') : null,
        last?.noteId ? h('p', {}, h('button', { class: 'btn quiet', onclick: undo }, `Undo ${last.word.hanzi}`, kbd('u'))) : null,
        h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/review' }, 'Review'),
          !rest && restLeft ? h('a', { class: 'btn', href: `#/check/${id}?rest=1` }, `Check the rest too (${restLeft})`) : null,
          h('a', { class: 'btn', href: '#/discover' }, 'Back to Discover')));
      return;
    }
    fill(ctx.page,
      h('h1', {}, `Check: ${batch.title}`),
      h('p', { class: 'muted small center' }, rest
        ? 'The second pass: words with a character you have never had in a card. Skip it whenever you like; they arrive as new cards anyway.'
        : 'Only words you have probably met: they appear in your cards, or are made of characters your cards contain.'),
      h('div', { class: 'card' },
        // the question side hides pinyin and tone colours, so they do not give the word away
        zh(word.hanzi, shown ? word.pinyin : '', { cls: 'big', showPinyin: shown, color: shown }),
        shown ? [h('hr'), h('div', { class: 'en' }, word.english || '(no meaning in the list)')]
          : h('div', { class: 'hint' }, 'What does it mean? Say your guess to yourself, even if you are not sure, then press space.')),
      shown
        ? h('div', { class: 'row centered mt12' },
          h('button', { class: 'btn', onclick: () => judge(false) }, 'I did not know it', kbd('1')),
          h('button', { class: 'btn primary', onclick: () => judge(true) }, 'I knew it', kbd('2')))
        : h('div', { class: 'row centered mt12' }, h('button', { class: 'btn primary', onclick: reveal }, 'Show the answer', kbd('space'))),
      tally,
      h('div', { class: 'row centered' },
        last?.noteId ? h('button', { class: 'btn quiet', onclick: undo }, `Undo ${last.word.hanzi}`, kbd('u')) : null,
        h('a', { class: 'btn quiet', href: '#/discover', title: 'Your verdicts so far are kept; carry on whenever you like' }, 'Stop for now')));
  }

  // Nothing is typed on this page: you judge yourself, as when flipping a card in Review.
  ctx.onKey((e) => {
    if (e.repeat) return; // a held key acts once
    if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); reveal(); }
    else if (e.key === '1') judge(false);
    else if (e.key === '2') judge(true);
    else if (e.key === 'u') undo();
  });
  draw();
}
