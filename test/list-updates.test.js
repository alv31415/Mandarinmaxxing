// When the source changes a word list (lib/list-updates.js): finding the change, showing what it
// would do, taking it in or setting it aside, the record of it, and the one-time repair of readings.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DAY, MIN, quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { HOUR, LINK_FILE, FILE_1B, FILE_3, state, source, V1, V2, tidyLists, PUBLIC, internet, file, LINK, play, clean } from './list-helpers.js';
import { openDb, setSettings } from '../lib/db.js';
import { createNote, deleteNote, getNote } from '../lib/notes.js';
import { nextCard, answer } from '../lib/scheduler.js';
import { playNetwork } from '../lib/link.js';
import { LIST_MOVED } from '../public/shared/messages.js';
import { fetchList, removeList, feedLists, judgeWord, listLists, addLink } from '../lib/wordlists.js';
import { repairReadings, checkLists, listUpdate, applyListUpdate, ignoreListUpdate, listChanges } from '../lib/list-updates.js';

const db = openDb();

// ---------- a ready-made list ----------
test('a change at the source is found without a download while there is none, and only put aside when there is one', async () => {
  const pandarin = source(V1, '"v1"');
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    // just fetched: not asked again within ten minutes, unless asked to
    assert.equal(await checkLists({ download: pandarin.download, now: now + MIN }, db), 0);
    assert.deepEqual(pandarin.asked, [''], 'only the fetch itself has gone out');
    assert.equal(await checkLists({ download: pandarin.download, now: now + HOUR }, db), 0);
    assert.deepEqual(pandarin.asked, ['', '"v1"'], 'asked with the fingerprint of the version held');
    assert.equal(state().update, null);
    assert.equal(state().checkedAt, now + HOUR);

    // the source changes: the new version is put aside, and nothing else is touched
    feedLists(now, db);
    const cardsBefore = db.prepare('SELECT hanzi, english FROM notes ORDER BY id').all();
    const wordsBefore = db.prepare("SELECT key, senses FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all();
    pandarin.set(V2, '"v2"');
    assert.equal(await checkLists({ download: pandarin.download, now: now + 2 * HOUR }, db), 1);
    assert.deepEqual(state().update, { foundAt: now + 2 * HOUR, added: 2, removed: 1, changed: 2 });
    assert.deepEqual(db.prepare('SELECT hanzi, english FROM notes ORDER BY id').all(), cardsBefore);
    assert.deepEqual(db.prepare("SELECT key, senses FROM list_words WHERE list_id = 'hsk-1' ORDER BY position").all(), wordsBefore);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM list_changes').get().n, 0);
    // asked again later: the waiting version's fingerprint is sent, so it is not downloaded twice, nor counted as found twice
    assert.equal(await checkLists({ download: pandarin.download, now: now + 3 * HOUR }, db), 0);
    assert.equal(pandarin.asked.at(-1), '"v2"');
    assert.equal(state().update.foundAt, now + 2 * HOUR);
    // the source takes its change back: nothing waits any more
    pandarin.set(V1, '"v1-again"');
    await checkLists({ download: pandarin.download, now: now + 4 * HOUR }, db);
    assert.equal(state().update, null);
    // unreachable, or answering with something that is not a list: nothing breaks, nothing is put aside
    const offline = async () => { throw new Error('offline'); };
    assert.equal(await checkLists({ download: offline, now: now + 5 * HOUR }, db), 0);
    assert.equal(state().checkProblem, null, 'the background check says nothing when the source cannot be reached');
    assert.equal(state().checkedAt, now + 4 * HOUR, 'and the list does not count as checked');
    assert.equal(await checkLists({ download: offline, force: true }, db), 0);
    assert.match(state().checkProblem, /Couldn’t reach Pandarin\. Check your internet connection/, 'a check you asked for says so');
    assert.equal(await checkLists({ download: async () => ({ text: '<html>moved</html>', etag: '"x"' }), force: true }, db), 0);
    assert.equal(state().update, null);
    assert.match(state().checkProblem, /This word list couldn’t be read\. Its format may have changed/);
    await checkLists({ download: pandarin.download, force: true }, db);
    assert.equal(state().checkProblem, null);
  } finally { tidyLists(); }
});

test('taking a change in: the list, the cards that follow it, and a record of every word', async () => {
  setSettings({ listNewPerDay: 9, oneNewLimit: false });
  const pandarin = source(V1, '"v1"');
  const own = createNote({ hanzi: '葡萄', english: 'grapes, my wording' }, db);   // a card you made yourself, on the list
  const pear = createNote({ hanzi: '梨', english: 'pear, mine' }, db);            // one you made, which the list will gain
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    feedLists(now, db); // 苹果 香蕉 西瓜 橘子 become list cards
    const idOf = (hanzi) => db.prepare('SELECT id FROM notes WHERE hanzi = ?').get(hanzi).id;
    db.prepare("UPDATE notes SET english = 'a yellow fruit' WHERE hanzi = '香蕉'").run(); // you reworded this one
    const schedule = () => db.prepare('SELECT id, state, due, stability, reps FROM cards ORDER BY id').all();
    answer(nextCard(now, db).id, 3, { now }, db);
    const scheduleBefore = schedule();

    pandarin.set(V2, '"v2"');
    await checkLists({ download: pandarin.download, now: now + HOUR }, db);
    const preview = listUpdate('hsk-1', db).items;
    const by = (items) => Object.fromEntries(items.map((i) => [i.hanzi, i]));
    assert.deepEqual(Object.keys(by(preview)).sort(), ['苹果', '香蕉', '葡萄', '草莓', '梨'].sort(), 'only the words that differ');
    const p = by(preview);
    assert.deepEqual([p['苹果'].kind, p['苹果'].before, p['苹果'].after], ['changed', 'píng guǒ · apple', 'píng guǒ · apple (the fruit)']);
    assert.deepEqual([p['苹果'].card, p['苹果'].cardBefore, p['苹果'].cardAfter, p['苹果'].noteId], ['updated', 'píng guǒ · apple', 'píng guǒ · apple (the fruit)', idOf('苹果')]);
    assert.deepEqual([p['香蕉'].card, p['香蕉'].cardBefore, p['香蕉'].cardAfter], ['edited', 'xiāng jiāo · a yellow fruit', 'xiāng jiāo · a yellow fruit'], 'reworded by you: kept');
    assert.deepEqual([p['葡萄'].kind, p['葡萄'].card, p['葡萄'].noteId], ['removed', 'own', own]);
    assert.deepEqual([p['草莓'].kind, p['草莓'].card, p['草莓'].noteId], ['added', 'none', null]);
    assert.deepEqual([p['梨'].kind, p['梨'].card, p['梨'].noteId], ['added', 'own', pear]);
    assert.equal(db.prepare('SELECT english FROM notes WHERE hanzi = ?').get('苹果').english, 'apple', 'looking changes nothing');

    const done = applyListUpdate('hsk-1', now + 2 * HOUR, db);
    assert.equal(done.applied, 5);
    assert.equal(done.list.update, null);
    const english = (hanzi) => db.prepare('SELECT english FROM notes WHERE hanzi = ?').get(hanzi).english;
    assert.deepEqual(['苹果', '香蕉', '葡萄', '梨', '西瓜'].map(english), ['apple (the fruit)', 'a yellow fruit', 'grapes, my wording', 'pear, mine', 'watermelon']);
    assert.deepEqual(schedule(), scheduleBefore, 'no schedule moved');
    // your copy of the list is the new one
    assert.deepEqual(db.prepare("SELECT hanzi FROM list_words WHERE list_id = 'hsk-1'").all().map((w) => w.hanzi).sort(), ['苹果', '香蕉', '西瓜', '橘子', '草莓', '梨'].sort());
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_words WHERE list_id = 'hsk-1' AND met IS NULL").get().n, 0, 'the new words are classified');
    assert.ok(getNote(pear, db).tags.includes('HSK 1'), 'your card for a word the list gained joins the list');
    assert.ok(getNote(own, db).tags.includes('HSK 1'), 'a card for a word the list dropped keeps its tag');
    assert.equal(state().waiting, 1, 'the new word 草莓 waits to become a card');
    // the record: one row per changed word, saying what the list and the card said before and after
    const record = by(listChanges('hsk-1', db));
    assert.equal(done.list.changesRecorded, 5);
    assert.deepEqual({ ...record['苹果'], id: 0 }, {
      id: 0, ts: now + 2 * HOUR, applied: true, kind: 'changed', hanzi: '苹果', before: 'píng guǒ · apple', after: 'píng guǒ · apple (the fruit)',
      card: 'updated', cardBefore: 'píng guǒ · apple', cardAfter: 'píng guǒ · apple (the fruit)', noteId: idOf('苹果'), cardSince: null,
    });
    // a word that was no card when the change was taken in, and became one afterwards, is linked from the record
    assert.equal(record['草莓'].cardSince, null);
    feedLists(now + 3 * HOUR, db);
    assert.equal(by(listChanges('hsk-1', db))['草莓'].cardSince, idOf('草莓'));
    assert.deepEqual([record['香蕉'].card, record['葡萄'].kind, record['葡萄'].after, record['草莓'].before], ['edited', 'removed', '', '']);
    // a card deleted later stays in the record, without a link
    deleteNote(idOf('苹果'), db);
    assert.equal(by(listChanges('hsk-1', db))['苹果'].noteId, null);
    // nothing is waiting now, and the source says "unchanged" to the new fingerprint
    assert.throws(() => applyListUpdate('hsk-1', now, db), (e) => e.status === 409);
    await checkLists({ download: pandarin.download, now: now + 5 * HOUR }, db);
    assert.equal(pandarin.asked.at(-1), '"v2"');
    assert.equal(state().update, null);
    // the record outlives the list
    removeList('hsk-1', db);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_changes WHERE list_id = 'hsk-1'").get().n, 5);
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('a change can be set aside: nothing is taken in, it is on the record, and it is offered again with the next change', async () => {
  const pandarin = source(V1, '"v1"');
  await fetchList('hsk-1', { download: pandarin.download }, db);
  try {
    const now = Date.now();
    feedLists(now, db);
    pandarin.set(V2, '"v2"');
    await checkLists({ download: pandarin.download, now: now + HOUR }, db);
    const after = ignoreListUpdate('hsk-1', now + 2 * HOUR, db);
    assert.equal(after.list.update, null);
    assert.equal(db.prepare('SELECT english FROM notes WHERE hanzi = ?').get('苹果').english, 'apple');
    assert.equal(db.prepare("SELECT COUNT(*) n FROM list_words WHERE list_id = 'hsk-1'").get().n, 5, 'your copy of the list is as it was');
    const record = listChanges('hsk-1', db);
    assert.equal(record.length, 5);
    assert.ok(record.every((c) => c.applied === false));
    assert.deepEqual(record.find((c) => c.hanzi === '苹果').cardAfter, 'píng guǒ · apple', 'the record says the card was left as it was');
    // asked again: the same version is not offered a second time …
    await checkLists({ download: pandarin.download, now: now + 3 * HOUR }, db);
    assert.equal(state().update, null);
    // … but a further change is compared with your copy, so it brings back what was set aside
    pandarin.set(V2 + '8,桃,táo,peach\n', '"v3"');
    await checkLists({ download: pandarin.download, now: now + 4 * HOUR }, db);
    assert.deepEqual(state().update, { foundAt: now + 4 * HOUR, added: 3, removed: 1, changed: 2 });
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('an update you ignored stays ignored when its source says nothing about versions, until the words change again', () => clean(async () => {
  const YOURS = 'Word,Meaning\n猫,cat\n狗,dog\n', CHANGED = 'Word,Meaning\n猫,tomcat\n狗,dog\n', REORDERED = 'Word,Meaning\n狗,dog\n猫,tomcat\n';
  let text = YOURS;
  const download = async () => ({ text, etag: '', modified: '' }), check = () => checkLists({ download, force: true }, db);
  const { id } = await addLink(LINK, { name: 'Animals', trust: true, download }, db);
  text = CHANGED;
  assert.equal(await check(), 1);
  ignoreListUpdate(id, Date.now(), db);
  text = REORDERED; // the same words in another order are still what you ignored
  assert.deepEqual([await check(), listUpdate(id, db), listChanges(id, db).length], [0, null, 1]);
  assert.deepEqual([await check(), listUpdate(id, db), listChanges(id, db).length], [0, null, 1], 'and at every check after that');
  text = REORDERED + '鱼,fish\n';
  assert.equal(await check(), 1);
  assert.deepEqual(listUpdate(id, db).items.map((i) => i.key).sort(), ['猫', '鱼'], 'what you ignored comes back with the new change');
  text = REORDERED; // the author takes the fish out again
  await check();
  assert.equal(listUpdate(id, db), null);
  text = YOURS; await check(); // back to your copy: what you ignored is over …
  text = CHANGED;
  assert.equal(await check(), 1, '… so the same change made afresh is offered');
}));

test('a changed list updates a card that another list shares, in the merged meaning', async () => {
  await fetchList('hsk-1', { download: source(FILE_1B, '"a"').download }, db);
  await fetchList('hsk-3', { download: async () => FILE_3 }, db);
  try {
    const now = Date.now();
    judgeWord('hsk-1', '只', false, now, db); // 只 becomes a list card with both lists' meanings
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '只'").get().english, 'measure word for animals; (zhǐ) only');
    const changed = source(FILE_1B.replace('measure word for animals', 'measure word for animals and birds'), '"b"');
    await checkLists({ download: async (entry, known) => (entry.id === 'hsk-1' ? changed.download(entry, known) : { unchanged: true }), now: now + HOUR }, db);
    const [item] = listUpdate('hsk-1', db).items;
    assert.deepEqual([item.hanzi, item.card, item.cardAfter], ['只', 'updated', 'zhī · measure word for animals and birds; (zhǐ) only']);
    assert.equal(state('hsk-3').update, null);
    applyListUpdate('hsk-1', now + HOUR, db);
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '只'").get().english, 'measure word for animals and birds; (zhǐ) only');
  } finally { tidyLists(); db.exec('DELETE FROM list_changes'); }
});

test('lists fetched before 便宜 was read correctly are repaired once, and the repair is in the record', async () => {
  const FILE_READINGS = 'No.,Word,Pinyin,Meaning\n1,便宜,piányi,cheap\n2,重点,zhòngdiǎn,key point\n3,大夫,dàifu,doctor\n4,苹果,píngguǒ,apple\n5,东西,dōngxi,thing\n6,嗯,ǹg,mm; uh-huh\n7,告诉,gàosu,to tell\n';
  setSettings({ newPerDay: 12, listNewPerDay: 40, oneNewLimit: false, directions: 'both', listening: true });
  await fetchList('hsk-1', { download: async () => FILE_READINGS }, db);
  try {
    feedLists(quietDay(), db);
    // as an older version left them: the app's first choice of reading, on the list's copy and on the cards
    // 东西, 嗯 and 告诉 are what the first repair (mark without a number) still left wrong
    const old = { 便宜: 'biàn yí', 重点: 'chóng diǎn', 大夫: 'dà fū', 东西: 'dōng xī', 嗯: 'en', 告诉: 'gào sù' };
    for (const [hanzi, pinyin] of Object.entries(old)) {
      db.prepare('UPDATE list_words SET pinyin = ? WHERE hanzi = ?').run(pinyin, hanzi);
      db.prepare('UPDATE notes SET pinyin = ? WHERE hanzi = ?').run(pinyin, hanzi);
    }
    db.prepare("UPDATE notes SET pinyin = 'dài fu (mine)' WHERE hanzi = '重点'").run(); // pinyin you edited yourself
    db.prepare("UPDATE notes SET pinyin = 'gào sù' , english = 'to tell (my wording)' WHERE hanzi = '告诉'").run(); // your meaning, the lists' old pinyin
    db.prepare("DELETE FROM settings WHERE key LIKE 'repaired:list-readings%'").run();
    db.prepare("INSERT INTO settings(key, value) VALUES('repaired:list-readings', '1')").run(); // the first repair has run: this one must run all the same
    const schedule = () => JSON.stringify(db.prepare('SELECT id, state, due, stability, difficulty, reps FROM cards ORDER BY id').all());
    const scheduled = schedule();
    assert.equal(repairReadings(Date.now(), db), 6);
    assert.equal(schedule(), scheduled, 'only the pinyin changes: nothing about when a card is due');
    const card = (hanzi) => db.prepare('SELECT pinyin FROM notes WHERE hanzi = ?').get(hanzi).pinyin;
    assert.deepEqual([card('便宜'), card('大夫'), card('苹果')], ['pián yi', 'dài fu', 'píng guǒ']);
    assert.deepEqual([card('东西'), card('嗯'), card('告诉')], ['dōng xi', 'ǹg', 'gào su'], 'an unedited card a list made follows, a single character too');
    assert.equal(db.prepare("SELECT english FROM notes WHERE hanzi = '告诉'").get().english, 'to tell (my wording)', 'your meaning is not touched');
    assert.equal(card('重点'), 'dài fu (mine)'); // left alone
    assert.equal(db.prepare("SELECT pinyin FROM list_words WHERE hanzi = '重点'").get().pinyin, 'zhòng diǎn'); // the list's copy is right all the same
    const record = listChanges('hsk-1', db);
    assert.deepEqual(record.map((c) => [c.hanzi, c.card]).sort(), [['便宜', 'updated'], ['大夫', 'updated'], ['重点', 'edited'], ['东西', 'updated'], ['嗯', 'updated'], ['告诉', 'updated']].sort());
    assert.match(record.find((c) => c.hanzi === '便宜').before, /biàn yí/);
    assert.match(record.find((c) => c.hanzi === '便宜').after, /pián yi/);
    assert.equal(repairReadings(Date.now(), db), 0); // once only
    assert.equal(listChanges('hsk-1', db).length, 6);
    assert.equal(getNote(db.prepare("SELECT id FROM notes WHERE hanzi = '便宜'").get().id, db).english, 'cheap');
  } finally {
    removeList('hsk-1', db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    db.exec('DELETE FROM list_changes');
    db.prepare("DELETE FROM settings WHERE key LIKE 'repaired:list-readings%'").run();
    setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false });
  }
});

// ---------- a list from a link ----------
test('a linked list is asked for changes with whatever its server gives: a fingerprint, a date, or neither', () => clean(async () => {
  const now = quietDay();
  const asked = [];
  let answer = () => ({ unchanged: true });
  const source = async (entry, etag, modified) => { asked.push({ url: entry.url, link: entry.link, etag, modified }); return answer(); };

  // 1. a server that gives a fingerprint: it is sent back
  const withTag = await addLink(LINK, { name: 'Tagged', trust: true, download: play(LINK_FILE, { etag: '"v1"' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, withTag.id);
  assert.equal(await checkLists({ download: source, now: now + MIN }, db), 0);
  assert.equal(asked.length, 0); // asked a moment ago: not yet
  assert.equal(await checkLists({ download: source, now: now + HOUR }, db), 0);
  assert.deepEqual(asked.pop(), { url: LINK, link: true, etag: '"v1"', modified: '' });

  // a changed file waits, and is taken in only when you say so; the new fingerprint and date are kept
  const CHANGED = LINK_FILE.replace('草莓;cǎoméi;strawberry', '草莓;cǎoméi;a strawberry').replace('的;de;of\n', '') + '西瓜;xīguā;watermelon\n';
  answer = () => ({ text: CHANGED, etag: '"v2"', modified: 'Tue' });
  assert.equal(await checkLists({ download: source, now: now + 2 * HOUR }, db), 1);
  const update = listUpdate(withTag.id, db);
  assert.deepEqual(update.items.map((i) => [i.kind, i.hanzi]).sort(), [['added', '西瓜'], ['changed', '草莓'], ['removed', '的']].sort());
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(withTag.id).n, 5); // nothing taken in yet
  answer = () => ({ unchanged: true });
  await checkLists({ download: source, now: now + 3 * HOUR }, db);
  assert.deepEqual(asked.pop(), { url: LINK, link: true, etag: '"v2"', modified: 'Tue' }); // the waiting version's
  applyListUpdate(withTag.id, now + 3 * HOUR, db);
  assert.deepEqual({ ...db.prepare('SELECT etag, modified, pending FROM word_lists WHERE id = ?').get(withTag.id) }, { etag: '"v2"', modified: 'Tue', pending: '' });
  assert.deepEqual(db.prepare('SELECT hanzi FROM list_words WHERE list_id = ? ORDER BY position').all(withTag.id).map((w) => w.hanzi), ['葡萄', '你好', '香蕉', '草莓', '西瓜']);
  removeList(withTag.id, db);

  // 2. a server that gives only a date
  const withDate = await addLink(LINK, { name: 'Dated', download: play(LINK_FILE, { modified: 'Mon, 01 Jan 2026 00:00:00 GMT' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, withDate.id);
  asked.length = 0;
  await checkLists({ download: source, now: now + HOUR }, db);
  assert.deepEqual(asked.pop(), { url: LINK, link: true, etag: '', modified: 'Mon, 01 Jan 2026 00:00:00 GMT' });
  removeList(withDate.id, db);

  // 3. a server that gives neither: the whole file would have to be downloaded, so once a day, or when you ask
  const bare = await addLink(LINK, { name: 'Bare', download: play(LINK_FILE) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, bare.id);
  asked.length = 0;
  answer = () => ({ text: LINK_FILE, etag: '', modified: '' });
  await checkLists({ download: source, now: now + 5 * HOUR }, db);
  assert.equal(asked.length, 0);                                       // not within the day
  await checkLists({ download: source, now: now + 5 * HOUR, force: true }, db);
  assert.equal(asked.length, 1);                                       // "Check for updates now" does
  assert.equal(listLists(now, db).lists.find((l) => l.id === bare.id).fetched.update, null); // the same words: nothing waits
  await checkLists({ download: source, now: now + 5 * HOUR + DAY + MIN }, db);
  assert.equal(asked.length, 2);                                       // and a day later by itself
  // the same changed file found twice counts as found once
  answer = () => ({ text: CHANGED, etag: '', modified: '' });
  assert.equal(await checkLists({ download: source, now: now + 3 * DAY }, db), 1);
  assert.equal(await checkLists({ download: source, now: now + 5 * DAY }, db), 0);
  assert.equal(listLists(now, db).lists.find((l) => l.id === bare.id).fetched.update.added, 1);

  // a list that grows past what any word list holds is not offered as a change
  const lines = ['Word,Meaning'];
  for (let i = 0; lines.length <= 20001; i++) lines.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))},word ${i}`);
  await checkLists({ download: async () => ({ text: lines.join('\n'), etag: '', modified: '' }), now: now + 6 * DAY }, db);
  const grown = listLists(now, db).lists.find((l) => l.id === bare.id).fetched;
  assert.match(grown.checkProblem, /grown to 20,001 words.*update wasn’t offered/);
  assert.equal(grown.update.added, 1); // the change that was waiting before is still the one waiting
  // an address that has come to point inside your network: said on the list, your copy untouched
  const refused = async () => { throw Object.assign(new Error('This link points to your own computer or network. The file has to be on the public internet.'), { status: 400, inside: true }); };
  await checkLists({ download: refused, now: now + 7 * DAY }, db);
  assert.match(listLists(now, db).lists.find((l) => l.id === bare.id).fetched.checkProblem, /Couldn’t check for updates\. This link points to your own computer or network/);
  // a page where the file used to be
  await checkLists({ download: async () => ({ text: '<html>gone</html>', etag: '', modified: '' }), now: now + 9 * DAY }, db);
  assert.match(listLists(now, db).lists.find((l) => l.id === bare.id).fetched.checkProblem, /Couldn’t check for updates\. This link opens a web page, not a CSV file/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(bare.id).n, 5);
}));

test('a word that leaves one linked list keeps its card, even if another linked list has the word', () => clean(async () => {
  const now = quietDay();
  const first = await addLink(LINK, { name: 'First', trust: true, download: play('Word,Meaning\n苹果,apple (first)\n西瓜,watermelon\n') }, db);
  await addLink('https://lists.example/b.csv', { name: 'Second', download: play('Word,Meaning\n苹果,apple (second)\n') }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  const card = () => db.prepare("SELECT english FROM notes WHERE hanzi = '苹果'").get().english;
  assert.equal(card(), 'apple (first)');
  // the first list drops the word
  await checkLists({ download: async (entry) => (entry.url === LINK ? { text: 'Word,Meaning\n西瓜,watermelon\n', etag: '', modified: '' } : { unchanged: true }), now: now + DAY, force: true }, db);
  const item = listUpdate(first.id, db).items.find((i) => i.hanzi === '苹果');
  assert.deepEqual([item.kind, item.card], ['removed', 'kept']); // not "updated" to the other unchecked list's wording
  applyListUpdate(first.id, now + DAY, db);
  assert.equal(card(), 'apple (first)');
}));

test('what is wrong with a list’s source is said on the list, and forgotten with the list', () => clean(async () => {
  const now = quietDay() + 800 * DAY; // a time no other test uses
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(LINK_FILE, { etag: '"v1"' }) }, db);
  const state = () => listLists(now, db).lists.find((l) => l.link).fetched;
  const old = () => db.prepare('UPDATE word_lists SET checked_at = ?').run(now - DAY);
  old();
  // the file is gone: a server answered "not found". That is not being offline, so the background check says it too
  const gone = async () => { throw Object.assign(new Error('There’s no file at this link.'), { status: 502, answered: true }); };
  await checkLists({ download: gone, now }, db);
  assert.match(state().checkProblem, /Couldn’t check for updates\. There’s no file at this link\./);
  // really offline: the background check stays quiet, a check you asked for says so
  const offline = async () => { throw Object.assign(new Error('Couldn’t reach lists.example. Check your internet connection and try again.'), { status: 502 }); };
  removeList(added.id, db);
  const again = await addLink(LINK, { name: 'Class', download: play(LINK_FILE, { etag: '"v1"' }) }, db);
  assert.equal(state().checkProblem, null); // the same address added again starts clean
  old();
  await checkLists({ download: offline, now: now + HOUR }, db);
  assert.equal(state().checkProblem, null);
  await checkLists({ download: offline, now: now + HOUR, force: true }, db);
  assert.match(state().checkProblem, /Couldn’t reach lists\.example\. Check your internet connection/);
  // the address now passes the app on to a site you never agreed to: not followed, and said
  const passedOn = async () => { throw Object.assign(new Error('This link redirects to tracker.example, which you haven’t allowed.'), { status: 409, askTrust: 'tracker.example' }); };
  await checkLists({ download: passedOn, now: now + 2 * HOUR, force: true }, db);
  assert.match(state().checkProblem, /Couldn’t check for updates\. This link redirects to tracker\.example, which you haven’t allowed/);
  // a file that has become too long to be a list
  await checkLists({ download: async () => ({ text: 'Word\n' + '你好\n'.repeat(50001), etag: '', modified: '' }), now: now + 3 * HOUR, force: true }, db);
  assert.match(state().checkProblem, /Couldn’t check for updates\. This file is too long for a word list\. The limit is 50,000 lines/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM list_words WHERE list_id = ?').get(again.id).n, 5); // your copy untouched throughout
  // a ready-made list that has moved says so on the list, also when the check ran by itself
  removeList(again.id, db);
  await fetchList('hsk-1', { download: source(V1, '"1"').download }, db);
  old();
  await checkLists({ download: async () => { throw Object.assign(new Error(LIST_MOVED), { status: 502, answered: true }); }, now: now + 4 * HOUR }, db);
  assert.equal(listLists(now, db).lists.find((l) => l.id === 'hsk-1').fetched.checkProblem, `Couldn’t check for updates. ${LIST_MOVED}`);
}));

test('the "check" flag of a guessed meaning goes when the source gives a real one', () => clean(async () => {
  const now = quietDay();
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n西瓜,\n苹果,a round fruit\n') }, db);
  feedLists(now, db);
  const card = (hanzi) => db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE hanzi = ?').get(hanzi);
  assert.equal(card('西瓜').flagged, 1);
  assert.equal(card('苹果').flagged, 0);
  // the author fills in the meaning that was missing, and drops the other one
  await checkLists({ download: async () => ({ text: 'Word,Meaning\n西瓜,watermelon (real)\n苹果,\n', etag: '', modified: '' }), now: now + DAY, force: true }, db);
  applyListUpdate(added.id, now + DAY, db);
  assert.deepEqual({ ...card('西瓜') }, { english: 'watermelon (real)', flagged: 0 });
  assert.equal(card('苹果').flagged, 1); // now a guess: flagged
  assert.notEqual(card('苹果').english, 'a round fruit');
}));

test('a source that cannot be reached is left alone for a while, not asked at every click', () => clean(async () => {
  const now = quietDay() + 400 * DAY; // a time no other test uses
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(LINK_FILE, { etag: '"v1"' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now - DAY, added.id);
  let tries = 0;
  const dead = async () => { tries++; throw new Error('offline'); };
  for (let i = 0; i < 5; i++) await checkLists({ download: dead, now: now + i * 1000 }, db); // five pages opened in five seconds
  assert.equal(tries, 1);
  await checkLists({ download: dead, now: now + 5000, force: true }, db);                     // "Check for updates now" always asks
  assert.equal(tries, 2);
  await checkLists({ download: dead, now: now + 11 * MIN }, db);                              // and after the pause it is tried again
  assert.equal(tries, 3);
  // back again: asked, and the pause is over
  let asked = 0;
  await checkLists({ download: async () => { asked++; return { unchanged: true }; }, now: now + 22 * MIN }, db);
  assert.equal(asked, 1);
}));

test('"Check for updates now" pressed while the background check is running waits for it, and reports what was found', () => clean(() => withServer(async ({ base }) => {
  const post = async (path, body = {}) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  let slow = 0, answer = file(LINK_FILE, { etag: '"v1"' });
  const net = internet({ 'files.example': [PUBLIC] }, { 'https://files.example/words.csv': async () => { if (slow) await new Promise((r) => setTimeout(r, slow)); return answer; } });
  playNetwork(net);
  const had = process.env.MANDARIN_NO_LIST_CHECK;
  try {
    const added = await post('/api/lists/link', { url: 'https://files.example/words.csv', name: 'Class', trust: ['files.example'] });
    assert.equal(added.total, 5);
    // the source changes, and is slow to answer
    db.prepare('UPDATE word_lists SET checked_at = 0').run();
    answer = file(LINK_FILE + '西瓜;xīguā;watermelon\n', { etag: '"v2"' });
    slow = 300;
    delete process.env.MANDARIN_NO_LIST_CHECK;   // the tests switch the background check off; here it is the thing being tried
    await fetch(base + '/api/state');            // opening the app starts the background check, which does not hold the page up
    process.env.MANDARIN_NO_LIST_CHECK = '1';
    assert.equal(net.calls.length, 2);            // (the add, and the background check now on its way)
    // pressed at once, while that check is still waiting for the slow source
    const checked = await post('/api/lists/check');
    const list = checked.lists.find((l) => l.id === added.id);
    assert.equal(list.fetched.update?.added, 1, 'the answer must not say "no changes" while a check is still running');
    assert.equal(list.fetched.checkProblem, null);
  } finally {
    if (had === undefined) delete process.env.MANDARIN_NO_LIST_CHECK; else process.env.MANDARIN_NO_LIST_CHECK = had;
    playNetwork();
  }
})));
