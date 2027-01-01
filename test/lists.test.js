// The word lists you have (lib/wordlists.js): fetching one or adding one from a link, the daily feed,
// "More now", the check, and the two daily limits on new cards (lib/scheduler.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DAY, quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { fails, LINK_FILE, download, listNotes, state, withList, PUBLIC, OTHER, internet, file, moved, LINK, play, clean } from './list-helpers.js';
import { openDb, getSettings, setSettings, migrate, MIGRATIONS } from '../lib/db.js';
import { createNote, deleteNote, getNote } from '../lib/notes.js';
import { nextCard, answer, counts } from '../lib/scheduler.js';
import { playNetwork } from '../lib/link.js';
import { fetchList, removeList, updateList, feedLists, moreNow, checkWords, judgeWord, listLists, previewLink, addLink } from '../lib/wordlists.js';
import { checkLists } from '../lib/list-updates.js';
import { forgetSite } from '../lib/list-sources.js';

const db = openDb();

// ---------- a ready-made list ----------
test('a fetched list is stored most common first, without repeats or junk', async () => {
  await withList({}, () => {
    const words = db.prepare("SELECT hanzi FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all().map((w) => w.hanzi);
    // by the frequency rank in the reference data; 草莓 has none there, so it goes last
    assert.deepEqual(words, ['的', '我们', '苹果', '香蕉', '葡萄', '橘子', '西瓜', '草莓']);
    assert.equal(listNotes().length, 0); // fetching makes no cards by itself
    assert.deepEqual([state().total, state().cards, state().waiting], [8, 0, 8]);
  });
});

test('cards you already have get the list tag, and so does one you add by hand later', async () => {
  const mine = createNote({ hanzi: '苹果', english: 'apple' }, db);
  await withList({}, () => {
    assert.deepEqual(getNote(mine, db).tags, ['HSK 1']);
    assert.equal(state().cards, 1);
    const later = createNote({ hanzi: '西瓜！', english: 'watermelon', tags: ['fruit'] }, db);
    assert.deepEqual(getNote(later, db).tags, ['fruit', 'HSK 1']);
    assert.equal(state().cards, 2);
  });
});

test('the feed makes only as many cards as the day can use', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    assert.equal(feedLists(now, db), 2);
    assert.deepEqual(listNotes(), ['的', '我们']);       // the two most common, not all eight
    assert.equal(feedLists(now, db), 0);                // asking again changes nothing
    assert.equal(counts(now, db).new, 2);
    for (let i = 0; i < 2; i++) answer(nextCard(now, db).id, 4, { now });
    assert.equal(nextCard(now, db), null);              // today's two are done
    assert.equal(feedLists(now, db), 0);                // and no more arrive today
    // tomorrow the same two words still have new cards (the other directions), so no new word is needed yet
    assert.equal(feedLists(now + DAY, db), 0);
    setSettings({ listNewPerDay: 3 });
    assert.equal(feedLists(now + DAY, db), 1);
    assert.deepEqual(listNotes(), ['的', '我们', '苹果']);
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '的'").get().english, "of, 's"); // the list's meaning, as written
  });
});

test('list cards and your own cards have separate daily limits, unless you share one', async () => {
  await withList({ newPerDay: 1, listNewPerDay: 1 }, () => {
    const now = quietDay();
    createNote({ hanzi: '自己一', english: 'own one' }, db);
    createNote({ hanzi: '自己二', english: 'own two' }, db);
    feedLists(now, db);
    assert.equal(counts(now, db).new, 2);               // one of each
    const first = nextCard(now, db), second = (answer(first.id, 4, { now }), nextCard(now, db));
    assert.deepEqual([first.hanzi, second.hanzi].sort(), ['的', '自己一'].sort());
    answer(second.id, 4, { now });
    assert.equal(nextCard(now, db), null);
    assert.equal(counts(now, db).limitReached, true);

    // one shared limit: your own cards come first, and list words only fill what is left
    setSettings({ oneNewLimit: true, newPerDay: 2 });
    const next = now + DAY;
    assert.equal(feedLists(next, db), 0);
    assert.equal(counts(next, db).new, 2);
    setSettings({ newPerDay: 4 });
    assert.equal(feedLists(next, db), 1);               // 自己一, 自己二 and 的 still have new cards: room for one more word
    assert.equal(counts(next, db).new, 4);
  });
});

test('the lines of a text have a daily limit of their own too', async () => {
  const { createText, deleteText } = await import('../lib/texts.js');
  setSettings({ newPerDay: 1, textNewPerDay: 2, oneNewLimit: false });
  const own = createNote({ hanzi: '自己三', english: 'own three' }, db);
  const text = createText({ title: 'limit poem', lines: [{ hanzi: '床前明月光', english: 'a' }, { hanzi: '疑是地上霜', english: 'b' }, { hanzi: '举头望明月', english: 'c' }] }, db);
  try {
    const now = quietDay();
    assert.equal(counts(now, db).new, 3);               // one of your own and two lines
    const seen = [];
    for (let c = nextCard(now, db); c; c = nextCard(now, db)) { seen.push(c.hanzi); answer(c.id, 4, { now }); }
    assert.deepEqual(seen.sort(), ['自己三', '床前明月光', '疑是地上霜'].sort());
    assert.equal(counts(now, db).limitReached, true);
    setSettings({ oneNewLimit: true, newPerDay: 2 });   // one limit for everything
    assert.equal(counts(now + DAY, db).new, 2);
  } finally {
    deleteText(text.id ?? text, { cards: true }, db); deleteNote(own, db);
    setSettings({ newPerDay: 12, textNewPerDay: 6, oneNewLimit: false });
  }
});

test('"More now" adds ten words at most and makes room for them today', async () => {
  await withList({ listNewPerDay: 1 }, () => {
    const now = quietDay();
    feedLists(now, db);
    const { added } = moreNow('hsk-1', now, db);
    assert.equal(added, 7);                             // the list only had seven more
    assert.equal(counts(now, db).new, 8);
    assert.equal(moreNow('hsk-1', now, db).added, 0);
    assert.equal(counts(now + DAY, db).new, 1);         // the extra room was for that day only
  });
});

test('a paused list feeds nothing', async () => {
  await withList({}, () => {
    const now = quietDay();
    updateList('hsk-1', { paused: true }, db);
    assert.equal(feedLists(now, db), 0);
    assert.throws(() => updateList('hsk-1', { paused: 'yes' }, db), (e) => e.status === 400);
  });
});

test('with the check on, words you have probably met wait for it and the rest arrive as new cards', async () => {
  // 我们 and 苹果 appear inside a card; 西瓜 does not, but both its characters are in cards; the other five have unseen characters
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual([state().toCheck, state().assumedNew], [3, 5]);
    const first = checkWords('hsk-1', {}, db);
    assert.deepEqual(first.words.map((w) => w.hanzi), ['我们', '苹果', '西瓜']);   // inside a card first, then by how common
    assert.deepEqual([first.left, first.restLeft, first.rest], [3, 5, false]);
    // the optional second pass asks about the words taken to be new
    const rest = checkWords('hsk-1', { rest: true, limit: 2 }, db);
    assert.deepEqual([rest.words.map((w) => w.hanzi), rest.left, rest.rest], [['的', '香蕉'], 5, true]);
    assert.equal(judgeWord('hsk-1', '的', true, now, db, { rest: true }).left, 4);
    // the feed and "More now" hand out only the words the check does not ask about
    assert.equal(feedLists(now, db), 4);
    assert.deepEqual(listNotes(), ['的', '香蕉', '葡萄', '橘子', '草莓']);
    assert.equal(moreNow('hsk-1', now, db).added, 0);
    assert.deepEqual([state().toCheck, state().assumedNew], [3, 0]);
    // with the check switched off, the words it was holding back are handed out like the others
    updateList('hsk-1', { placement: false }, db);
    assert.equal(moreNow('hsk-1', now, db).added, 3);
  }, { placement: true, own: ['我们去吃苹果吧', '西边', '黄瓜'] });
});

test('what you have probably met is judged from your own cards, and afresh when the check is switched on', async () => {
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual([state().toCheck, state().assumedNew], [0, 8]);              // an empty deck: nothing to ask
    // a list card you have not studied yet says nothing about what you know …
    feedLists(now, db);
    createNote({ hanzi: '吃香蕉', english: 'to eat a banana' }, db);
    updateList('hsk-1', { placement: false }, db);
    updateList('hsk-1', { placement: true }, db);
    assert.equal(state().toCheck, 0);                                           // 香蕉 is a card already, so it is not waiting at all
    // … but a card of your own does
    for (const n of db.prepare("SELECT id FROM notes WHERE source = 'list'").all()) deleteNote(n.id, db);
    assert.equal(state().toCheck, 1);
    assert.deepEqual(checkWords('hsk-1', {}, db).words.map((w) => w.hanzi), ['香蕉']);
  }, { placement: true });
});

test('the check: a known word comes back in about three weeks, an unknown one is a new card', async () => {
  await withList({}, () => {
    const now = quietDay();
    assert.deepEqual(checkWords('hsk-1', { limit: 3 }, db).words.map((w) => w.hanzi), ['的', '我们', '苹果']);
    const before = counts(now, db).new;
    const knew = judgeWord('hsk-1', '的', true, now, db);
    const not = judgeWord('hsk-1', '我们', false, now, db);
    assert.equal(not.left, 1);
    const cards = (id) => getNote(id, db).cards;
    assert.deepEqual(cards(knew.noteId).map((c) => [c.state, Math.round((c.due - now) / DAY)]), [[2, 21], [2, 24], [2, 27]]);
    assert.ok(cards(not.noteId).every((c) => c.state === 0));
    assert.equal(counts(now, db).new, before + 1);      // only the unknown word is new: one new card of it today
    assert.throws(() => judgeWord('hsk-1', '的', true, now, db), (e) => e.status === 409);
    assert.throws(() => judgeWord('hsk-1', '没有', true, now, db), (e) => e.status === 404);
    // three weeks on the known word is asked like any review; "again" sends it to relearning
    const due = nextCard(now + 21 * DAY + 1000, db);
    assert.deepEqual([due.hanzi, due.direction], ['的', 'zh2en']);
    answer(due.id, 1, { now: now + 21 * DAY + 1000 });
    assert.equal(cards(knew.noteId)[0].state, 3);
    // undoing a verdict = deleting the card: the word waits again
    deleteNote(not.noteId, db);
    assert.equal(checkWords('hsk-1', { limit: 1 }, db).words[0].hanzi, '我们');
  }, { placement: true, own: ['的确', '我们好', '吃苹果'] });
});

test('a word you said you knew does not use up the limit of new cards when it comes back', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    const knew = ['的', '我们', '苹果'].map((w) => judgeWord('hsk-1', w, true, now, db, { rest: true }).noteId);
    const later = now + 21 * DAY + 1000;
    for (const id of knew) answer(getNote(id, db).cards[0].id, 3, { now: later });  // three ordinary reviews
    assert.equal(state().started7, 0);                  // and they are not "words started" either
    assert.equal(feedLists(later, db), 2);              // the day's two new words still arrive
    assert.deepEqual([counts(later, db).new, counts(later, db).limitReached], [2, false]);
  });
});

test('a review of a word that still has new cards does not make the list send a word in its place', async () => {
  await withList({ listNewPerDay: 2 }, () => {
    const now = quietDay();
    feedLists(now, db);
    for (let c = nextCard(now, db); c; c = nextCard(now, db)) answer(c.id, 4, { now });   // the first card of 的 and 我们
    const next = now + DAY;
    assert.equal(feedLists(next, db), 0);               // both words still have new cards: nothing more is needed
    // 的's first card comes due and is answered; its new cards are now held for the day
    const de = db.prepare("SELECT c.id FROM cards c JOIN notes n ON n.id = c.note_id WHERE n.hanzi = '的' AND c.state = 2").get().id;
    db.prepare('UPDATE cards SET due = ? WHERE id = ?').run(next, de);
    answer(de, 3, { now: next });
    assert.equal(counts(next, db).new, 1);              // only 我们 can show a new card today
    assert.equal(feedLists(next, db), 0);               // and no third word is sent to fill the gap
    assert.deepEqual(listNotes(), ['的', '我们']);
  });
});

test('progress: cards, solid words and a finish date', async () => {
  await withList({ listNewPerDay: 3 }, () => {
    const now = quietDay();
    judgeWord('hsk-1', '的', true, now, db);
    let s = listLists(now, db).lists[0].fetched;
    assert.deepEqual([s.cards, s.solid, s.waiting], [1, 0, 7]);        // claimed, not yet shown: not solid
    for (const c of getNote(db.prepare("SELECT id FROM notes WHERE hanzi = '的'").get().id, db).cards) answer(c.id, 3, { now: c.due });
    s = listLists(now + 30 * DAY, db).lists[0].fetched;
    assert.equal(s.solid, 1);
    // 7 waiting words x 3 cards each = 21 cards at 3 a day = 7 days
    assert.equal(Math.round((s.finish - (now + 30 * DAY)) / DAY), 7);
    updateList('hsk-1', { paused: true }, db);
    assert.equal(listLists(now, db).lists[0].fetched.finish, null);
  });
});

test('fetching the same list twice at once (a double click) stores it once', async () => {
  const both = await Promise.all([fetchList('hsk-1', { download }, db), fetchList('hsk-1', { download }, db)]);
  try { assert.deepEqual(both.map((l) => l.total), [8, 8]); } finally { removeList('hsk-1', db); }
});

test('the tag of a fetched list can be renamed but not deleted', async () => {
  const { listTags, renameTag, deleteTag } = await import('../lib/tags.js');
  await withList({ listNewPerDay: 2 }, () => {
    feedLists(quietDay(), db);
    const tag = listTags(db).find((t) => t.name === 'HSK 1').id;
    assert.throws(() => deleteTag(tag, db), (e) => e.status === 409 && /word list HSK 1/.test(e.message));
    renameTag(tag, 'exam words', db);
    assert.equal(state().tag, 'exam words');
    assert.throws(() => deleteTag(tag, db), (e) => e.status === 409);       // still the list's tag under its new name
  });
});

test('a list’s tag is its own: a ready-made list does not join a tag of yours or another list’s, and no tag can be renamed into a list’s', () => clean(async () => {
  const { listTags, renameTag } = await import('../lib/tags.js');
  const tagId = (name) => listTags(db).find((t) => t.name === name).id;
  const tagsOf = (id) => getNote(id, db).tags.map((t) => t.name ?? t);
  // a tag of yours called HSK 1, on a card that is not a word of the list: the list would mix its cards in with yours
  const mine = createNote({ hanzi: '房子', english: 'house', tags: ['HSK 1'] }, db);
  await fails(() => fetchList('hsk-1', { download }, db), 409, /^You already use the tag “HSK 1” for other cards\. Rename that tag on the Cards page, then add this list\.$/);
  assert.equal(state(), null, 'nothing was stored');
  renameTag(tagId('HSK 1'), 'home', db);
  createNote({ hanzi: '苹果', english: 'apple', tags: ['HSK 1'] }, db); // a word of the list: its card would carry the tag anyway
  await fetchList('hsk-1', { download }, db);
  assert.deepEqual([state().tag, tagsOf(mine)], ['HSK 1', ['home']]);
  // the tag of HSK 1 renamed to HSK 2, then the list HSK 2 added: two lists would share one tag
  renameTag(tagId('HSK 1'), 'HSK 2', db);
  await fails(() => fetchList('hsk-2', { download }, db), 409, /^The word list HSK 1 already uses the tag “HSK 2”\. Rename that tag on the Cards page, then add this list\.$/);
  assert.equal(state('hsk-2'), null);
  renameTag(tagId('HSK 2'), 'HSK 1', db);
  await fetchList('hsk-2', { download }, db);
  assert.deepEqual([state().tag, state('hsk-2').tag], ['HSK 1', 'HSK 2']);
  // a tag of yours renamed to the name of a list that has made no card yet, so that its tag does not exist so far
  await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n草莓,strawberry\n') }, db);
  assert.equal(listTags(db).some((t) => t.name === 'Class'), false);
  assert.throws(() => renameTag(tagId('home'), 'class', db), (e) => e.status === 409 && e.message === 'The word list Class uses that name for its cards. Choose another name.');
  assert.throws(() => renameTag(tagId('home'), 'hsk 2', db), (e) => e.status === 409);
  // a list's own tag can still be renamed, also to the same name in other capitals
  assert.equal(renameTag(tagId('HSK 1'), 'hsk 1', db).name, 'hsk 1');
  assert.equal(state().tag, 'hsk 1');
}));

test('removing a list keeps its cards and their tag', async () => {
  setSettings({ listNewPerDay: 2 });
  await fetchList('hsk-1', { download }, db);
  feedLists(quietDay(), db);
  removeList('hsk-1', db);
  assert.equal(state(), null);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM list_words').get().n, 0);
  const notes = db.prepare("SELECT id FROM notes WHERE source = 'list'").all();
  assert.equal(notes.length, 2);
  assert.ok(notes.every((n) => getNote(n.id, db).tags.includes('HSK 1')));
  notes.forEach((n) => deleteNote(n.id, db));
  await assert.rejects(fetchList('nope', { download }, db), (e) => e.status === 404);
});

// ---------- a list from a link ----------
test('the preview says what the list holds and stores nothing', () => clean(async () => {
  createNote({ hanzi: '的', english: 'my own wording' }, db);
  // a site you have not used: not even contacted until you say yes, and the refusal names the site for the page's question
  await assert.rejects(() => previewLink(LINK, { download: () => assert.fail('must not download') }, db), (e) => e.status === 409 && e.askTrust === 'lists.example');
  assert.deepEqual(getSettings(db).linkHosts, []);
  // a yes to a site that then gives nothing (a mistyped name, a web page) is not remembered
  await fails(() => previewLink(LINK, { trust: true, download: async () => { throw Object.assign(new Error('Couldn’t find lists.example. Check the link and your internet connection.'), { status: 502 }); } }, db), 502, /Couldn’t find lists\.example/);
  await fails(() => previewLink(LINK, { trust: ['lists.example'], download: play('<html>sign in</html>') }, db), 502, /web page/);
  assert.deepEqual(getSettings(db).linkHosts, []);
  const seen = await previewLink(`  ${LINK}#sheet `, { trust: ['lists.example'], download: play() }, db);
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example']); // it answered with a list: the yes is remembered, and the question does not come back
  // only a site that was really contacted is remembered, whatever else the request says yes to
  setSettings({ linkHosts: [] });
  await previewLink(LINK, { trust: ['lists.example', 'never-contacted.example'], download: play() }, db);
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example']);
  assert.deepEqual(seen.flagged.map((w) => [w.hanzi, w.guessed, w.pinyinReplaced]), [['你好', true, false], ['香蕉', false, true]]); // every word that gets something from the dictionary
  assert.equal(seen.url, LINK);
  // a row with a field too many reaches the preview, which says so above the words
  const crowded = await previewLink(LINK, { download: play('Word,Meaning\n苹果,apple\n打,to hit, to play\n') }, db);
  assert.deepEqual([seen.extra.count, crowded.extra], [0, { count: 1, rows: [3], separator: ',' }]);
  assert.deepEqual([seen.site, seen.from, seen.name, seen.already, seen.askSure], ['lists.example', null, 'my words', null, false]);
  assert.deepEqual(seen.counts, { rows: 7, words: 5, twice: 1, bad: 1, guessed: 1, pinyinReplaced: 1, have: 1 });
  assert.deepEqual(seen.sample.map((w) => [w.hanzi, w.have, w.guessed, w.pinyinReplaced]),
    [['葡萄', false, false, false], ['的', true, false, false], ['你好', false, true, false], ['香蕉', false, false, true], ['草莓', false, false, false]]);
  assert.equal(seen.notUsed.length, 2);
  assert.equal(seen.columns.word, '中文');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM word_lists').get().n, 0);
  // a name is suggested from the address, whatever the address looks like
  const nameOf = async (url) => (await previewLink(url, { download: play() }, db)).name;
  assert.equal(await nameOf('https://lists.example/100%.csv'), '100%');                    // a stray % is no reason to fail
  assert.equal(await nameOf('https://lists.example/%E4%B8%AD%E6%96%87_words.tsv'), '中文 words');
  assert.equal(await nameOf('https://lists.example/spreadsheets/d/e/2PACX/pub?gid=0&single=true&output=csv'), 'lists.example'); // "pub" names nothing
  assert.equal(await nameOf('https://lists.example/'), 'lists.example');
  // a redirect to another site is followed only with a yes to that site too; both are then remembered
  const passedOn = async (_url, _etag, _modified, mayGo) => {
    if (!mayGo('cdn.example')) throw Object.assign(new Error('This link redirects to cdn.example, which you haven’t allowed.'), { status: 409, askTrust: 'cdn.example' });
    return { text: LINK_FILE, etag: '', modified: '', from: 'https://cdn.example/x.csv', sites: ['lists.example', 'cdn.example'] };
  };
  await assert.rejects(() => previewLink(LINK, { download: passedOn }, db), (e) => e.status === 409 && e.askTrust === 'cdn.example');
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example']);
  assert.equal((await previewLink(LINK, { trust: ['cdn.example'], download: passedOn }, db)).from, 'cdn.example');
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example', 'cdn.example']);
  assert.equal((await previewLink(LINK, { download: passedOn }, db)).from, 'cdn.example'); // no question the next time
  // a site can be forgotten: the question comes back
  assert.deepEqual(forgetSite('cdn.example', db).sites, ['lists.example']);
  await assert.rejects(() => previewLink(LINK, { download: passedOn }, db), (e) => e.askTrust === 'cdn.example');
  // a redirect to another site is named
  // an address the app will not go to is refused before the download is even tried
  await fails(() => previewLink('http://lists.example/w.csv', { download: () => assert.fail('must not download') }, db), 400, /https/);
}));

test('adding asks once per site, and the list then behaves like a ready-made one', () => clean(async () => {
  const own = createNote({ hanzi: '的', english: 'my own wording' }, db);
  // a site you have not used: refused until you say so, and nothing is downloaded before that
  await fails(() => addLink(LINK, { name: 'Class', download: () => assert.fail('must not download') }, db), 409, /You haven’t allowed lists\.example yet/);
  assert.deepEqual(getSettings(db).linkHosts, []);
  setSettings({ linkHosts: ['lists.example'] }); // what saying yes at "Look" does
  await fails(() => addLink(LINK, { name: '  ', trust: true, download: play() }, db), 400, /name/);
  await fails(() => addLink(LINK, { name: 7, trust: true, download: play() }, db), 400, /name/);
  await fails(() => addLink(LINK, { name: 'hsk 1', trust: true, download: play() }, db), 409, /You already have a word list called/); // a ready-made list's name, fetched or not

  // a tag your own cards carry is not a name for a list: its cards would join your tag, and the tag could no longer be deleted
  const tagged = createNote({ hanzi: '动词', english: 'verb', tags: ['Verbs'] }, db);
  await fails(() => addLink(LINK, { name: 'verbs', trust: true, download: play() }, db), 409, /already use the tag “verbs”/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM word_lists').get().n, 0, 'refused, so nothing is stored');
  deleteNote(tagged.id ?? tagged, db);
  const added = await addLink(LINK, { name: '  Class\u200B  ', trust: true, download: play(LINK_FILE, { etag: '"v1"', modified: 'Mon' }) }, db);
  assert.equal(added.title, 'Class'); // the name as stored (tidied), for the page to say
  assert.match(added.id, /^link-[0-9a-f]{12}$/);
  assert.deepEqual([added.total, added.cards, added.waiting, added.tag], [5, 1, 4, 'Class']);
  assert.deepEqual(getSettings(db).linkHosts, ['lists.example']); // remembered
  const row = db.prepare('SELECT url, etag, modified, title FROM word_lists WHERE id = ?').get(added.id);
  assert.deepEqual({ ...row }, { url: LINK, etag: '"v1"', modified: 'Mon', title: 'Class' });
  // your own card got the tag and kept its wording
  assert.equal(getNote(own.id ?? own, db).english, 'my own wording');
  assert.ok(getNote(own.id ?? own, db).tags.some((t) => (t.name ?? t) === 'Class'));

  // on the page: among the lists, described by where it comes from
  const shown = listLists(Date.now(), db).lists.find((l) => l.id === added.id);
  assert.deepEqual([shown.title, shown.link, shown.source, shown.sourceUrl], ['Class', true, 'lists.example', LINK]);
  assert.equal(shown.fetched.total, 5);

  // the same address twice, and the same name twice
  await fails(() => addLink(LINK, { name: 'Other', download: play() }, db), 409, /You already have this list/);
  // the same address written another way is the same list: the part after # never reaches a server, and a bare ? asks nothing
  for (const same of [LINK + '#gid=0', LINK + '?', LINK + '?#x', LINK.replace('lists.example', 'LISTS.Example:443')]) {
    await fails(() => addLink(same, { name: 'Other', download: play() }, db), 409, /You already have this list/);
  }
  await fails(() => addLink('https://lists.example/second.csv', { name: 'class', download: play() }, db), 409, /You already have a word list called/);
  // a second list from the same site: no question this time
  const second = await addLink('https://lists.example/second.csv', { name: 'Second', download: play('Word,Meaning\n西瓜,watermelon\n') }, db);
  assert.equal(second.total, 1);
  assert.equal((await previewLink('https://lists.example/third.csv', { download: play() }, db)).counts.words, 5); // no question either
  assert.equal((await previewLink(LINK, { download: play() }, db)).already, added.id);
  // the name suggested for a new address is one nothing else has
  assert.equal((await previewLink('https://lists.example/class.csv', { download: play() }, db)).name, 'class 2');
  assert.equal((await previewLink('https://lists.example/Second.csv', { download: play() }, db)).name, 'Second 2');

  // its words become cards in the file's order; the one whose meaning was guessed says "check"
  const now = quietDay();
  setSettings({ listNewPerDay: 9 });
  feedLists(now, db);
  const cards = db.prepare("SELECT hanzi, english, needs_check AS flagged FROM notes WHERE source = 'list' ORDER BY id").all();
  // (the day's new cards are shared with the second list, so not all four arrive today)
  const fromClass = cards.map((c) => c.hanzi).filter((hanzi) => hanzi !== '西瓜');
  assert.ok(fromClass.length >= 3);
  assert.deepEqual(fromClass, ['葡萄', '你好', '香蕉', '草莓'].slice(0, fromClass.length));
  assert.equal(cards.find((c) => c.hanzi === '你好').flagged, 1);
  assert.equal(cards.find((c) => c.hanzi === '葡萄').flagged, 0);
  assert.equal(cards.find((c) => c.hanzi === '葡萄').english, 'grape');

  // removing it keeps the cards and forgets the address; the site stays remembered
  removeList(added.id, db);
  assert.equal(listLists(Date.now(), db).lists.some((l) => l.id === added.id), false);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM notes WHERE source = 'list'").get().n, cards.length);
}));

test('a list of more than 20,000 words is added only after a second yes', () => clean(async () => {
  // 20,001 different words, made of two characters each from a block of common ones
  const lines = ['Word,Meaning'];
  for (let i = 0; lines.length <= 20001; i++) lines.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))},word ${i}`);
  const big = play(lines.join('\n'));
  const seen = await previewLink(LINK, { trust: true, download: big }, db);
  assert.equal(seen.counts.words, 20001);
  assert.equal(seen.askSure, true);
  assert.equal(seen.sample.length, 50); // the page gets the first rows, not all of them
  await assert.rejects(() => addLink(LINK, { name: 'Huge', trust: true, download: big }, db), (e) => e.status === 409 && e.askSure === 20001 && /20,001 words/.test(e.message));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM word_lists').get().n, 0);
  assert.equal((await addLink(LINK, { name: 'Huge', trust: true, sure: true, download: big }, db)).total, 20001);
}));

test('a linked list hands its words out in the file’s order, and follows the file when only the order changes', () => clean(async () => {
  const now = quietDay();
  // 我们 is inside one of your cards, so a ready-made list would hand it out first; a teacher's order is kept
  createNote({ hanzi: '我们去吧', english: 'let us go' }, db);
  const ORDER = 'Word,Meaning\n苹果,apple\n香蕉,banana\n我们,we\n西瓜,watermelon\n';
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(ORDER) }, db);
  moreNow(added.id, now, db);
  const made = () => db.prepare("SELECT hanzi FROM notes WHERE source = 'list' ORDER BY id").all().map((n) => n.hanzi);
  assert.deepEqual(made(), ['苹果', '香蕉', '我们', '西瓜']);
  // the same words in another order: no change to ask you about, and your copy takes the new order
  for (const n of db.prepare("SELECT id FROM notes WHERE source = 'list'").all()) deleteNote(n.id, db);
  const TURNED = 'Word,Meaning\n西瓜,watermelon\n我们,we\n香蕉,banana\n苹果,apple\n';
  assert.equal(await checkLists({ download: async () => ({ text: TURNED, etag: '', modified: '' }), now: now + DAY, force: true }, db), 0);
  assert.equal(listLists(now, db).lists.find((l) => l.id === added.id).fetched.update, null);
  assert.deepEqual(db.prepare('SELECT hanzi FROM list_words WHERE list_id = ? ORDER BY position').all(added.id).map((w) => w.hanzi), ['西瓜', '我们', '香蕉', '苹果']);
  moreNow(added.id, now + DAY, db);
  assert.deepEqual(made(), ['西瓜', '我们', '香蕉', '苹果']);
}));

test('a list you removed can be added again under its name, though cards you already had carry its tag', () => clean(async () => {
  setSettings({ linkHosts: ['lists.example'] });
  const mine = createNote({ hanzi: '草莓', english: 'strawberry (my card)' }, db); // a card of your own for a word of the list
  const first = await addLink(LINK, { name: 'Fruit', download: play() }, db);
  const tagsOf = (id) => getNote(id.id ?? id, db).tags.map((t) => t.name ?? t);
  assert.deepEqual(tagsOf(mine), ['Fruit'], 'your card joined the list, and so carries its tag');
  removeList(first.id, db);
  assert.deepEqual(tagsOf(mine), ['Fruit'], 'and keeps it when the list goes');
  const again = await addLink(LINK, { name: 'Fruit', download: play() }, db);
  assert.equal(again.title, 'Fruit');
  // the name the preview proposes is not pushed away by those cards either
  removeList(again.id, db);
  const tagged = createNote({ hanzi: '苹果', english: 'apple', tags: ['my words'] }, db); // not on the list: a tag of yours
  assert.equal((await previewLink(LINK, { download: play() }, db)).name, 'my words 2');
  deleteNote(tagged.id ?? tagged, db);
  deleteNote(mine.id ?? mine, db);
}));

test('two lists given the same name at the same moment: one is refused', () => clean(async () => {
  setSettings({ linkHosts: ['lists.example'] });
  const slow = (text) => async () => { await new Promise((r) => setTimeout(r, 20)); return { text, etag: '', modified: '' }; };
  const both = await Promise.allSettled([
    addLink('https://lists.example/one.csv', { name: 'Same', download: slow('Word,Meaning\n苹果,apple\n') }, db),
    addLink('https://lists.example/two.csv', { name: 'same', download: slow('Word,Meaning\n香蕉,banana\n') }, db),
  ]);
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(both.find((r) => r.status === 'rejected').reason.message, /You already have a word list called/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM word_lists').get().n, 1);
}));

// ---------- an older deck, and the routes ----------
test('a deck from before linked lists gains the columns added since and keeps its lists', () => {
  const old = new DatabaseSync(':memory:');
  old.exec(`CREATE TABLE word_lists(id TEXT PRIMARY KEY, title TEXT NOT NULL, tag TEXT NOT NULL, placement INTEGER NOT NULL DEFAULT 0,
    paused INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL, notice TEXT NOT NULL DEFAULT '', etag TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0, pending TEXT NOT NULL DEFAULT '');
    INSERT INTO word_lists(id, title, tag, added_at, etag) VALUES('hsk-1', 'HSK 1', 'HSK 1', 5, '"abc"');
    PRAGMA user_version = 8;`);
  migrate(old);
  assert.deepEqual({ ...old.prepare('SELECT id, etag, url, modified, ignored FROM word_lists').get() }, { id: 'hsk-1', etag: '"abc"', url: '', modified: '', ignored: '' });
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, MIGRATIONS.length);
  migrate(old); // again: nothing to do, and no error
  old.close();
});

test('through the server, with the internet played: both site questions, the size question, and the stored list', () => clean(() => withServer(async ({ base }) => {
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const huge = ['Word,Meaning'];
  for (let i = 0; huge.length <= 20001; i++) huge.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))},word ${i}`);
  const net = internet({ 'short.example': [PUBLIC], 'files.example': [OTHER] }, {
    'https://short.example/w': moved('https://files.example/words.csv'),
    'https://files.example/words.csv': file(LINK_FILE, { etag: '"v1"' }),
    'https://files.example/huge.csv': file(huge.join('\n')),
  });
  playNetwork(net);
  try {
    // the first site: asked about before anything is sent
    let seen = await post('/api/lists/link/preview', { url: 'https://short.example/w' });
    assert.deepEqual([seen.status, seen.body.askTrust, net.calls.length], [409, 'short.example', 0]);
    // yes to it: it is contacted, and passes the app on to a second site, which is asked about and not contacted
    seen = await post('/api/lists/link/preview', { url: 'https://short.example/w', trust: ['short.example'] });
    assert.deepEqual([seen.status, seen.body.askTrust, net.calls.map((c) => c.to).join()], [409, 'files.example', PUBLIC]);
    assert.deepEqual(getSettings(db).linkHosts, []); // nothing came of it yet: nothing remembered
    // yes to both: the preview, naming where the file came from
    seen = await post('/api/lists/link/preview', { url: 'https://short.example/w', trust: ['short.example', 'files.example'] });
    assert.deepEqual([seen.status, seen.body.from, seen.body.counts.words], [200, 'files.example', 5]);
    assert.deepEqual(getSettings(db).linkHosts, ['short.example', 'files.example']);
    // adding it: no question now, and the answer carries the id and the name as stored
    const added = await post('/api/lists/link', { url: 'https://short.example/w', name: ' Class ' });
    assert.deepEqual([added.status, added.body.title, added.body.total], [200, 'Class', 5]);
    assert.equal(db.prepare('SELECT etag FROM word_lists WHERE id = ?').get(added.body.id).etag, '"v1"');
    // a site agreed to in the request that adds (the page sends its yes again): accepted as a list of names
    setSettings({ linkHosts: [] });
    const refused = await post('/api/lists/link', { url: 'https://files.example/words.csv', name: 'Direct' });
    assert.deepEqual([refused.status, refused.body.askTrust], [409, 'files.example']);
    const direct = await post('/api/lists/link', { url: 'https://files.example/words.csv', name: 'Direct', trust: ['files.example'] });
    assert.equal(direct.status, 200);
    // an enormous list: the refusal says how many words, so the page can ask "add that many?"
    const big = await post('/api/lists/link', { url: 'https://files.example/huge.csv', name: 'Huge' });
    assert.deepEqual([big.status, big.body.askSure], [409, 20001]);
    assert.equal((await post('/api/lists/link', { url: 'https://files.example/huge.csv', name: 'Huge', sure: true })).body.total, 20001);
  } finally { playNetwork(); }
})));
