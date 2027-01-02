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
import { session, problem, zh, kbd, plural } from '../ui/common.js';
import { speak } from '../ui/speak.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { keyOf } from '../shared/keys.js';
import { gone } from '../shared/messages.js';
import { judgeFailure } from '../shared/review-logic.js';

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

  /**
   * Says what went wrong. If the list itself is gone (removed on Discover in another tab), there is nothing
   * left to check here, so the page also goes back to Discover.
   */
  function failed(e) {
    problem(e.message);
    if (judgeFailure(e, gone('word list')) === 'leave' && ctx.isCurrent()) location.hash = '#/discover';
  }

  /** Loads the next handful. The count is read again too, since the daily feed may have turned some words into cards meanwhile. */
  async function loadMore() {
    try {
      const next = await api('GET', url);
      words = next.words; left = next.left; restLeft = next.restLeft;
      stuck = false;
    } catch (e) {
      stuck = true; // not "no words left": the page says so instead of claiming the check is finished
      failed(e);
    }
  }

  function reveal() {
    if (shown || !words.length) return;
    shown = true;
    if (session.settings.autoSpeak) speak(words[0].hanzi, { auto: true });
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
        // the word became a card meanwhile, or an update took it off the list: nothing to decide about it any more, so just move on
        if (judgeFailure(e, gone('word list')) !== 'next') { failed(e); return; }
        r = { noteId: null, left: left - 1 };
      }
      if (verdict) knew++; else learn++;
      last = { word, noteId: r.noteId, verdict };
      left = r.left;
      words = words.slice(1);
      shown = false;
      if (!words.length) await loadMore();
    } catch (e) { problem(e.message); }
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
    } catch (e) { problem(e.message); }
  });

  const retry = () => act(loadMore);

  function draw() {
    const word = words[0];
    if (!word && stuck) {
      fill(ctx.page, h('h1', {}, `Check: ${batch.title}`),
        h('p', {}, 'Couldn’t load more words. Your answers are saved.'),
        h('div', { class: 'row' }, h('button', { class: 'btn primary', onclick: retry }, 'Try again'),
          h('a', { class: 'btn', href: '#/discover' }, 'Back to Discover')));
      return;
    }
    const tally = h('p', { class: 'muted small center' }, `${plural(left, 'word')} left ${rest ? 'of the ones taken to be new' : 'to check'} in ${batch.title} · this time: ${knew} known, ${learn} to learn`);
    if (!word) {
      const judged = knew + learn;
      fill(ctx.page, h('h1', {}, `Check: ${batch.title}`),
        h('p', {}, judged ? 'That’s every word checked.'
          : rest ? 'No words of this list are waiting.'
          : 'Nothing to check: none of these words share characters with your cards.'),
        judged ? h('p', { class: 'muted' },
          knew ? `You knew ${plural(knew, 'word')}, which will come back once in about three weeks. ` : '',
          !learn ? '' : knew ? `The other ${learn} will become ${learn === 1 ? 'a new card' : 'new cards'}.` : `The ${plural(learn, 'word')} you didn’t know will become ${learn === 1 ? 'a new card' : 'new cards'}.`) : null,
        !rest && restLeft ? h('p', { class: 'muted' }, restLeft === 1 ? 'The other word looks new to you, so you’ll get it as a new card. If you know it, you can check it too.'
          : `The other ${restLeft} words look new to you, so you’ll get a few each day. If you know some of them, you can check them too.`) : null,
        last?.noteId ? h('p', {}, h('button', { class: 'btn quiet', onclick: undo }, `Undo ${last.word.hanzi}`, kbd('u'))) : null,
        h('div', { class: 'row' }, h('a', { class: 'btn primary', href: '#/review' }, 'Review'),
          !rest && restLeft ? h('a', { class: 'btn', href: `#/check/${id}?rest=1` }, `Check the rest too (${restLeft})`) : null,
          h('a', { class: 'btn', href: '#/discover' }, 'Back to Discover')));
      return;
    }
    fill(ctx.page,
      h('h1', {}, `Check: ${batch.title}`),
      h('p', { class: 'muted small center' }, rest
        ? 'These have a character that isn’t in your cards. Stop whenever you like: you’ll get the rest as new cards.'
        : 'Words you may already know, based on your cards.'),
      h('div', { class: 'card' },
        // the question side hides pinyin and tone colours, so they do not give the word away
        zh(word.hanzi, shown ? word.pinyin : '', { cls: 'big', showPinyin: shown, color: shown }),
        shown ? [h('hr'), h('div', { class: 'en' }, word.english || '(no meaning in the list)')]
          : h('div', { class: 'hint' }, 'What does it mean? Guess, then press space.')),
      shown
        ? h('div', { class: 'row centered mt12' },
          h('button', { class: 'btn', onclick: () => judge(false) }, 'I did not know it', kbd('1')),
          h('button', { class: 'btn primary', onclick: () => judge(true) }, 'I knew it', kbd('2')))
        : h('div', { class: 'row centered mt12' }, h('button', { class: 'btn primary', onclick: reveal }, 'Show the answer', kbd('space'))),
      tally,
      h('div', { class: 'row centered' },
        last?.noteId ? h('button', { class: 'btn quiet', onclick: undo }, `Undo ${last.word.hanzi}`, kbd('u')) : null,
        h('a', { class: 'btn quiet', href: '#/discover', title: 'Your answers are saved' }, 'Stop for now')));
  }

  // Nothing is typed on this page: you judge yourself, as when flipping a card in Review.
  ctx.onKey((e) => {
    if (e.repeat) return; // a held key acts once
    const key = keyOf(e); // "u" also with Caps Lock on
    if (key === ' ' || key === 'Enter') { e.preventDefault(); reveal(); }
    else if (key === '1') judge(false);
    else if (key === '2') judge(true);
    else if (key === 'u') undo();
  });
  draw();
}
