// The Tones page: you hear a two-syllable word and say which tone each syllable has. What is
// scheduled is the tone pair (rising then falling, say), so every question can use a different
// word; lib/tones.js explains why, and where the words come from.
// A new pair is introduced first (what it sounds like, two words to listen to), then asked.
// Like Review, the page keeps a few variables and redraws itself from them.
import { h, fill } from '../ui/dom.js';
import { api } from '../ui/api.js';
import { toast, zh, kbd, fmtDue, goAdd } from '../ui/common.js';
import { speak, speakButton, canSpeak } from '../ui/speak.js';
import { oneAtATime } from '../shared/one-at-a-time.js';

// How each tone is drawn on its button: the number, the shape of the tone mark, and a word for it.
const TONES = [[1, 'ˉ', 'high'], [2, 'ˊ', 'rising'], [3, 'ˇ', 'low'], [4, 'ˋ', 'falling'], [5, '·', 'light']];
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

  const hear = (slow = false) => q && speak(q.word.hanzi, { slow });

  async function load() {
    const avoid = lastWord ? '&avoid=' + encodeURIComponent(lastWord) : '';
    state = practising
      ? await api('GET', '/tones/practice?' + (practisePair ? 'pair=' + encodeURIComponent(practisePair) : '') + avoid)
      : await api('GET', '/tones/next?' + avoid);
    q = state.question;
    introduced = !q?.isNew;
    picked = [];
    result = null;
    draw();
    if (q && introduced && ctx.isCurrent()) hear(); // the sound is the question
  }

  function start() {
    introduced = true;
    draw();
    hear();
  }

  // A double press on the second tone must not send the answer twice.
  const saving = oneAtATime();
  const submit = () => saving.run(async () => {
    const heard = picked.join('+');
    try {
      result = await api('POST', '/tones/answer', {
        pair: q.pair, heard, written: q.word.written, word: q.word.hanzi, reps: q.reps, practice: q.practice,
      });
      result.heard = heard;
      if (!q.practice) state.doneToday += 1; // the line of counts above the card
    } catch (e) {
      if (e.status === 409) { await load(); return; } // answered already (another tab): just move on
      toast(e.message);
      picked = [];
    }
    lastWord = q.word.hanzi;
    draw();
  });

  function pick(tone) {
    if (!q || !introduced || result || saving.busy) return;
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

  function draw() {
    const counts = h('div', { class: 'counts' },
      h('span', {}, h('b', {}, state.due), ' to hear now'),
      h('span', {}, h('b', {}, state.fresh), ` new ${state.fresh === 1 ? 'pair' : 'pairs'} today`),
      h('span', {}, h('b', {}, state.doneToday), ' answered today'));
    const heading = [h('h1', {}, 'Tones'), counts];
    if (!canSpeak()) {
      fill(ctx.page, heading, h('p', {}, 'This browser can’t read Chinese aloud. Try Safari or Chrome.'));
      return;
    }
    if (!q) {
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
    if (e.repeat || !q) return; // a held key acts once
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      if (!introduced) start(); else if (result) load(); else hear();
    } else if (e.key === 's') hear(true);
    else if (e.key === 'Backspace' && !result && picked.length === 1) { picked = []; draw(); }
    else if (/^[1-5]$/.test(e.key)) pick(Number(e.key));
  });

  await load();
}
