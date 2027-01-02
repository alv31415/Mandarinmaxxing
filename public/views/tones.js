// The Tones page: you hear a two-syllable word and say which tone each syllable has. What is
// scheduled is the tone pair (rising then falling, say), so every question can use a different
// word; lib/tones.js explains why, and where the words come from.
// A new pair is introduced first (what it sounds like, two words to listen to), then asked.
// Like Review, the page keeps a few variables and redraws itself from them.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { problem, zh, kbd, fmtDue, goAdd } from '../ui/common.js';
import { speak, speakButton, canSpeak, hasVoice } from '../ui/speak.js';
import { NO_VOICE } from '../shared/messages.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { latestOnly } from '../shared/latest-only.js';
import { keyOf } from '../shared/keys.js';
import { whenClockReaches, soonest } from '../shared/when.js';
import { TONE_SOUNDS } from '../shared/pinyin.js';

// How each tone is drawn on its button: the number, the shape of the tone mark, and how it sounds.
const TONES = [[1, 'ˉ'], [2, 'ˊ'], [3, 'ˇ'], [4, 'ˋ'], [5, '·']].map(([tone, mark]) => [tone, mark, TONE_SOUNDS[tone]]);
const pairLabel = (pair) => pair.replace('+', ' + ');

export async function tonesView(ctx) {
  let state = null;        // what the server last said: the question, and how every pair stands
  let q = null;            // the question on screen
  let introduced = false;  // has the introduction of a new pair been read?
  let picked = [];         // the tones chosen so far: [first] or [first, second]
  let result = null;       // the server's verdict, once answered
  let practising = false;  // extra questions outside the schedule ("Practise more")
  let practisePair = null; // … about this pair only, when one was clicked in the table
  let lastWord = '';       // the word just asked, so the next question uses another

  // Without sound there is nothing to answer: the page says so, and no key or button does anything.
  // (An answer given without hearing the word would be a guess, and it would move the pair's next date.)
  // Two things can be missing: a browser that speaks at all, or a Chinese voice on this computer for it to use.
  const silent = !(await hasVoice());
  const hear = (slow = false, auto = false) => q && speak(q.word.hanzi, { slow, auto });

  // Click two pairs of the table quickly and two questions are asked for: only the later one is shown.
  const begin = latestOnly();
  async function load() {
    const stillLatest = begin();
    const avoid = lastWord ? '&avoid=' + encodeURIComponent(lastWord) : '';
    const got = practising
      ? await api('GET', '/tones/practice?' + (practisePair ? 'pair=' + encodeURIComponent(practisePair) : '') + avoid)
      : await api('GET', '/tones/next?' + avoid);
    if (!stillLatest()) return;
    state = got;
    q = state.question;
    introduced = !q?.isNew;
    picked = [];
    result = null;
    draw();
    if (q && introduced && !silent && ctx.isCurrent()) hear(false, true); // the sound is the question
  }

  function start() {
    introduced = true;
    draw();
    hear();
  }

  // A double press on the second tone must not send the answer twice.
  const saving = oneAtATime();
  const submit = () => saving.run(async () => {
    // The question is kept in a variable of its own, because `q` may be another one by the time the
    // server answers: you can click a pair in the table while the answer is on its way. The answer is
    // saved all the same, but its verdict belongs to the old question and must not be drawn on the new one.
    const asked = q, heard = picked.join('+');
    let verdict = null, failed = null;
    try {
      verdict = await api('POST', '/tones/answer', {
        pair: asked.pair, heard, written: asked.word.written, word: asked.word.hanzi, reps: asked.reps, practice: asked.practice,
      });
    } catch (e) { failed = e; }
    if (q !== asked) { // you moved on meanwhile; the counts above the card came with the new question
      if (failed && failed.status !== 409) problem(failed.message); // but an answer that was not saved is still said
      return;
    }
    if (failed?.status === 409) { await load(); return; } // answered already (another tab): just move on
    if (failed) { problem(failed.message); picked = []; } else {
      result = { ...verdict, heard };
      if (!asked.practice) state.doneToday += 1; // the line of counts above the card
    }
    lastWord = asked.word.hanzi;
    draw();
  });

  function pick(tone) {
    if (silent || !q || !introduced || result || saving.busy) return;
    if (picked.length === 0 && tone === 5) return; // a word never starts with the light tone here
    if (picked.length >= 2) return;
    picked = [...picked, tone];
    if (picked.length === 2) submit(); else draw();
  }

  const practise = (pair = null) => { practising = true; practisePair = pair; return load(); };
  const stopPractising = () => { practising = false; practisePair = null; return load(); };

  // ---------- drawing ----------
  /** A word with its tones shown: characters, coloured pinyin, a play button, the meaning. */
  const shownWord = (w, cls = '') => h('div', {},
    h('div', {}, zh(w.hanzi, w.pinyin, { cls }), speakButton(w.hanzi)),
    h('div', { class: 'muted small' }, w.english));

  /** The two rows of tone buttons. The first row is done once a tone is picked there. */
  function toneRows() {
    const row = (index, label) => h('div', { class: 'tone-row' },
      h('span', { class: 'muted small' }, label),
      TONES.filter(([tone]) => index === 1 || tone !== 5).map(([tone, mark, word]) => h('button', {
        type: 'button', class: 'btn tone-btn' + (picked[index] === tone ? ' on' : ''),
        disabled: picked.length !== index, // first the first syllable, then the second
        onclick: () => pick(tone),
      }, h('b', {}, `${tone} ${mark}`), h('span', {}, word))));
    return h('div', { class: 'tone-rows' }, row(0, 'First syllable'), row(1, 'Second syllable'));
  }

  /** How well you hear each pair: first tone down the side, second tone along the top. Click a pair to practise it. */
  function table() {
    const byPair = new Map(state.pairs.map((p) => [p.pair, p]));
    const cell = (first, second) => {
      const p = byPair.get(`${first}+${second}`);
      if (!p) return h('td', { class: 'muted small' }, 'sounds like 2 + 3'); // 3 + 3
      const share = p.asked ? `${Math.round(100 * p.right / p.asked)}% of ${p.asked}` : p.met ? 'met' : 'not met yet';
      return h('td', {}, h('button', {
        type: 'button', class: 'btn quiet small', title: `${p.describe}. Click to practise this pair.`, onclick: () => practise(p.pair),
      }, h('b', {}, pairLabel(p.pair)), ' ', share),
      p.mistakenFor ? h('div', { class: 'muted small' }, `often heard as ${pairLabel(p.mistakenFor)}`) : null);
    };
    return h('details', { class: 'tone-table', open: !q },
      h('summary', {}, 'How well you hear each pair'),
      h('p', { class: 'muted small' }, 'How often you got each pair right. Pairs you mishear come back sooner.'),
      // five columns do not fit a phone: the table scrolls sideways inside its own box, and the page stays put
      h('div', { class: 'wide' }, h('table', {},
        h('tr', {}, h('th', {}), TONES.map(([tone, mark, word]) => h('th', {}, `then ${tone} ${mark} ${word}`))),
        TONES.slice(0, 4).map(([first, mark, word]) => h('tr', {}, h('th', {}, `${first} ${mark} ${word}`), TONES.map(([second]) => cell(first, second)))))));
  }

  let stopWaiting = () => {}; // ends the wait that "nothing more to hear" starts
  function draw() {
    stopWaiting();
    const counts = h('div', { class: 'counts' },
      h('span', {}, h('b', {}, state.due), ' to hear now'),
      h('span', {}, h('b', {}, state.fresh), ` new ${state.fresh === 1 ? 'pair' : 'pairs'} today`),
      h('span', {}, h('b', {}, state.doneToday), ' answered today'));
    const heading = [h('h1', {}, 'Tones'), counts];
    if (silent) {
      fill(ctx.page, heading, h('p', {}, canSpeak() ? `${NO_VOICE} On a Mac, add one in System Settings → Accessibility → Spoken Content → System Voice → Manage Voices.`
        : 'This browser can’t read Chinese aloud. Try Safari or Chrome.'));
      return;
    }
    if (!q) {
      // look again when the next pair is due, or when the day ends (new pairs come then), whichever is first
      stopWaiting = whenClockReaches(soonest([state.nextDue, state.dayEnds]), ctx.isCurrent, () => { if (!q) load(); });
      fill(ctx.page, heading,
        h('p', { class: 'center' }, state.nextDue
          ? `Nothing more to hear for now. The next pair comes back ${fmtDue(state.nextDue)}.`
          : 'Nothing more to hear for now.',
        state.pairs.some((p) => !p.met) && !state.fresh ? ' New pairs arrive tomorrow.' : ''),
        h('div', { class: 'row centered' },
          h('button', { class: 'btn primary', onclick: () => practise() }, 'Practise more'),
          h('a', { class: 'btn', href: '#/review' }, 'Review')),
        h('p', { class: 'muted small center' }, 'Extra practice focuses on the pairs you get wrong, and doesn’t affect your schedule.'),
        table());
      return;
    }
    const w = q.word;
    let card;
    if (!introduced) {
      card = h('div', { class: 'card tone-card' },
        h('div', { class: 'muted small' }, 'A new pair'),
        h('div', { class: 'tone-pair' }, pairLabel(q.pair)),
        h('div', {}, q.describe),
        q.examples.length ? h('div', { class: 'muted small' }, 'Listen to it in two words first:') : null,
        q.examples.map((e) => shownWord(e)),
        h('button', { class: 'btn primary', onclick: start }, 'Start', kbd('space')));
    } else if (!result) {
      card = h('div', { class: 'card tone-card' },
        h('button', { class: 'btn tone-play', title: 'Hear it again (shift-click: slowly)', onclick: (e) => hear(e.shiftKey) }, '🔊', kbd('space')),
        // the sounds without their tones: what is left to work out is the tones alone
        h('div', { class: 'tone-plain' }, w.plain),
        h('div', { class: 'hint' }, 'Which tone does each syllable have? Press the two numbers.'),
        toneRows());
    } else {
      const mine = result.heard;
      card = h('div', { class: 'card tone-card' },
        h('div', { class: 'tone-verdict ' + (result.right ? 'ok' : 'no') }, result.right ? '✓ Right' : '✗ Not this time'),
        shownWord(w, 'big'),
        h('div', {}, h('b', {}, pairLabel(q.pair)), `: ${q.describe}`),
        result.right ? null : h('div', { class: 'muted' }, `You chose ${pairLabel(mine)}.`),
        w.note ? h('div', { class: 'muted small tone-note' }, w.note) : null,
        result.contrastNote ? h('div', { class: 'muted small tone-note' }, result.contrastNote) : null,
        result.contrast ? h('div', { class: 'tone-contrast' },
          h('div', { class: 'muted small' }, `For comparison, this is ${pairLabel(result.contrast.spoken)}. Play one after the other:`),
          shownWord(result.contrast)) : null,
        h('div', { class: 'row centered' },
          h('button', { class: 'btn primary', onclick: load }, 'Next', kbd('space')),
          w.noteId ? h('a', { class: 'btn quiet', href: '#/note/' + w.noteId }, 'One of your cards')
            : h('button', { class: 'btn quiet', title: 'A common word that isn’t in your cards yet', onclick: () => goAdd(w.hanzi) }, 'Add as a card')));
    }
    fill(ctx.page, heading,
      practising ? h('p', { class: 'muted small center' },
        practisePair ? `Extra practice of ${pairLabel(practisePair)}. ` : 'Extra practice. ',
        h('button', { class: 'btn quiet small', onclick: stopPractising }, 'Stop')) : null,
      card,
      h('p', { class: 'muted small center' }, kbd('1'), '–', kbd('5'), ' choose a tone · ', kbd('⌫'), ' take one back · ', kbd('s'), ' hear it slowly'),
      table());
  }

  ctx.onKey((e) => {
    if (e.repeat || !q || silent) return; // a held key acts once
    const key = keyOf(e); // "s" also with Caps Lock on
    if (key === ' ' || key === 'Enter') {
      e.preventDefault();
      if (!introduced) start(); else if (result) load(); else hear();
    } else if (key === 's') hear(true);
    else if (key === 'Backspace' && !result && picked.length === 1) { picked = []; draw(); }
    else if (/^[1-5]$/.test(key)) pick(Number(key));
  });
  // "Tones" clicked in the top bar while "nothing more to hear" is on screen: look again. (Not during a question: it would be replaced by another.)
  ctx.onSamePage(() => { if (!q) load(); });

  await load();
}
