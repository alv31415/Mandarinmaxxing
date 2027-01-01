// Where word lists come from (lib/list-sources.js): reading a downloaded file, whichever kind it is,
// the size limit of a download, the address of a Google Sheet, and the sites you allowed.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { fails, HSK_FILE, LINK_FILE, FILE_1B, LINK, play, clean } from './list-helpers.js';
import { openDb, getSettings, setSettings } from '../lib/db.js';
import { listLists, previewLink, addLink } from '../lib/wordlists.js';
import { checkLists } from '../lib/list-updates.js';
import { mergeSenses } from '../lib/list-wording.js';
import { readList, readLinkList, forgetSite, allowSite } from '../lib/list-sources.js';
import { parseCsv } from '../lib/csv.js';

const db = openDb();

// ---------- a ready-made list's file ----------
test('reading a list file: quoted fields, a word listed twice, the reading of a single character', () => {
  assert.deepEqual(parseCsv('a,"b, c","d ""e"""\r\n\r\nf,,g'), [['a', 'b, c', 'd "e"'], ['f', '', 'g']]);
  const words = readList(HSK_FILE, db);
  assert.equal(words.length, 8);
  assert.equal(mergeSenses(words.find((w) => w.hanzi === '的').senses), "of, 's");
  assert.equal(mergeSenses(words.find((w) => w.hanzi === '苹果').senses), 'apple; an "apple" again');
  assert.equal(words.find((w) => w.hanzi === '我们').pinyin, 'wǒ men');           // our own pinyin, one syllable per character
  // a word the list reads another way than the app would: the reading the list means is the one on the card
  const READINGS = 'No.,Word,Pinyin,Meaning\n1,便宜,piányi,cheap\n2,重点,zhòngdiǎn,key point\n3,大夫,dàifu,doctor\n4,下调,xiàtiáo,to lower\n5,不要,búyào,do not\n6,东西,dōngxi,thing\n7,策略,cèlüè,strategy\n'
    + '8,结果,jiéguǒ,result\n9,好处,hǎochù,benefit\n10,下载,xiàzài,to download\n11,一晃,yíhuàng,in a flash\n12,一半,yíbàn,half\n13,学生,xuéshēng,student\n14,欧洲,Ōuzhōu,Europe\n'
    + '15,妻子,qīzi,wife\n16,告诉,gàosu,to tell\n17,地方,dìfang,place\n18,差不多,chàbuduō,almost\n19,嗯,ǹg,(agreement)\n20,闺女,guīnü,daughter\n';
  assert.deepEqual(Object.fromEntries(readList(READINGS, db).map((w) => [w.hanzi, w.pinyin])), {
    便宜: 'pián yi', 重点: 'zhòng diǎn', 大夫: 'dài fu', 下调: 'xià tiáo', // not "biàn yí" (convenient), "chóng diǎn" (to recount), "dà fū" (an official)
    结果: 'jié guǒ', 好处: 'hǎo chù', 下载: 'xià zài', 欧洲: 'ōu zhōu',     // the same letters, but another reading of a character: the list's tone ("jiē guǒ" is to bear fruit)
    一晃: 'yī huàng',                // …syllable by syllable: 晃 takes the list's tone, 一 keeps the tone it has alone
    不要: 'bù yào', 一半: 'yī bàn', // 一 and 不 change tone in speech; the list writes how they are said, the app the character's own tone
    差不多: 'chà bu duō',          // (where the app and the list agree, there is nothing to decide)
    东西: 'dōng xi', 妻子: 'qī zi', 告诉: 'gào su', 地方: 'dì fang', // a syllable the list writes without a tone is said without one in this word ("dōng xī" is east and west)
    学生: 'xué sheng',               // the other way round (the app without a tone, the list with one) the app's is kept
    嗯: 'ǹg', 闺女: 'guī nü',        // a sound with no vowel, and no stray marks from the reference data
    策略: 'cè lüè',                  // never the reference data's raw "lu:è"
  });
  const zhi = readList(FILE_1B, db).find((w) => w.hanzi === '只');
  assert.deepEqual([zhi.hanzi, zhi.pinyin], ['只', 'zhī']);                       // the list says which reading is meant
  assert.equal(mergeSenses([{ reading: 'zhī', meaning: 'measure word for animals' }, { reading: 'zhǐ', meaning: 'only' }]), 'measure word for animals; (zhǐ) only');
  assert.equal(mergeSenses([{ reading: 'hái', meaning: 'still; yet' }, { reading: 'huán', meaning: 'to return, to give back (huán)' }]), 'still; yet; to return, to give back (huán)');
  assert.throws(() => readList('just some text', db), (e) => e.status === 502);
  assert.throws(() => readList('word,pinyin,meaning\n你好,nǐ hǎo,"hello\n谢谢,xiè xie,thanks', db), (e) => e.status === 502, 'a quote that is never closed: not a word list');
  assert.throws(() => parseCsv('a,"b\nc,d'), (e) => e.status === 400 && e.line === 1);
  assert.deepEqual(parseCsv('a,say "hi",c\n "x, y" ,z'), [['a', 'say "hi"', 'c'], ['x, y ', 'z']], 'a quote wraps a field only when it opens it');
  assert.deepEqual(readList('word,pinyin,meaning\n你\u200B好,nǐ\u200B hǎo,hel\u00ADlo', db).map((w) => [w.hanzi, w.senses[0].reading, w.senses[0].meaning]), [['你好', 'nǐ hǎo', 'hello']], 'invisible characters in a downloaded list are dropped');
  assert.throws(() => readList('No.,Word,Pinyin,Meaning\n1,abc,x,y\n', db), (e) => e.status === 502);
});

test('a download is read only up to a size limit, whatever the server announces', async () => {
  const { readUpTo, MAX_DOWNLOAD } = await import('../lib/list-sources.js');
  assert.equal(MAX_DOWNLOAD, 10 * 1024 * 1024);
  const tooLarge = (e) => e.tooLarge === true && e.status === 502 && /too large for a word list\. The limit is 1 MB/.test(e.message);
  const MB = 1024 * 1024;
  // within the limit: the text, Chinese included
  assert.equal(await readUpTo(new Response('Word,Meaning\n你好,hello\n'), MB), 'Word,Meaning\n你好,hello\n');
  assert.equal((await readUpTo(new Response('x'.repeat(MB)), MB)).length, MB, 'exactly the limit is allowed');
  // announced as too large: refused before anything is read
  await assert.rejects(readUpTo(new Response('small', { headers: { 'content-length': String(MB + 1) } }), MB), tooLarge);
  // announces nothing, and keeps sending: given up as soon as the limit is passed, long before the end
  let sent = 0, cancelled = false;
  const endless = new ReadableStream({
    pull(c) { sent++; c.enqueue(new Uint8Array(64 * 1024)); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readUpTo(new Response(endless), MB), tooLarge);
  assert.ok(cancelled && sent < 40, `stopped after ${sent} pieces of 64 KB`);
});

test('a ready-made list that is no longer at its address says so, and is not taken for having no internet', async () => {
  const { downloadList, CATALOGUE } = await import('../lib/list-sources.js');
  const internet = globalThis.fetch; // the real one, put back at the end: in between, the test answers in its place
  const answers = (status, body = null, headers = {}) => { globalThis.fetch = async () => new Response(body, { status, headers }); };
  const entry = CATALOGUE[0];
  const fails = (pattern, answered) => assert.rejects(() => downloadList(entry), (e) => { assert.equal(e.status, 502); assert.match(e.message, pattern); assert.equal(e.answered, answered); return true; });
  try {
    for (const status of [404, 410]) { answers(status); await fails(/^This word list has moved\. Check for an app update\.$/, true); }
    answers(503);
    await fails(/^Pandarin didn’t send the list \(error 503\)\. Please try again later\.$/, true);
    globalThis.fetch = async () => { throw new TypeError('fetch failed'); }; // what fetch does without a connection
    await fails(/^Couldn’t reach Pandarin\. Check your internet connection/, undefined);
    answers(200, 'Word,Meaning\n你好,hello\n', { etag: '"v1"' });
    assert.deepEqual(await downloadList(entry), { text: 'Word,Meaning\n你好,hello\n', etag: '"v1"' });
    answers(304);
    assert.deepEqual(await downloadList(entry, '"v1"'), { unchanged: true });
  } finally { globalThis.fetch = internet; }
});

// ---------- the file of a list from a link ----------
test('a file from a link is read like a file you import: its own order, missing parts filled in, the rest said', () => {
  const list = readLinkList(LINK_FILE);
  assert.deepEqual(list.words.map((w) => w.hanzi), ['葡萄', '的', '你好', '香蕉', '草莓']); // the file's order, not how common the words are
  assert.deepEqual(list.counts, { rows: 7, words: 5, twice: 1, bad: 1, guessed: 1, pinyinReplaced: 1 });
  assert.deepEqual([...list.replaced], ['香蕉']);
  const hello = list.words[2];
  assert.equal(hello.pinyin, 'nǐ hǎo');
  assert.equal(hello.senses[0].reading, 'nǐhǎo');       // written in one piece, as the ready-made lists write it
  assert.equal(hello.senses[0].guessed, true);
  assert.ok(hello.senses[0].meaning.length > 0);        // from the dictionary
  assert.equal(list.words[0].senses[0].guessed, undefined);
  assert.equal(list.words[3].pinyin, 'xiāng jiāo');     // "wrong" does not fit 香蕉: the dictionary's reading is used
  assert.deepEqual(list.notUsed.map((r) => [r.row, r.status]), [[6, 'twice'], [7, 'bad']]);
});

test('a web page, an unreadable file and an empty one are refused with a reason', () => {
  const refused = (text, pattern) => assert.throws(() => readLinkList(text), (e) => { assert.equal(e.status, 502); assert.match(e.message, pattern); return true; });
  refused('<!DOCTYPE html><html><body>Sign in to continue</body></html>', /web page, not a CSV file/);
  refused('\n  <html lang="en">', /web page, not a CSV file/);
  refused('<!-- 你好 -->\n<div>你好,hello</div>', /web page, not a CSV file/);
  refused('\uFEFF<p>你好</p>', /web page, not a CSV file/);
  refused('{"words": [{"word": "你好", "meaning": "hello"}]}', /isn’t a CSV file/);
  refused('[["你好","hello"],["谢谢","thanks"]]', /isn’t a CSV file/);
  refused('# 我的词汇\n\n| 你好 | hello |\n', /isn’t a CSV file/);
  refused('| 词 | 意思 |\n|---|---|\n| 你好 | hello |\n', /isn’t a CSV file/);
  assert.equal(readLinkList('#,Word,Meaning\n1,你好,hello\n').words.length, 1);       // "#" as the name of a numbering column is a table
  assert.equal(readLinkList('[你好],hello\n谢谢,thanks\n').words.length, 2);          // a bracket that is not JSON is just text
  assert.deepEqual(Object.values(readLinkList('词汇,拼音,释义\n你好,nǐ hǎo,hello\n').columns).slice(0, 3), ['词汇', '拼音', '释义']); // column names in Chinese
  refused('Word\n' + '你好\n'.repeat(50001), /too long for a word list\. The limit is 50,000 lines/);
  // a meaning is kept whole up to the length a card may have; a longer one is refused with the reason, never cut silently
  const long = 'm'.repeat(450);
  assert.equal(readLinkList(`Word,Meaning\n你好,${long}\n`).words[0].senses[0].meaning, long);
  assert.match(readLinkList(`Word,Meaning\n你好,${'m'.repeat(501)}\n谢谢,thanks\n`).notUsed[0].why, /meaning is longer than 500/);
  // pinyin of absurd length is not pinyin
  assert.match(readLinkList(`Word,Pinyin,Meaning\n好,${'a'.repeat(5000)}ǎ,good\n谢谢,xièxie,thanks\n`).notUsed[0].why, /pinyin is longer/);
  const stretched = readLinkList(`Word,Pinyin,Meaning\n好,${'a'.repeat(300)}ǎ,good\n`);
  assert.deepEqual([stretched.words[0].pinyin, stretched.counts.pinyinReplaced], ['hǎo', 1]);
  refused('Word,Meaning\n"你好,hello\n再见,bye\n', /unclosed double quote on line 2/); // a quote that is never closed
  refused('Word,Meaning\nhello,world\n', /no words the app can use|not a word list/);
  refused('', /file is empty/);
  // writing, not a list: lines of prose, or an error message that happens to hold Chinese among longer text
  refused('今天天气很好，我们一起去公园散步，然后在附近的饭馆吃了一顿很丰盛的午饭，大家都很高兴，回家的时候已经很晚了。\n第二天早上起来的时候外面下着很大的雨，所以我们决定留在家里看电影，一直看到晚上才出去买东西吃。\n你好\n', /doesn’t look like a list of Chinese words/);
  refused('Error 404: the requested document could not be found on this server, please check the address and try again later\nRequest id 8831-22\n页面不存在\n', /no column of Chinese|doesn’t look like a list of Chinese words/);
  refused('春眠不觉晓，处处闻啼鸟。\n夜来风雨声，花落知多少。\n', /doesn’t look like a list of Chinese words.*name the columns/);
  // a plain list with no column names, and one bad line among many good ones, is still a list; so is a named column of phrases
  assert.equal(readLinkList('你好\n谢谢\n再见\nnot a word\n').words.length, 3);
  assert.equal(readLinkList('Word,Meaning\n你今天过得怎么样？,how was your day?\n我很好，谢谢。,fine thanks\n').words.length, 2);
});

test('a long list is read in steps, so the app can answer other requests meanwhile', () => clean(async () => {
  setSettings({ linkHosts: ['lists.example'] });
  const lines = ['Word'];
  for (let i = 0; lines.length <= 3000; i++) lines.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))}`);
  let others = 0, running = true;
  const other = () => { others++; if (running) setImmediate(other); }; // stands for other requests waiting their turn
  setImmediate(other);
  let seen;
  // finally: also if the reading fails. Otherwise `other` would keep asking for its next turn for ever, and the tests would never end.
  try { seen = await previewLink(LINK, { download: play(lines.join('\n')) }, db); } finally { running = false; }
  assert.ok(seen.counts.words > 2500);
  assert.ok(others >= 5, `other work got ${others} turns while the list was read`);
}));

// ---------- the address, and the sites you allowed ----------
test('the link of a Google Sheet, as copied from the browser, leads to the sheet as a CSV file', () => clean(async () => {
  const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms', from = [];
  const download = async (url, _etag, _modified, mayGo) => { from.push([url, mayGo('doc-08-4o-sheets.googleusercontent.com'), mayGo('evil.googleusercontent.com')]); return { text: LINK_FILE }; };
  for (const [typed, file] of [
    [`d/${id}/edit?usp=sharing`, `d/${id}/export?format=csv`], [`d/${id}/edit?gid=12#gid=12`, `d/${id}/export?format=csv&gid=12`],
    ['d/e/2PACX-1v/pubhtml?gid=3&single=true', 'd/e/2PACX-1v/pub?output=csv&single=true&gid=3'], ['d/e/2PACX-1v/pub?output=csv', 'd/e/2PACX-1v/pub?output=csv'],
  ]) {
    const seen = await previewLink('https://docs.google.com/spreadsheets/' + typed, { trust: true, download }, db);
    assert.equal(seen.url, 'https://docs.google.com/spreadsheets/' + file);
    // Google sends the file from a second address of its own: the yes to Google Docs covers that one, and no other
    assert.deepEqual(from.pop(), [seen.url, true, false]);
  }
  // the sheet is stored under the file's address, so the same sheet copied in two ways is one list
  const added = await addLink(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`, { name: 'Sheet', download: async () => ({ text: LINK_FILE, from: 'https://doc-08-4o-sheets.googleusercontent.com/export/x' }) }, db);
  await fails(() => addLink(`https://docs.google.com/spreadsheets/d/${id}/view`, { name: 'Again', download }, db), 409, /already have/);
  const row = listLists(quietDay(), db).lists.find((l) => l.id === added.id);
  assert.deepEqual([row.sourceUrl, row.siteAgreed, row.askSite], [`https://docs.google.com/spreadsheets/d/${id}/export?format=csv`, true, null]);
  assert.deepEqual(getSettings(db).linkHosts, ['docs.google.com']); // Google's second address is covered, not remembered
}));

test('a site whose name has an underscore, or is written in numbers, can be remembered', () => clean(async () => {
  for (const [address, site] of [['https://my_files.example.org/w.csv', 'my_files.example.org'], ['https://[2606:4700:4700::1111]/w.csv', '[2606:4700:4700::1111]']]) {
    const added = await addLink(address, { name: 'From ' + site.slice(0, 8), trust: true, download: play() }, db);
    assert.ok(getSettings(db).linkHosts.includes(site), site);
    assert.equal(listLists(Date.now(), db).lists.find((l) => l.id === added.id).siteAgreed, true);
  }
  assert.throws(() => setSettings({ linkHosts: ['a b'] }), { status: 400 });
  assert.throws(() => setSettings({ linkHosts: ['https://x.example/'] }), { status: 400 });
}));

test('a linked list is asked about only at a site you allowed: forgetting the site stops the checks, “Allow” starts them again', () => clean(async () => {
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(LINK_FILE, { etag: '"v1"' }) }, db);
  const state = () => listLists(Date.now(), db).lists.find((l) => l.id === added.id);
  let asked = 0;
  const source = async () => { asked++; return { unchanged: true }; };
  await checkLists({ download: source, force: true }, db);
  assert.deepEqual([asked, state().siteAgreed], [1, true]);
  forgetSite('lists.example', db);
  await checkLists({ download: source, force: true }, db);
  assert.deepEqual([asked, state().siteAgreed], [1, false], 'nothing is sent to a site you told the app to forget');
  // only the site of a list you have can be allowed this way
  assert.throws(() => allowSite('elsewhere.example', db), { status: 404 });
  assert.deepEqual(allowSite('lists.example', db).sites, ['lists.example']);
  await checkLists({ download: source, force: true }, db);
  assert.deepEqual([asked, state().siteAgreed], [2, true]);
}));

test('the routes refuse an address the app will not go to, before going anywhere', () => withServer(async ({ base }) => {
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  for (const url of ['http://example.com/w.csv', 'https://127.0.0.1/w.csv', 'https://[::1]/w.csv', 'https://192.168.1.1/w.csv', 'https://me:pw@example.com/w.csv', '', 'file:///etc/passwd']) {
    const preview = await post('/api/lists/link/preview', { url });
    assert.equal(preview.status, 400, url);
    assert.ok(preview.body.error.length > 10);
    const add = await post('/api/lists/link', { url, name: 'X' });
    assert.equal(add.status, 400, url);
  }
  // a site not yet agreed to: refused without any download, and the answer names the site so the page can ask
  for (const path of ['/api/lists/link/preview', '/api/lists/link']) {
    const add = await post(path, { url: 'https://example.com/w.csv', name: 'X' });
    assert.equal(add.status, 409, path);
    assert.equal(add.body.askTrust, 'example.com');
  }
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM word_lists').get().n, 0);
  // an address that is not text
  assert.equal((await post('/api/lists/link/preview', { url: ['https://example.com/a.csv'] })).status, 400);
  // the sites you said yes to can be seen and forgotten, and only site names can be stored there
  setSettings({ linkHosts: ['example.com', 'docs.google.com'] });
  assert.deepEqual((await (await fetch(base + '/api/lists')).json()).sites, ['example.com', 'docs.google.com']);
  assert.deepEqual((await post('/api/lists/sites/forget', { site: 'example.com' })).body.sites, ['docs.google.com']);
  assert.deepEqual((await post('/api/lists/sites/forget', { site: ['x'] })).body.sites, ['docs.google.com']);
  const put = (value) => fetch(base + '/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ linkHosts: value }) });
  for (const bad of [['anything at all'], ['https://example.com/'], ['a b'], [''], 'example.com', [5]]) assert.equal((await put(bad)).status, 400, JSON.stringify(bad));
  assert.equal((await put([])).status, 200);
}));

// ---------- the four files of the word lists ----------
test('the files of the word lists import each other in one direction only', () => {
  // From the file that builds on all the others to the one that builds on none. A file may import from
  // those after it in this row and never from one before it: then no two of them depend on each other.
  const ORDER = ['list-updates.js', 'wordlists.js', 'list-wording.js', 'list-sources.js'];
  for (const [place, name] of ORDER.entries()) {
    const code = readFileSync(new URL(`../lib/${name}`, import.meta.url), 'utf8');
    // every './file.js' the code names, however it is imported (import … from, or import() inside a function)
    const imported = [...code.matchAll(/['"`]\.\/([\w-]+\.js)['"`]/g)].map((m) => m[1]);
    for (const earlier of ORDER.slice(0, place)) assert.ok(!imported.includes(earlier), `lib/${name} imports lib/${earlier}, which builds on it`);
  }
});
