// Browser code that needs no browser (public/shared/), plus a check that page files import correctly.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder

test('a held key never acts, so holding space cannot grade an unseen card', async () => {
  const { reviewKeyAction } = await import('../public/shared/review-logic.js');
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: false }), { do: 'flip' });
  assert.equal(reviewKeyAction({ key: ' ', repeat: true }, { flipped: true }), null);      // auto-repeat after the flip
  assert.equal(reviewKeyAction({ key: '3', repeat: true }, { flipped: true }), null);
  assert.equal(reviewKeyAction({ key: 'Enter', repeat: true }, { flipped: true, suggested: 3 }), null);
  assert.equal(reviewKeyAction({ key: '3', typing: true }, { flipped: true }), null);      // typing in a text box
  assert.equal(reviewKeyAction({ key: '3' }, { flipped: false }), null);                   // cannot grade before flipping
  assert.deepEqual(reviewKeyAction({ key: '3' }, { flipped: true }), { do: 'grade', rating: 3 });
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: true, suggested: 1 }), { do: 'grade', rating: 1 });
  assert.deepEqual(reviewKeyAction({ key: ' ' }, { flipped: true }), { do: 'grade', rating: 3 });
  assert.equal(reviewKeyAction({ key: 'p' }, { flipped: false }), null);                   // hearing it would give the answer away
  assert.deepEqual(reviewKeyAction({ key: 'p' }, { flipped: true }), { do: 'speak' });
});

test('suggested grade, the done-screen note, and "latest wins"', async () => {
  const { suggestedGrade, waitingNote } = await import('../public/shared/review-logic.js');
  const { latestOnly } = await import('../public/shared/latest-only.js');
  assert.deepEqual(['ok', 'near', 'no', null].map(suggestedGrade), [3, 2, 1, 0]);

  assert.equal(waitingNote({ newTotal: 0, newHeld: 0, limitReached: true }), '');
  assert.match(waitingNote({ newTotal: 5, newHeld: 0, limitReached: true }), /^You’ve reached today’s limit, with 5 new cards still waiting\. You can change the limit in Settings\.$/);
  assert.match(waitingNote({ newTotal: 2, newHeld: 1, limitReached: false }), /^1 new card is coming tomorrow, since it’s too similar to one you’ve seen today\.$/);
  assert.equal(waitingNote({ newTotal: 2, newHeld: 0, limitReached: false }), ''); // they are simply next in line

  const begin = latestOnly();
  const first = begin();
  assert.equal(first(), true);
  const second = begin();                       // a newer job starts before the first has finished
  assert.deepEqual([first(), second()], [false, true]);
});

test('every import between page files points at a file and a name that exists', async () => {
  // The browser only reports a broken import when the page is opened. This catches it in `npm test`
  // by reading each page file and checking its import lines against what the target file exports.
  const { readFileSync, readdirSync, existsSync } = await import('node:fs');
  const root = new URL('../public/', import.meta.url);
  const files = ['app.js', ...['ui', 'views', 'shared'].flatMap((dir) => readdirSync(new URL(dir + '/', root)).map((f) => `${dir}/${f}`))];
  assert.ok(files.length >= 16);
  for (const file of files) {
    const source = readFileSync(new URL(file, root), 'utf8');
    for (const [, names, target] of source.matchAll(/^import \{([^}]+)\} from '([^']+)';$/gm)) {
      const url = new URL(target, new URL(file, root));
      assert.ok(existsSync(url), `${file} imports a missing file: ${target}`);
      const exported = readFileSync(url, 'utf8');
      for (const name of names.split(',').map((n) => n.trim()).filter(Boolean)) {
        const escaped = name.replace(/[$]/g, '\\$&'); // $ is a legal name in JavaScript but special in a pattern
        assert.match(exported, new RegExp(`export (async )?(function|const|let) ${escaped}(?![\\w$])`), `${file}: ${target} does not export ${name}`);
      }
    }
  }
});

test('the Enter that confirms characters on a Chinese keyboard does not save or submit', async () => {
  const { isSubmitEnter } = await import('../public/shared/keys.js');
  assert.equal(isSubmitEnter({ key: 'Enter' }), true);
  assert.equal(isSubmitEnter({ key: 'Enter', keyCode: 13 }), true);
  assert.equal(isSubmitEnter({ key: 'Enter', isComposing: true }), false, 'Chrome and Firefox mark it with isComposing');
  assert.equal(isSubmitEnter({ key: 'Enter', isComposing: false, keyCode: 229 }), false, 'Safari marks it only with keyCode 229');
  assert.equal(isSubmitEnter({ key: 'Enter', repeat: true }), false, 'a held key must not act twice');
  assert.equal(isSubmitEnter({ key: 'a' }), false);
});

test('Review after the deck changed in the side panel: reload, keep the card, or drop a stale answer', async () => {
  const { deckChangeAction } = await import('../public/shared/review-logic.js');
  const card = { id: 1 }, nextCard = { id: 2 };
  assert.equal(deckChangeAction({ shown: null, current: null }), 'reload', 'nothing was due: the new card may be showable');
  assert.equal(deckChangeAction({ shown: card, current: card }), 'update', 'same card still on screen: keep it, refresh around it');
  assert.equal(deckChangeAction({ shown: card, current: card, noteFound: false }), 'reload', 'the card on screen was deleted');
  assert.equal(deckChangeAction({ shown: card, current: nextCard }), 'ignore', 'you moved to another card while the data loaded');
  assert.equal(deckChangeAction({ shown: card, current: card, busy: true }), 'ignore', 'an answer is being saved');
  assert.equal(deckChangeAction({ shown: card, current: nextCard, noteFound: false }), 'ignore', 'moved on wins over deleted');
});

test('breakdown depth: the setting decides what opens, a click on one node overrides it', async () => {
  const { newTreeState, isOpen, toggle, setDepth } = await import('../public/shared/tree-depth.js');
  const part = { type: 'component', children: [{ type: 'component' }] };
  const char = { type: 'char', children: [part] };
  const word = { type: 'word', children: [char] };
  const leaf = { type: 'component', children: [] };
  const open = (state) => [isOpen(state, word, '0'), isOpen(state, char, '0.0'), isOpen(state, part, '0.0.0')];

  assert.deepEqual(open(newTreeState('words')), [false, false, false]);
  assert.deepEqual(open(newTreeState('chars')), [true, false, false]);
  assert.deepEqual(open(newTreeState('parts')), [true, true, true]);
  assert.deepEqual(open(newTreeState('nonsense')), [true, true, true], 'an unknown depth shows everything');
  assert.equal(isOpen(newTreeState('parts'), leaf, '0'), false, 'nothing to open');

  const state = newTreeState('words');
  toggle(state, word, '0');
  assert.deepEqual(open(state), [true, false, false], 'opening a word shows its characters, one layer only');
  toggle(state, char, '0.0');
  assert.deepEqual(open(state), [true, true, false]);
  toggle(state, word, '0');
  assert.equal(isOpen(state, word, '0'), false, 'closed again');
  setDepth(state, 'parts');
  assert.deepEqual(open(state), [true, true, true], 'choosing a depth for the whole tree forgets the clicks');
});

test('a busy button is always put back, also when the work fails', async () => {
  if (!globalThis.document) globalThis.document = { querySelector: () => null, addEventListener() {} }; // common.js expects a page
  const { withBusy } = await import('../public/ui/common.js');
  const button = { textContent: 'Draft with Claude', disabled: false };
  let during;
  const result = await withBusy(button, 'Asking Claude…', async () => { during = { ...button }; return 42; });
  assert.equal(result, 42);
  assert.deepEqual(during, { textContent: 'Asking Claude…', disabled: true });
  assert.deepEqual(button, { textContent: 'Draft with Claude', disabled: false });
  await assert.rejects(withBusy(button, 'Asking Claude…', async () => { throw new Error('network down'); }), /network down/);
  assert.deepEqual(button, { textContent: 'Draft with Claude', disabled: false });
});

test('feedback links open a GitHub issue with the questions, and say nothing about your cards', async () => {
  const { issueUrl, REPO } = await import('../public/shared/feedback.js');
  const bug = new URL(issueUrl('bug', { version: '1.2.3', node: '24.1.0', platform: 'macOS', browser: 'Firefox ' + 'x'.repeat(500) }));
  assert.equal(bug.origin + bug.pathname, REPO + '/issues/new');
  assert.equal(bug.searchParams.get('title'), 'Problem: ');
  const body = bug.searchParams.get('body');
  assert.match(body, /\*\*What happened\?\*\*[\s\S]*Mandarinmaxxing 1\.2\.3 · Node\.js 24\.1\.0 · macOS · browser: Firefox x+\n$/);
  assert.ok(body.length < 600, 'a long browser name is cut short');
  const idea = new URL(issueUrl('idea', { version: '1.2.3' })).searchParams;
  assert.equal(idea.get('title'), 'Idea: ');
  assert.ok(idea.get('body').includes('What would you like the app to do?') && !idea.get('body').includes('1.2.3'), 'an idea needs no versions');
  assert.ok(!new URL(issueUrl('bug')).searchParams.get('body').includes('---'), 'no versions known: no empty line of them');
});

test('coming back to the Review page: the place on the card is restored only for the very same card', async () => {
  const { sameCardAsLeft, faceOf } = await import('../public/shared/review-logic.js');
  const card = { id: 7, reps: 2, direction: 'zh2en', hanzi: '你好', pinyin: 'nǐ hǎo', english: 'hello' };
  const kept = { cardId: 7, reps: 2, face: faceOf(card), flipped: true };
  assert.equal(sameCardAsLeft(kept, card), true);
  assert.equal(sameCardAsLeft(kept, { ...card, id: 8 }), false, 'another card is next');
  assert.equal(sameCardAsLeft(kept, { ...card, reps: 3 }), false, 'it was answered meanwhile');
  assert.equal(sameCardAsLeft(kept, { ...card, english: 'hi' }), false, 'it was edited meanwhile');
  assert.equal(sameCardAsLeft(null, card), false, 'nothing was remembered');
  assert.equal(sameCardAsLeft(kept, null), false, 'nothing is due');
});

test('Escape on a Chinese keyboard\'s candidates is the keyboard\'s, not the app\'s', async () => {
  const { composing } = await import('../public/shared/keys.js');
  assert.equal(composing({ key: 'Escape', isComposing: true, keyCode: 27 }), true, 'Chrome and Firefox say so');
  assert.equal(composing({ key: 'Escape', isComposing: false, keyCode: 229 }), true, 'Safari only gives the code 229');
  assert.equal(composing({ key: 'Escape', isComposing: false, keyCode: 27 }), false, 'an ordinary Escape');
});

test('word roles go into the tree on screen, or into a freshly fetched one when they do not fit', async () => {
  const { treeWithRoles } = await import('../public/shared/tree-roles.js');
  const tree = (...words) => ({ type: 'phrase', children: words.map((text) => ({ text, gloss: 'dictionary' })) });
  const roles = [{ text: '我', role: 'who' }, { text: '很好', role: 'how I am' }];
  let asked = 0;
  const fits = tree('我', '很好');
  assert.equal(await treeWithRoles(fits, roles, async () => { asked++; }), fits);
  assert.equal(asked, 0, 'a tree that fits is not fetched again');
  assert.equal(fits.children[1].gloss, 'how I am');
  const recut = tree('我', '很好');
  assert.equal(await treeWithRoles(tree('我', '很', '好'), roles, async () => recut), recut, 'the server\'s tree, cut the AI\'s way');
  assert.equal(await treeWithRoles(tree('我', '很', '好'), roles, async () => tree('我', '很', '好')), null, 'still no fit: nothing changes');
  assert.equal(await treeWithRoles(tree('我', '很', '好'), roles, async () => undefined), null, 'the card is gone');
});

test('the remembered tag is written down again only when the server\'s answer differs from what was asked', async () => {
  const { scopeChanged } = await import('../public/shared/review-logic.js');
  const colours = { id: 3, name: 'colours' };
  assert.equal(scopeChanged(colours, { id: 3, name: 'colours' }), false, 'the usual answer: nothing to write, so another tab\'s choice is left alone');
  assert.equal(scopeChanged(colours, { id: 0, name: '' }), true, 'the tag is gone, or its number now belongs to another tag: forget it');
  assert.equal(scopeChanged(colours, { id: 3, name: 'colors' }), true, 'renamed elsewhere: keep the new name');
  assert.equal(scopeChanged({ id: 3, name: '' }, { id: 3, name: 'colours' }), true, 'chosen without a name: learn it');
  assert.equal(scopeChanged({ id: 0, name: '' }, { id: 0, name: '' }), false, 'all cards: nothing is remembered');
});

test('pages fill themselves through ui/dom.js, never with the browser\'s own replaceChildren()', async () => {
  // The browser's replaceChildren() writes the word "null" for a part that is null, and "a part or
  // nothing" is how the pages are written (`found ? box : null`). That put "null" in the side panel
  // once. fill() in ui/dom.js leaves such parts out, so it is the only place allowed to call it.
  const { readdirSync, readFileSync } = await import('node:fs');
  const root = new URL('../public/', import.meta.url);
  const files = readdirSync(root, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 30 && files.includes('ui/dom.js'), 'the page files were found');
  const calls = files.filter((f) => /\.replaceChildren\s*\(/.test(readFileSync(new URL(f, root), 'utf8')));
  assert.deepEqual(calls, ['ui/dom.js']);
  // and fill() does leave them out
  const { fill } = await import('../public/ui/dom.js');
  let got;
  fill({ replaceChildren: (...children) => { got = children; } }, 'a', null, [undefined, 'b', [false, 'c']], 0);
  assert.deepEqual(got, ['a', 'b', 'c', 0]);
});

test('every file of the page can be read as JavaScript', async () => {
  // The other tests load only the files they need, and a page file with a slip in it (a name declared
  // twice, a bracket left open) stops the whole page from loading in the browser. `node --check` reads
  // a file without running it, which is as far as a test without a browser can go, and is enough for that.
  const { execFileSync } = await import('node:child_process');
  const { readdirSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('../public/', import.meta.url));
  const files = readdirSync(root, { recursive: true }).filter((f) => f.endsWith('.js'));
  assert.ok(files.length > 30, 'the page files were found');
  for (const file of files) {
    try { execFileSync(process.execPath, ['--check', root + file], { stdio: 'pipe' }); } catch (e) { assert.fail(`${file}: ${String(e.stderr).split('\n').slice(0, 5).join(' ')}`); }
  }
});

test('a draft by the AI goes into the form; when the AI failed, the dictionary only fills an empty box', async () => {
  const { draftedBoxes } = await import('../public/shared/draft.js');
  const ai = { source: 'ai', pinyin: 'píngguǒ zhī', english: 'apple juice', literal: 'apple juice', note: 'also 苹果汁儿' };
  const dictionary = { source: 'dictionary', pinyin: 'píngguǒ zhī', english: 'apple · juice', literal: '', note: '', aiError: 'offline' };
  assert.deepEqual(draftedBoxes({ pinyin: 'mine', english: 'my words', notes: '' }, ai), { pinyin: 'píngguǒ zhī', english: 'apple juice (lit. apple juice)', notes: 'also 苹果汁儿' });
  assert.equal(draftedBoxes({ pinyin: '', english: '', notes: 'my note' }, ai).notes, 'my note');
  assert.deepEqual(draftedBoxes({ pinyin: 'ping2guo3 zhi1', english: 'my words', notes: 'my note' }, dictionary), { pinyin: 'ping2guo3 zhi1', english: 'my words', notes: 'my note' });
  // each box on its own: the one you typed in stays, the empty one is filled
  assert.deepEqual(draftedBoxes({ pinyin: '  ', english: 'my words', notes: '' }, dictionary), { pinyin: 'píngguǒ zhī', english: 'my words', notes: '' });
  assert.deepEqual(draftedBoxes({ pinyin: 'mine', english: '', notes: '' }, dictionary), { pinyin: 'mine', english: 'apple · juice', notes: '' });
});

test('the translations of a text outlive a change of the text, each with its own line', async () => {
  const { keptTranslations } = await import('../public/shared/kept-translations.js');
  const kept = keptTranslations(), texts = (...keys) => kept.forLines(keys).map((t) => t?.text ?? null);
  assert.deepEqual(texts('床前明月光'), [null]);
  kept.remember([{ key: '床前明月光', text: 'moonlight before my bed', mine: true }, { key: '疑是地上霜', text: 'frost on the ground', mine: false }, { key: '举头望明月', text: '', mine: false }]);
  assert.deepEqual(kept.forLines(['新的一行', '疑是地上霜', '床前明月光', '举头望明月']), [null, { text: 'frost on the ground', mine: false }, { text: 'moonlight before my bed', mine: true }, null], 'in any order, and with lines added');
  kept.remember([{ key: '新的一行', text: 'a new line', mine: true }]); // the next preview held other lines
  assert.deepEqual(texts('床前明月光', '新的一行'), ['moonlight before my bed', 'a new line'], 'a line that comes back still has its own');
  kept.remember([{ key: '床前明月光', text: '', mine: false }]);
  assert.deepEqual(texts('床前明月光'), [null], 'emptied by you: nothing to bring back');
  // a refrain: each time it occurs can be translated differently, and a new one takes the last
  kept.remember([{ key: '啊', text: 'oh', mine: true }, { key: '啊', text: 'alas', mine: true }]);
  assert.deepEqual(texts('啊', '别的', '啊', '啊'), ['oh', null, 'alas', 'alas']);
  // what else a line carries comes back with it: here the pinyin the AI read
  kept.remember([{ key: '银行', text: 'bank', mine: false, hanzi: '银行。', pinyin: 'yínháng.' }]);
  assert.deepEqual(kept.forLines(['银行']), [{ text: 'bank', mine: false, hanzi: '银行。', pinyin: 'yínháng.' }]);
});

test('a shortcut is the key and not the letter it types: Caps Lock changes nothing', async () => {
  const { keyOf } = await import('../public/shared/keys.js');
  const { reviewKeyAction } = await import('../public/shared/review-logic.js');
  assert.deepEqual(['U', 'u', 'B', '3', ' ', 'Enter', 'ArrowUp', 'Escape'].map((key) => keyOf({ key })), ['u', 'u', 'b', '3', ' ', 'Enter', 'ArrowUp', 'Escape']);
  // with Caps Lock on the browser reports "U", "T" and "B": before, those did nothing
  for (const [key, action] of [['U', 'undo'], ['T', 'mode'], ['B', 'tree'], ['P', 'speak']]) {
    assert.equal(reviewKeyAction({ key }, { flipped: true }), null, 'the logic itself still wants the small letter');
    assert.equal(reviewKeyAction({ key: keyOf({ key }) }, { flipped: true }).do, action, key);
  }
});

test('waiting for a time of day goes by the clock, ends when the page is left, and acts once', async () => {
  const { whenClockReaches } = await import('../public/shared/when.js');
  const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });
  let clock = 1000, calls = 0;
  const options = { every: 5, now: () => clock };
  whenClockReaches(2000, () => true, () => calls++, options);
  await sleep(30);
  assert.equal(calls, 0, 'not before the clock says so, however long the timer has run');
  clock = 2000;
  await sleep(30);
  assert.equal(calls, 1, 'once the clock is there, and only once');
  // the page was left: nothing happens, though the time comes
  let alive = true, asked = 0;
  whenClockReaches(3000, () => { asked++; return alive; }, () => calls++, options);
  await sleep(20);
  alive = false;
  await sleep(20);
  const askedSoFar = asked;
  clock = 3000;
  await sleep(30);
  assert.deepEqual([calls, asked], [1, askedSoFar], 'and the looking itself has stopped');
  // what to wait for: the earliest time still to come. One that is past or missing is not waited for.
  const { soonest } = await import('../public/shared/when.js');
  assert.deepEqual([soonest([500, 900], 100), soonest([50, 900], 100), soonest([null, 900], 100), soonest([50, null], 100), soonest([100], 100)], [500, 900, 900, Infinity, Infinity]);
  // given up by hand
  const stop = whenClockReaches(4000, () => true, () => calls++, options);
  stop();
  clock = 4000;
  await sleep(30);
  assert.equal(calls, 1);
});

test('no answer from the server at all: the page says the app is not running, and how to open it again', async () => {
  const { api, whenTheAppAnswers } = await import('../public/ui/api.js');
  const { APP_STOPPED } = await import('../public/shared/messages.js');
  const real = globalThis.fetch;
  let answers = 0;
  whenTheAppAnswers(() => answers++);
  try {
    globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); }; // what a browser does when nothing listens
    const error = await api('GET', '/state').then(() => null, (e) => e);
    assert.deepEqual([error.message, error.stopped, error.status], [APP_STOPPED, true, undefined]);
    assert.equal(answers, 0, 'no answer yet: the message must stay');
    assert.match(APP_STOPPED, /isn’t running.*start\.command.*npm start.*reload/);
    // an answer that refuses is still the server's own explanation
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Give the text a title.' }), { status: 400 });
    const refused = await api('POST', '/texts', {}).then(() => null, (e) => e);
    assert.deepEqual([refused.message, refused.status, refused.stopped], ['Give the text a title.', 400, undefined]);
    assert.equal(answers, 1, 'any answer, even a refusal, means the app is running again');
  } finally { globalThis.fetch = real; whenTheAppAnswers(() => {}); }
});

test('a message about something that went wrong is shown to stay: only what was done fades by itself', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const files = ['app.js', ...['ui', 'views'].flatMap((dir) => readdirSync(new URL(`../public/${dir}/`, import.meta.url)).map((f) => `${dir}/${f}`))];
  for (const file of files) {
    const source = readFileSync(new URL('../public/' + file, import.meta.url), 'utf8');
    // toast() fades after a moment. An error's text, or the reason something was not done, needs problem().
    for (const [call] of source.matchAll(/\btoast\((?:[^()]|\([^()]*\))*\)/g)) {
      assert.doesNotMatch(call, /\.message|aiError|\.reason\b|aiFailed|gone\(/, `${file}: ${call}`);
    }
  }
});

test('the Check page: a word that is gone is skipped, a list that is gone ends the check, anything else is said', async () => {
  const { judgeFailure } = await import('../public/shared/review-logic.js');
  const { gone } = await import('../public/shared/messages.js');
  const LIST = gone('word list');
  assert.equal(judgeFailure({ status: 409, message: 'You already have this card.' }, LIST), 'next');
  assert.equal(judgeFailure({ status: 404, message: 'That word is not on this list.' }, LIST), 'next');
  assert.equal(judgeFailure({ status: 404, message: LIST }, LIST), 'leave', 'before, every press showed this and the same word stayed');
  assert.equal(judgeFailure({ status: 500, message: 'Something went wrong.' }, LIST), 'say');
  assert.equal(judgeFailure({ stopped: true, message: 'The app isn’t running.' }, LIST), 'say');
  // and it is the sentence the server really uses
  const { judgeWord } = await import('../lib/wordlists.js');
  assert.throws(() => judgeWord(987654, 'x', true), (e) => judgeFailure(e, LIST) === 'leave');
});

test('a page with a menu at its side shows the group its address asks for, and the first one when it asks for none', async () => {
  const { groupOf } = await import('../public/ui/side-menu.js');
  const GROUPS = [['study', 'Studying'], ['look', 'Look']];
  assert.equal(groupOf(GROUPS, 'look'), 'look');      // #/settings/look
  assert.equal(groupOf(GROUPS, undefined), 'study');  // #/settings
  assert.equal(groupOf(GROUPS, 'Look'), 'study');     // the name on screen is not the name in the address
  assert.equal(groupOf(GROUPS, 'toString'), 'study'); // nor is anything every list happens to have
});
