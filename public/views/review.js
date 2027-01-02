// The Review page: shows the next due card, lets you flip and grade it, and repeats.
// It keeps a little state in local variables (which card, flipped or not, …) and redraws the whole
// page from that state with render() whenever something changes. That is simpler to reason about
// than patching individual elements: the page always matches the variables.
import { h, fill } from '../ui/dom.js';
import { api, apiOrNull } from '../ui/api.js';
import { session, toast, problem, zh, kbd, fmtDue, directionLabel, recall, remember, reviewScope, plural } from '../ui/common.js';
import { treeView } from '../ui/tree.js';
import { openCardPanel } from '../ui/panel.js';
import { speak, speakButton } from '../ui/speak.js';
import { REVIEW_SHOWS } from '../shared/limits.js';
import { exampleList } from '../ui/examples.js';
import { grammarBox } from '../ui/grammar.js';
import { compareBox } from '../ui/compare.js';
import { applyRoles, treeWithRoles } from '../shared/tree-roles.js';
import { checkTyped, compareTyped, HAN, MARKS_EXPLAINED } from '../shared/pinyin.js';
import { reviewKeyAction, suggestedGrade, waitingNote, deckChangeAction, sameCardAsLeft, faceOf, scopeChanged } from '../shared/review-logic.js';
import { latestOnly } from '../shared/latest-only.js';
import { oneAtATime } from '../shared/one-at-a-time.js';
import { isSubmitEnter, keyOf } from '../shared/keys.js';
import { whenClockReaches, soonest } from '../shared/when.js';
import { newTreeState } from '../shared/tree-depth.js';
import { AUTO_TRANSLATED } from '../shared/messages.js';

const GRADE_NAMES = { 1: 'Again', 2: 'Hard', 3: 'Good', 4: 'Easy' };

// Where you were on the card, kept while you visit another page. reviewView() runs afresh every
// time the Review page is opened, so its own variables start empty; this one lives outside it and
// survives. It is only in the page's memory: reloading the browser tab forgets it.
let left = null;

export async function reviewView(ctx) {
  const { page } = ctx;
  let mode = recall('mode') === 'type' ? 'type' : 'flip'; // flip and self-grade, or type the answer
  let scope = reviewScope.get();                          // 0 = all cards, otherwise a tag id
  let scopeName = reviewScope.name();                     // that tag's name, sent with it: see reviewScope in ui/common.js
  let tags = [];
  let card = null, counts = null, nextDue = null;
  let dayEnds = 0;        // when today ends (04:00 tomorrow): new cards can come then
  let stopWaiting = () => {}; // ends the "done" screen's wait for the next card (see renderDone)
  let elsewhere = 0;      // while reviewing one tag: cards that could be studied now outside it
  let listProblem = null; // set when today's list words could not be added (server.js, topUp)
  let flipped = false;   // is the answer side showing?
  let verdict = null;    // result of checking a typed answer: 'ok' | 'near' | 'sound' | 'no' | null
  let typedParts = null; // what was typed, cut into pieces marked right or wrong, to show beside the answer
  let draft = '';        // what is in the answer box, not yet checked
  let mixup = null;      // the word you gave instead, when a wrong typed answer was really another word
  let tree = null;       // the breakdown, once "Break down" was pressed
  let started = 0;       // when this card was shown, to record how long the answer took
  const saving = oneAtATime(); // an answer or an undo is being saved: a second press must not act a second time
  const beginTree = latestOnly(); // a breakdown that arrives after the card has changed is dropped
  const beginLoad = latestOnly(); // the same for the next card, when another was asked for meanwhile
  let treeState = null;  // how far this card's breakdown is opened; kept while the card stays on screen
  // "How this sentence works" for this card. The box is made once per card, not on every redraw,
  // because making it asks the server (and, the first time, the AI). `roles` is what each word
  // does in the sentence, once known; it replaces the dictionary meanings in the tree.
  let grammar = null, roles = null;

  // ---------- actions ----------
  /** Notes where you are on this card, for coming back to it from another page (see `left` above). */
  function keepPlace() {
    left = !card ? null : {
      cardId: card.id, reps: card.reps, face: faceOf(card),
      flipped, verdict, typedParts, draft, mixup, treeState, treeOpen: Boolean(tree),
      spent: Date.now() - started, // time on the card so far; the time spent elsewhere is not counted
    };
  }

  /**
   * Takes over what the server says about the queue (it comes with the next card, and again when
   * the deck changes): the counts, when the next card is due, and the tags with the one in force.
   */
  function takeNumbers(r) {
    counts = r.counts;
    nextDue = r.nextDue;
    dayEnds = r.dayEnds;
    listProblem = r.listProblem;
    elsewhere = r.elsewhere;
    tags = r.tags;
    // The server answers with tag = null if that tag no longer exists (deleted here in the panel, or
    // in another tab). The remembered choice is then dropped at once: left in place, it would later
    // point at whichever new tag is given the same id.
    // The same when the tag's number now belongs to another tag: the server compares the name.
    const now = r.tag || 0;
    const name = tags.find((t) => t.id === now)?.name || ''; // also learns the name, if the tag was chosen without one
    // written down only when the answer differs from what this page asked for (see scopeChanged: two tabs must not overwrite each other)
    if (scopeChanged({ id: scope, name: scopeName }, { id: now, name })) reviewScope.set(now, name);
    scope = now;
    scopeName = name;
  }

  /** `resume` true: this is the page being opened, so pick up the card you left if it is still the next one. */
  async function load({ resume = false } = {}) {
    // Switching tag twice in a row starts two of these. Only the newer one may draw: if the older
    // answer came back last, it would show a card of the tag you had just switched away from.
    const stillLatest = beginLoad();
    const r = await api('GET', '/review/next' + reviewScope.query(scope, scopeName));
    if (!stillLatest()) return;
    // Any breakdown requested before this point was for the card we are leaving, including one
    // asked for while the line above was waiting. Cancelling here, after the wait, covers every
    // way of changing card: grading, undo and switching tag.
    beginTree();
    takeNumbers(r);
    card = r.card;
    flipped = false;
    verdict = null;
    typedParts = null;
    draft = '';
    mixup = null;
    tree = null;
    grammar = null;
    roles = null;
    treeState = newTreeState(session.settings.breakdownDepth);
    started = Date.now();
    if (resume && sameCardAsLeft(left, card)) {
      ({ flipped, verdict, typedParts, draft, mixup, treeState } = left);
      started = Date.now() - left.spent;
      const reopen = left.treeOpen;
      render();
      if (reopen) await toggleTree();
      return; // no sound: you have already heard or seen this card
    }
    render();
    if (card?.direction === 'listen' && ctx.isCurrent()) speak(card.hanzi, { auto: true }); // the sound is the question (not if you have left the page)
  }

  function flip() {
    flipped = true;
    render();
    if (session.settings.autoSpeak) speak(card.hanzi, { auto: true });
  }

  async function grade(rating) {
    if (!card || !flipped) return;
    await saving.run(async () => {
      // `reps` tells the server which version of the card we saw. It answers 409 if the card was
      // answered since (a double press, another tab), and 404 if the card was deleted there. Either way
      // there is nothing to save, just move on.
      const answered = card.direction === 'listen' ? 'type' : mode; // listening cards are always typed
      const answer = { cardId: card.id, rating, mode: answered, durationMs: Date.now() - started, reps: card.reps };
      try { await api('POST', '/review/answer', answer); } catch (e) {
        if (e.status === 404) problem(e.message); // say it: you graded a card, and it is gone
        else if (e.status !== 409) throw e;
      }
      await load();
    });
  }

  // The same guard as grade(): without it, a double press would take back two answers.
  const undo = () => saving.run(async () => {
    const r = await api('POST', '/review/undo');
    if (!r.cardId) { toast('Nothing to undo'); return; }
    toast('Undid the last answer');
    await load();
  });

  const checking = oneAtATime(); // a typed answer is being checked: a second Enter must not check it again
  const checkAnswer = (typed) => checking.run(async () => {
    const shown = card;
    let result = checkTyped(typed, card), parts = result ? compareTyped(typed, card) : null;
    // By ear, 她 and 他 are the same word: other characters with the card's sound are a spelling to
    // learn, not something you misheard. Only the server has the dictionary, so it is asked, and
    // the answer is shown once it has said (a few thousandths of a second). If it cannot be
    // reached, the answer stays "Not quite".
    if (result === 'no' && card.direction === 'listen' && HAN.test(typed)) {
      const same = await api('POST', '/review/sound', { noteId: card.note_id, typed }).then((r) => r.same === true, () => false);
      if (card !== shown || flipped) return; // you moved on, or flipped the card, while it was asked
      // the characters that differ are the right sound: marked like a syllable with the wrong tone, not crossed out
      if (same) { result = 'sound'; parts = parts.map((p) => (p.mark === 'wrong' ? { ...p, mark: 'tone' } : p)); }
    }
    verdict = result;
    typedParts = parts;
    flip();
    if (verdict !== 'no' && verdict !== 'sound') return;
    // Wrong: was it another word? The server looks, and remembers the pair if so (lib/similar.js).
    // The answer is already on screen; the word arrives a moment later and is added to it.
    api('POST', '/review/mixup', { noteId: shown.note_id, typed }).then((r) => {
      if (!r.mixup || card !== shown) return; // nothing found, or you have moved on to the next card
      mixup = r.mixup;
      render();
    }).catch(console.error); // the review goes on without it
  });

  function toggleMode() {
    mode = mode === 'type' ? 'flip' : 'type';
    remember('mode', mode);
    render();
  }

  async function toggleTree() {
    if (saving.busy) return; // an answer is being saved: the card on screen is about to be replaced
    const stillLatest = beginTree();
    if (tree) { tree = null; render(); return; }
    const loaded = (await api('GET', '/notes/' + card.note_id)).tree;
    if (!stillLatest()) return;
    tree = loaded;
    applyRoles(tree, roles);
    grammar ||= explain();
    render();
  }

  /** The "How this sentence works" box for the card on screen. Its word roles go into the tree when they arrive. */
  function explain() {
    const shown = card, text = card.hanzi;
    const outdated = () => card !== shown || card.hanzi !== text; // the card changed, or its Chinese was edited
    return grammarBox(text, {
      onWords: async (words) => {
        if (outdated()) return;
        roles = words;
        if (!tree) return;
        const fitted = await treeWithRoles(tree, roles, async () => (await api('GET', '/notes/' + shown.note_id)).tree);
        if (outdated() || !tree || !fitted) return;
        tree = fitted;
        render();
      },
    });
  }

  /** Review only this tag from now on (0: all cards). */
  function chooseScope(tagId) {
    scope = tagId;
    scopeName = tags.find((t) => t.id === scope)?.name || '';
    reviewScope.set(scope, scopeName);
    load();
  }

  const starting = oneAtATime(); // a double click must not ask twice: the second answer would be "0 added"
  const addStarter = () => starting.run(async () => {
    const r = await api('POST', '/starter');
    session.deckSize += r.added;
    toast(`Added ${r.added} example cards`);
    ctx.hint('review');
    await load();
  });

  /**
   * A card was added, edited or deleted in the side panel while reviewing.
   * deckChangeAction (shared/review-logic.js) decides what to do; this function carries it out.
   */
  async function deckChanged() {
    const shown = card;
    let numbers = null, data = null;
    if (shown) {
      numbers = await api('GET', '/review/counts' + reviewScope.query(scope, scopeName));
      data = await apiOrNull('/notes/' + shown.note_id); // null: the card on screen is the one that was deleted
    }
    const action = deckChangeAction({ shown, current: card, busy: saving.busy, noteFound: Boolean(data) });
    if (action === 'ignore') return;
    if (action === 'reload') { await load(); return; }
    takeNumbers(numbers);
    const { hanzi, pinyin, english, notes, needs_check } = data.note;
    const retexted = hanzi !== card.hanzi;
    // the examples too: sentences the AI just wrote in the side panel, or a longer card just added there that contains this word
    Object.assign(card, { hanzi, pinyin, english, notes, needs_check, examples: data.examples.slice(0, REVIEW_SHOWS) });
    // The Chinese itself was edited: the explanation and the word roles on screen describe the old
    // sentence, so they are dropped and the explanation is asked for again, for the new one.
    if (retexted) { roles = null; grammar = tree ? explain() : null; }
    if (tree) { tree = data.tree; applyRoles(tree, roles); } // a part you just added is now drawn as "already in your cards"
    render();
  }

  // ---------- drawing ----------
  /** The menu that switches between all cards and one tag. Nothing is drawn until a tag exists. */
  function scopePicker() {
    if (!tags.length) return null;
    return h('select', { class: 'scope', title: 'Review all cards, or only one tag', 'aria-label': 'Review all cards, or only one tag', onchange: (e) => chooseScope(Number(e.target.value)) },
      h('option', { value: 0, selected: !scope }, 'All cards'),
      tags.map((t) => h('option', { value: t.id, selected: t.id === scope }, `${t.name} (${t.count})`)));
  }

  function render() {
    keepPlace(); // every change of state ends in a redraw, so this is the one place that needs it
    stopWaiting(); // whatever is drawn next, the "done" screen's wait is over (it starts a new one if it is drawn again)
    if (!card && !session.deckSize) return renderWelcome();
    if (!card) return renderDone();
    renderCard();
  }

  /** Empty deck: a first-time user. */
  function renderWelcome() {
    ctx.onKey(null);
    ctx.hint(null);
    fill(page, h('div', { class: 'welcome' },
      h('div', { class: 'zh', lang: 'zh-Hans' }, '你好'),
      h('p', {}, 'Welcome to Mandarinmaxxing!'),
      h('ul', {},
        h('li', {}, h('b', {}, 'Review. '), 'Cards come back just before you’d forget them.'),
        h('li', {}, h('b', {}, 'Break down words. '), 'See the characters and components each word is built from.'),
        h('li', {}, h('b', {}, 'Discover new words. '), 'Add an HSK word list, or get suggestions that reuse the characters you know.')),
      h('div', { class: 'row centered' },
        h('button', { class: 'btn primary', onclick: addStarter }, `Start with ${session.starterCount} example cards`),
        h('a', { class: 'btn', href: '#/add' }, 'Add my own first card')),
      h('p', { class: 'muted small mt16' },
        'You can edit or delete the examples later.')));
  }

  /** Nothing to study right now. */
  function renderDone() {
    ctx.onKey((e) => { if (keyOf(e) === 'u' && !e.repeat && e.target.tagName !== 'SELECT') undo(); });
    // This screen says "Next card in 3 h", and would still say so the next morning. So it looks again when
    // that card is due, and when the day ends (new cards come then), whichever is first.
    stopWaiting = whenClockReaches(soonest([nextDue, dayEnds]), ctx.isCurrent, () => load());
    const scopeName = tags.find((t) => t.id === scope)?.name;
    let headline = 'Nothing is due.';
    if (scope) headline = `Nothing is due in “${scopeName}”.`;
    else if (counts.doneToday) headline = `Done for now — ${plural(counts.doneToday, 'review')} today.`;
    fill(page, h('div', { class: 'done' },
      h('div', { class: 'zh', lang: 'zh-Hans' }, '完成'),
      h('p', {}, headline),
      scope ? h('p', {}, scopePicker()) : null, // so you can switch back to all cards
      // the tag is remembered between visits, so without this line "nothing is due" could hide a full queue
      scope && elsewhere ? h('p', {}, `${plural(elsewhere, 'card')} ${elsewhere === 1 ? 'is' : 'are'} waiting outside this tag. `,
        h('button', { class: 'btn primary', onclick: () => chooseScope(0) }, 'Review all cards')) : null,
      h('p', { class: 'muted small' }, nextDue ? `Next card ${fmtDue(nextDue)}. ` : '', waitingNote(counts)),
      listProblem ? h('p', { class: 'problem small' }, listProblem) : null,
      h('div', { class: 'row centered' },
        h('a', { class: 'btn', href: '#/add' }, 'Add a phrase'),
        h('a', { class: 'btn', href: '#/discover' }, 'Discover'),
        // the last answer can be taken back here too: "Again" pressed by mistake on the last card brings you to this screen
        h('button', { class: 'btn quiet', onclick: undo }, 'Undo', kbd('u')))));
  }

  function renderCard() {
    const zh2en = card.direction === 'zh2en';
    const listen = card.direction === 'listen';
    // A listening card always has the box to type in: writing down what you heard is the exercise.
    // Enter on an empty box still shows the answer, for when you only want to listen and recall.
    const typing = (mode === 'type' || listen) && !flipped;
    const suggested = suggestedGrade(verdict);

    // The two faces. Before flipping, a Chinese question hides pinyin and tone colours unless the
    // "show pinyin on the question side" setting is on; otherwise they would give the answer away.
    const reveal = flipped || session.settings.showPinyinOnFront;
    const size = 'big' + ([...card.hanzi].length > 7 ? ' long' : '');
    const chinese = (shown) => zh(card.hanzi, card.pinyin, { cls: size, showPinyin: shown, color: shown });
    const english = () => h('div', { class: 'en' + (card.english.length > 60 ? ' long' : '') }, card.english);
    const heard = () => h('div', { class: 'listen' },
      speakButton(card.hanzi, { label: 'Play', shortcut: flipped ? 'p' : '↑', cls: 'loud' }) || h('p', { class: 'problem small' }, 'This browser cannot play sound.'),
      flipped ? null : h('div', { class: 'hint' }, 'Type what you hear. ↑ plays it again, shift + ↑ plays it slowly.'));
    // A "what comes next" card of a text: the lines before it are the question.
    const cue = card.cue;
    const before = () => h('div', { class: 'cue' },
      h('div', { class: 'muted small' }, `${cue.title} · line ${cue.line} of ${cue.of}`),
      // after a refrain the same lines come before different verses: an earlier line says which place this is
      cue.since ? [zh(cue.since.hanzi, cue.since.pinyin, { cls: 'prev since', showPinyin: reveal, color: reveal }),
        cue.since.skipped ? h('div', { class: 'muted small', title: `${plural(cue.since.skipped, 'line')} left out here` }, '⋯') : null] : null,
      cue.before.map((l) => zh(l.hanzi, l.pinyin, { cls: 'prev', showPinyin: reveal, color: reveal })),
      h('div', { class: 'ask' }, cue.before.length ? 'What comes next?' : 'How does it begin?'));
    let question = zh2en ? chinese(reveal) : english();
    if (listen) question = heard();
    if (card.direction === 'next') question = cue ? before() : h('div', { class: 'ask' }, 'What comes next?');
    const answer = !flipped ? null : [
      h('hr'),
      zh2en ? english() : chinese(true),
      listen || card.direction === 'next' ? english() : null, // the two kinds whose question shows no meaning
      listen ? null : speakButton(card.hanzi, { shortcut: 'p' }),
      card.notes && h('div', { class: 'muted small' }, card.notes),
      card.needs_check ? h('div', { class: 'chip flag' }, AUTO_TRANSLATED) : null,
    ];

    const input = !typing ? null : h('input', {
      type: 'text', 'aria-label': 'Your answer', autocomplete: 'off', autocapitalize: 'off', spellcheck: false, autofocus: true,
      value: draft, oninput: (e) => { draft = e.target.value; keepPlace(); },
      placeholder: zh2en ? 'Type the pinyin (ni3 hao3 or nǐ hǎo), then Enter'
        : listen ? 'Pinyin with tones (ni3 hao3 or nǐ hǎo) or characters, then Enter'
          : 'Type pinyin or characters, then Enter',
      onkeydown: (e) => {
        if (e.key === 'Escape') return; // not text: it goes on to close the side panel, as anywhere else (app.js)
        e.stopPropagation(); // keys typed here are text, not shortcuts
        if (listen && e.key === 'ArrowUp') { e.preventDefault(); if (!e.repeat) speak(card.hanzi, { slow: e.shiftKey }); return; } // hear it again without leaving the box
        if (!isSubmitEnter(e)) return; // not the Enter that confirms characters on a Chinese keyboard
        e.preventDefault();
        checkAnswer(e.target.value);
      },
    });

    // Words it is easy to take this one for. The one you just typed comes first, even with the
    // setting off: that is feedback on your answer, like the colours on what you typed.
    const confusable = !flipped ? [] : [...(mixup ? [{ ...mixup, times: 1, why: 'you just gave this one' }] : []),
      ...card.lookalikes.filter((l) => l.word !== mixup?.word)];

    const verdictText = { ok: 'Correct.', near: 'Right syllables, but check the tones.', sound: 'Sounds the same, but it’s written differently.', no: 'Not quite.' }[verdict];
    const gradeButton = (g) => h('button', { class: 'btn' + (g === suggested ? ' suggested' : ''), onclick: () => grade(g) },
      h('b', {}, GRADE_NAMES[g], kbd(g)),
      h('span', {}, card.intervals[g])); // when the card would come back, e.g. "10m" or "4d"

    fill(page,
      h('div', { class: 'counts' },
        h('span', {}, h('b', {}, counts.new), ' new'),
        h('span', {}, h('b', {}, counts.learning), ' learning'),
        h('span', {}, h('b', {}, counts.review), ' to review'),
        h('span', {}, directionLabel(card.direction)),
        scopePicker()),
      h('div', { class: 'card', onclick: () => { if (!flipped && !typing) flip(); } },
        question,
        answer,
        !flipped && !typing ? h('div', { class: 'hint' }, 'Recall it, then press space') : null),
      typing ? h('div', { class: 'typed' }, input) : null,
      // What you typed, under the answer, so the two can be compared. Each syllable or character
      // is marked: green right, amber and dotted right sound but wrong tone, red and crossed out
      // wrong or one too many, a red "_" where one was left out. Never by colour alone.
      flipped && verdict ? h('div', { class: 'typed-back center mt12' },
        h('div', { title: MARKS_EXPLAINED }, typedParts.map((part) => h('span', { class: 'part ' + (part.mark || '') }, part.text))),
        h('div', { class: `verdict ${verdict}` }, verdictText)) : null,
      flipped ? h('div', { class: 'grades' }, [1, 2, 3, 4].map(gradeButton)) : null,
      confusable.length ? compareBox(card, confusable) : null,
      h('div', { class: 'row spread under' },
        h('div', { class: 'row' },
          listen ? null : h('button', { class: 'btn quiet', onclick: toggleMode }, `Typing mode: ${mode === 'type' ? 'on' : 'off'}`, kbd('t')),
          h('button', { class: 'btn quiet', onclick: undo }, 'Undo', kbd('u'))),
        flipped ? h('div', { class: 'row' },
          h('button', { class: 'btn quiet', onclick: toggleTree }, tree ? 'Hide breakdown' : 'Break down', kbd('b')),
          h('button', { class: 'btn quiet', onclick: () => openCardPanel(card.note_id, { focus: true }) }, 'Edit')) : null),
      flipped && card.examples.length ? [h('h2', {}, 'In context'), exampleList(card.examples)] : null,
      tree ? [treeView(tree, treeState), grammar] : null);
    input?.focus();

    ctx.onKey((e) => {
      const inTextBox = ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName); // a menu takes letters and arrows too
      if ((e.key === ' ' || e.key === 'Enter') && !inTextBox) e.preventDefault(); // stop space from scrolling the page
      const action = reviewKeyAction({ key: keyOf(e), repeat: e.repeat, typing: inTextBox }, { flipped, suggested, listen: card?.direction === 'listen' });
      if (!action) return;
      if (action.do === 'flip') flip();
      else if (action.do === 'grade') grade(action.rating);
      else if (action.do === 'undo') undo();
      else if (action.do === 'mode') { e.preventDefault(); toggleMode(); } // the answer box gets the cursor at once, and would get the "t" too
      else if (action.do === 'tree') toggleTree();
      else if (action.do === 'speak') speak(card.hanzi);
    });
  }

  ctx.onDeckChanged(deckChanged);
  // "Review" clicked in the top bar while the "done" screen is showing: look again. (Not while a card is
  // on screen: another one that has come due meanwhile would take its place, and what you typed would be lost.)
  ctx.onSamePage(() => { if (!card) load(); });
  await load({ resume: true });
}
