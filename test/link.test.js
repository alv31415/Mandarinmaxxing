// A word list from a link of your own: the careful download (lib/link.js), and the list it becomes
// (lib/wordlists.js: readLinkList, previewLink, addLink, and the check for changes).
// No test touches the internet: the phone book (which name is which address) and the servers are played here.
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { DAY, MIN, quietDay, withServer } from './helpers.js'; // first: it points the app at a throwaway data folder
import { openDb, getSettings, setSettings, migrate } from '../lib/db.js';
import { deleteNote, createNote, getNote, updateNote } from '../lib/notes.js';
import { isPublicAddress, checkLink, download, ask, playNetwork } from '../lib/link.js';
import { previewLink, addLink, removeList, listLists, feedLists, fetchList, moreNow, judgeWord, updateList } from '../lib/wordlists.js';
import { checkLists, listUpdate, applyListUpdate } from '../lib/list-updates.js';
import { readLinkList, forgetSite, allowSite } from '../lib/list-sources.js';

const db = openDb();
const HOUR = 60 * MIN;
const fails = (fn, status, pattern) => assert.rejects(fn, (e) => { assert.equal(e.status, status, e.message); assert.match(e.message, pattern); return true; });

// ---------- which addresses the app will go to ----------
test('addresses on this computer or a home network are told from public ones', () => {
  const inside = ['127.0.0.1', '127.8.9.1', '10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '192.0.2.4', '198.18.0.1', '::1', '::', '[::1]', 'fe80::1', 'fe80::1%en0', 'fc00::1', 'fd12:3456::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:192.168.0.1', '::ffff:7f00:1', '64:ff9b::7f00:1', '2001:db8::1',
    // an old-style address wrapped or tunnelled in other ways: what is inside could be this computer
    '::127.0.0.1', '::7f00:1', '::1.2.3.4', '2002:7f00:1::', '2002:c0a8:101::', '64:ff9b:1::7f00:1', '2001::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2',
    '::ffff:0:127.0.0.1', 'fec0::1', '100::1', '2001:10::1', '2001:20::1', '3fff::1', '5f00::1',
    '64:ff9b::127.0.0.1', '64:ff9b::c0a8:101', '64:ff9b:0:0:0:0:a00:1', '64:ff9b:1::808:808', 'localhost', '', 'not an address', '1.2.3', null];
  for (const a of inside) assert.equal(isPublicAddress(a), false, String(a));
  const outside = ['8.8.8.8', '1.1.1.1', '185.199.108.133', '172.15.0.1', '172.32.0.1', '100.63.0.1', '100.128.0.1', '169.253.0.1', '192.167.1.1',
    '2606:4700:4700::1111', '2a00:1450:4001::200e', '::ffff:8.8.8.8',
    // a network with only new-style addresses reaches every old-style site through 64:ff9b::/96: judged by the address inside
    '64:ff9b::808:808', '64:ff9b::8.8.8.8', '64:FF9B::b9c7:6c85'];
  for (const a of outside) assert.equal(isPublicAddress(a), true, a);
});

test('only an https address without a password is accepted', () => {
  for (const bad of ['', '   ', 'words.csv', 'http://example.com/a.csv', 'ftp://example.com/a.csv', 'file:///etc/passwd', 'javascript:alert(1)',
    'https://me:secret@example.com/a.csv', 'https://me@example.com/a.csv', 'https://example.com/' + 'a'.repeat(2000), null]) {
    assert.throws(() => checkLink(bad), (e) => e.status === 400 && e.message.length > 10, String(bad));
  }
  assert.equal(checkLink('  https://Example.com/my%20words.csv?x=1 ').href, 'https://example.com/my%20words.csv?x=1');
  assert.equal(checkLink('https://example.com/w.csv?#top').href, 'https://example.com/w.csv');
  // an address that says by itself that it is inside: refused here already, with the reason
  for (const inside of ['https://127.0.0.1/w.csv', 'https://[::1]:4747/', 'https://192.168.1.1/', 'https://localhost:4747/api/export', 'https://app.localhost/', 'https://[::ffff:10.0.0.1]/']) {
    assert.throws(() => checkLink(inside), (e) => e.status === 400 && e.inside === true && /your own computer or network/.test(e.message), inside);
  }
  assert.equal(checkLink('https://8.8.8.8/w.csv').hostname, '8.8.8.8');
  // "example.com." with the final dot is the same site, and so the same list and the same yes
  assert.equal(checkLink('https://Example.com./w.csv').href, 'https://example.com/w.csv');
  assert.throws(() => checkLink('https://./w.csv'), (e) => e.status === 400);
  // something that is not text is not an address (a list of addresses must not be read as one)
  for (const odd of [['https://example.com/a.csv'], { href: 'https://example.com/' }, 5, true]) assert.throws(() => checkLink(odd), (e) => e.status === 400, JSON.stringify(odd));
});

// ---------- the download, with the internet played by the test ----------
const PUBLIC = '93.184.216.34', OTHER = '151.101.1.1';
/** A pretend internet: `book` says which name is which addresses, `sites` what each address answers. Records every connection made. */
function internet(book, sites) {
  const calls = [];
  return {
    calls,
    resolve: async (name) => {
      const found = book[name];
      if (!found) throw new Error('ENOTFOUND');
      const list = typeof found === 'function' ? found() : found;
      return list.map((address) => ({ address, family: address.includes(':') ? 6 : 4 }));
    },
    request: async (url, to, headers, { max, signal }) => {
      calls.push({ url: url.href, to: to.address, headers });
      const answer = sites[url.href];
      if (!answer) return { status: 404, headers: {}, body: Buffer.alloc(0) };
      return typeof answer === 'function' ? answer({ headers, max, signal }) : answer;
    },
  };
}
const file = (text, headers = {}) => ({ status: 200, headers, body: Buffer.from(text) });
const moved = (to, status = 302) => ({ status, headers: { location: to }, body: Buffer.alloc(0) });

test('a download connects to the address that was checked, and says nothing about you', async () => {
  const net = internet({ 'lists.example': [PUBLIC] }, { 'https://lists.example/w.csv': file('Word\n你好\n', { etag: '"v1"', 'last-modified': 'Mon, 01 Jan 2026 00:00:00 GMT' }) });
  const got = await download('https://lists.example/w.csv', { max: 1000, ...net });
  assert.equal(got.bytes.toString(), 'Word\n你好\n');
  assert.deepEqual([got.etag, got.modified, got.from], ['"v1"', 'Mon, 01 Jan 2026 00:00:00 GMT', 'https://lists.example/w.csv']);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].to, PUBLIC);
  const sent = net.calls[0].headers;
  assert.deepEqual(Object.keys(sent).sort(), ['accept', 'accept-encoding', 'user-agent']); // no cookie, no referer, nothing else
  assert.equal(sent['accept-encoding'], 'identity');
  assert.equal(sent['user-agent'], 'word list reader'); // says what is asking, and not which app
  assert.doesNotMatch(JSON.stringify(sent), /@|\/Users\//);
});

test('a name that stands for an address inside your network is refused before anything is asked', async () => {
  for (const inside of [['127.0.0.1'], ['192.168.1.1'], ['::1'], ['169.254.169.254'], [PUBLIC, '10.0.0.1']]) { // one inside address among public ones is enough
    const net = internet({ 'sneaky.example': inside }, { 'https://sneaky.example/w.csv': file('Word\n你好\n') });
    await fails(() => download('https://sneaky.example/w.csv', { max: 1000, ...net }), 400, /points to your own computer or network/);
    assert.equal(net.calls.length, 0, inside.join());
  }
  // and an address written as numbers, with no name to look up
  for (const url of ['https://127.0.0.1/w.csv', 'https://[::1]:4747/w.csv', 'https://192.168.0.10/w.csv', 'https://localhost.localdomain.example/']) {
    const net = internet({ 'localhost.localdomain.example': ['127.0.0.1'] }, {});
    await fails(() => download(url, { max: 1000, ...net }), 400, /your own computer or network/);
    assert.equal(net.calls.length, 0, url);
  }
});

test('a name that changes its address between the check and the connection gains nothing (DNS rebinding)', async () => {
  let asked = 0;
  // the first lookup gives a public address, every later one this computer
  const net = internet({ 'turncoat.example': () => (asked++ ? ['127.0.0.1'] : [PUBLIC]) }, { 'https://turncoat.example/w.csv': file('Word\n你好\n') });
  await download('https://turncoat.example/w.csv', { max: 1000, ...net });
  assert.equal(asked, 1);                 // looked up once only
  assert.equal(net.calls[0].to, PUBLIC);  // and connected to what that lookup said
});

test('a site with several addresses is tried at the next one when the first cannot be connected to', async () => {
  const tried = [];
  const net = {
    resolve: async () => [{ address: PUBLIC, family: 4 }, { address: OTHER, family: 4 }],
    request: async (_url, to) => { tried.push(to.address); if (to.address === PUBLIC) throw new Error('ECONNREFUSED'); return file('Word\n你好\n'); },
  };
  assert.equal((await download('https://two.example/w.csv', { max: 1000, ...net })).bytes.toString(), 'Word\n你好\n');
  assert.deepEqual(tried, [PUBLIC, OTHER]);
  // an answer of any kind is an answer: "not found" at the first address is not a reason to try the second
  tried.length = 0;
  net.request = async (_url, to) => { tried.push(to.address); return { status: 404, headers: {}, body: Buffer.alloc(0) }; };
  await fails(() => download('https://two.example/w.csv', { max: 1000, ...net }), 502, /There’s no file at this link/);
  assert.deepEqual(tried, [PUBLIC]);
  // the first never answers: it gets its share of the time, not all of it, and the second is still tried
  tried.length = 0;
  net.request = (_url, to, _headers, { signal }) => { tried.push(to.address);
    return to.address === PUBLIC ? new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted')))) : Promise.resolve(file('Word\n你好\n')); };
  assert.equal((await download('https://two.example/w.csv', { max: 1000, timeLimit: 400, ...net })).bytes.toString(), 'Word\n你好\n');
  assert.deepEqual(tried, [PUBLIC, OTHER]);
  // none of them can be connected to
  tried.length = 0;
  net.request = async (_url, to) => { tried.push(to.address); throw new Error('ECONNREFUSED'); };
  await fails(() => download('https://two.example/w.csv', { max: 1000, ...net }), 502, /Couldn’t reach (two|a)\.example\. Check your internet connection/);
  assert.deepEqual(tried, [PUBLIC, OTHER]);
});

test('every redirect is checked like the first address', async () => {
  const book = { 'a.example': [PUBLIC], 'b.example': [OTHER], 'inside.example': ['192.168.1.1'] };
  // followed, to another site, and the answer says where the file came from
  let net = internet(book, { 'https://a.example/w': moved('https://b.example/raw/w.csv', 301), 'https://b.example/raw/w.csv': file('Word\n你好\n') });
  // …but only to a site you have said yes to: without that the second site is never contacted, and the refusal names it
  await assert.rejects(() => download('https://a.example/w', { max: 1000, ...net }), (e) => e.status === 409 && e.askTrust === 'b.example');
  assert.deepEqual(net.calls.map((c) => c.to), [PUBLIC]);
  net.calls.length = 0;
  const everywhere = () => true;
  const got = await download('https://a.example/w', { max: 1000, mayGo: (site) => site === 'b.example', ...net });
  assert.equal(got.from, 'https://b.example/raw/w.csv');
  assert.deepEqual(got.sites, ['a.example', 'b.example']);
  assert.deepEqual(net.calls.map((c) => c.to), [PUBLIC, OTHER]);
  // a relative one is read against the address it came from
  net = internet(book, { 'https://a.example/x/w': moved('../y/w.csv', 307), 'https://a.example/y/w.csv': file('Word\n你好\n') });
  assert.equal((await download('https://a.example/x/w', { max: 1000, ...net })).from, 'https://a.example/y/w.csv');
  // to a name that is inside your network: refused, and never connected to
  net = internet(book, { 'https://a.example/w': moved('https://inside.example/router') });
  await fails(() => download('https://a.example/w', { max: 1000, mayGo: everywhere, ...net }), 400, /your own computer or network/);
  assert.deepEqual(net.calls.map((c) => c.url), ['https://a.example/w']);
  // to an inside address written as numbers, to plain http, to an address with a password
  for (const to of ['https://127.0.0.1:4747/api/export', 'http://b.example/w.csv', 'https://me:pw@b.example/w.csv', 'file:///etc/passwd']) {
    net = internet(book, { 'https://a.example/w': moved(to) });
    await assert.rejects(() => download('https://a.example/w', { max: 1000, mayGo: everywhere, ...net }), (e) => e.status === 400, to);
    assert.equal(net.calls.length, 1, to);
  }
  // five hops are followed, a sixth is not
  const chain = (n) => Object.fromEntries([...Array(n).keys()].map((i) => [`https://a.example/${i}`, moved(`https://a.example/${i + 1}`)]));
  net = internet(book, { ...chain(5), 'https://a.example/5': file('Word\n你好\n') });
  assert.equal((await download('https://a.example/0', { max: 1000, ...net })).from, 'https://a.example/5');
  net = internet(book, { ...chain(6), 'https://a.example/6': file('Word\n你好\n') });
  await fails(() => download('https://a.example/0', { max: 1000, ...net }), 502, /redirects too many times/);
  assert.equal(net.calls.length, 6);
});

test('the version you have is sent back, and "unchanged" comes with no file', async () => {
  const net = internet({ 'a.example': [PUBLIC] }, { 'https://a.example/w.csv': ({ headers }) => (
    headers['if-none-match'] === '"v1"' || headers['if-modified-since'] === 'yesterday' ? { status: 304, headers: {}, body: Buffer.alloc(0) } : file('Word\n你好\n', { etag: '"v2"' })) });
  assert.deepEqual(await download('https://a.example/w.csv', { etag: '"v1"', max: 1000, ...net }), { unchanged: true });
  assert.deepEqual(await download('https://a.example/w.csv', { modified: 'yesterday', max: 1000, ...net }), { unchanged: true });
  assert.equal((await download('https://a.example/w.csv', { etag: '"v0"', max: 1000, ...net })).etag, '"v2"');
});

test('what goes wrong with a download is said in words, never thrown as a crash', async () => {
  const book = { 'a.example': [PUBLIC], 'empty.example': [] };
  const net = (sites) => internet(book, sites);
  await fails(() => download('https://nowhere.example/w.csv', { max: 1000, ...net({}) }), 502, /Couldn’t find nowhere\.example/);
  await fails(() => download('https://empty.example/w.csv', { max: 1000, ...net({}) }), 502, /Couldn’t find empty\.example/);
  await fails(() => download('https://a.example/gone.csv', { max: 1000, ...net({}) }), 502, /There’s no file at this link/);
  // a server that answered, only not with a file, is told apart from being offline: the change check reports the one and keeps quiet about the other
  await assert.rejects(() => download('https://a.example/gone.csv', { max: 1000, ...net({}) }), (e) => e.answered === true);
  await assert.rejects(() => download('https://nowhere.example/w.csv', { max: 1000, ...net({}) }), (e) => e.answered === undefined);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': { status: 403, headers: {}, body: Buffer.alloc(0) } }) }), 502, /sign in/);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': { status: 500, headers: {}, body: Buffer.alloc(0) } }) }), 502, /a\.example didn’t send the file \(error 500\)/);
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': () => { throw new Error('ECONNRESET'); } }) }), 502, /Couldn’t reach (two|a)\.example\. Check your internet connection/);
  // a server that never answers: given up after the time limit
  const never = ({ signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new Error('aborted'))));
  await fails(() => download('https://a.example/w', { max: 1000, timeLimit: 30, ...net({ 'https://a.example/w': never }) }), 502, /took too long/);
  // a name whose lookup never answers: the time limit covers that too
  const stuck = { resolve: () => new Promise(() => {}), request: () => assert.fail('must not connect') };
  await fails(() => download('https://slow-name.example/w', { max: 1000, timeLimit: 30, ...stuck }), 502, /took too long/);
  // a redirect that names no address
  await fails(() => download('https://a.example/w', { max: 1000, ...net({ 'https://a.example/w': moved('https://') }) }), 502, /redirects to something that isn’t a web address/);
});

test('a real connection goes to the checked address only, and gives up on a file larger than the limit', async () => {
  // The one test with real connections, to a server of its own on this computer (plain http: it has no
  // certificate). The names used do not exist anywhere, so an answer proves the connection went to the
  // address handed over and that the name was never looked up.
  const http = await import('node:http');
  const seen = [];
  const server = http.createServer((req, res) => {
    seen.push({ host: req.headers.host, cookie: req.headers.cookie, agent: req.headers['user-agent'] });
    if (req.url === '/small') { res.writeHead(200, { etag: '"s"' }); res.end('Word\n你好\n'); return; }
    if (req.url === '/moved') { res.writeHead(302, { location: 'https://elsewhere.example/' }); res.end('a body nobody should read'); return; }
    if (req.url === '/honest') { res.writeHead(200, { 'content-length': 5000 }); res.end('x'.repeat(5000)); return; }
    res.writeHead(200); // '/endless': no size announced, and the bytes just keep coming
    res.on('error', () => {});
    const more = () => { if (res.destroyed) return; if (res.write('x'.repeat(400))) setImmediate(more); else res.once('drain', more); };
    more();
  });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  const here = { address: '127.0.0.1', family: 4 };
  const get = (path, max) => ask(new URL(`https://no-such-name.invalid:${server.address().port}${path}`), here, { 'user-agent': 'test' },
    { max, signal: AbortSignal.timeout(5000), transport: http });
  try {
    const small = await get('/small', 1000);
    assert.deepEqual([small.status, small.body.toString(), small.headers.etag], [200, 'Word\n你好\n', '"s"']);
    assert.match(seen[0].host, /^no-such-name\.invalid:/); // the server is told the name, and reached by the address
    assert.equal(seen[0].cookie, undefined);
    const moved = await get('/moved', 1000);
    assert.deepEqual([moved.status, moved.headers.location, moved.body.length], [302, 'https://elsewhere.example/', 0]);
    await assert.rejects(() => get('/honest', 1000), (e) => e.status === 502 && e.tooLarge === true && /too large for a word list/.test(e.message));
    await assert.rejects(() => get('/endless', 100000), (e) => e.status === 502 && e.tooLarge === true);
    assert.equal((await get('/honest', 5000)).body.length, 5000); // exactly the limit is still fine
    // and download() passes the refusal on as it is
    const net = { resolve: async () => [{ address: PUBLIC, family: 4 }], request: (url, _to, headers, o) => ask(new URL(`https://x.invalid:${server.address().port}${url.pathname}`), here, headers, { ...o, transport: http }) };
    await assert.rejects(() => download('https://big.example/endless', { max: 50000, ...net }), (e) => e.status === 502 && e.tooLarge === true);
    assert.equal((await download('https://big.example/small', { max: 50000, ...net })).bytes.toString(), 'Word\n你好\n');
  } finally { server.closeAllConnections(); await new Promise((done) => server.close(done)); }
});

// ---------- the file, read as a word list ----------
const LINK = 'https://lists.example/my-words.csv';
// In the order its author wrote it; one word with no meaning, one repeated, one that is no word, one with pinyin that does not fit.
const FILE = '\uFEFF中文;拼音;English\n葡萄;pútao;grape\n的;de;of\n你好;;\n香蕉;wrong;banana\n葡萄;pútao;grape again\nnot a word;x;y\n草莓;cǎoméi;strawberry\n';

test('a file from a link is read like a file you import: its own order, missing parts filled in, the rest said', () => {
  const list = readLinkList(FILE);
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

// ---------- the list in the deck ----------
const play = (text = FILE, extra = {}) => async () => ({ text, etag: '', modified: '', ...extra });
/** Runs the body, then removes every list, card and remembered site. */
async function clean(fn) {
  const before = getSettings(db);
  setSettings({ newPerDay: 12, listNewPerDay: 9, oneNewLimit: false, directions: 'both', linkHosts: [] });
  try { await fn(); } finally {
    for (const l of db.prepare('SELECT id FROM word_lists').all()) removeList(l.id, db);
    for (const n of db.prepare('SELECT id FROM notes').all()) deleteNote(n.id, db);
    db.exec('DELETE FROM list_changes');
    setSettings({ newPerDay: before.newPerDay, listNewPerDay: before.listNewPerDay, oneNewLimit: before.oneNewLimit, directions: before.directions, linkHosts: [] });
  }
}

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
    return { text: FILE, etag: '', modified: '', from: 'https://cdn.example/x.csv', sites: ['lists.example', 'cdn.example'] };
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

test('the link of a Google Sheet, as copied from the browser, leads to the sheet as a CSV file', () => clean(async () => {
  const id = '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms', from = [];
  const download = async (url, _etag, _modified, mayGo) => { from.push([url, mayGo('doc-08-4o-sheets.googleusercontent.com'), mayGo('evil.googleusercontent.com')]); return { text: FILE }; };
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
  const added = await addLink(`https://docs.google.com/spreadsheets/d/${id}/edit?usp=sharing`, { name: 'Sheet', download: async () => ({ text: FILE, from: 'https://doc-08-4o-sheets.googleusercontent.com/export/x' }) }, db);
  await fails(() => addLink(`https://docs.google.com/spreadsheets/d/${id}/view`, { name: 'Again', download }, db), 409, /already have/);
  const row = listLists(quietDay(), db).lists.find((l) => l.id === added.id);
  assert.deepEqual([row.sourceUrl, row.siteAgreed, row.askSite], [`https://docs.google.com/spreadsheets/d/${id}/export?format=csv`, true, null]);
  assert.deepEqual(getSettings(db).linkHosts, ['docs.google.com']); // Google's second address is covered, not remembered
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
  const added = await addLink(LINK, { name: '  Class\u200B  ', trust: true, download: play(FILE, { etag: '"v1"', modified: 'Mon' }) }, db);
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

test('a linked list is asked for changes with whatever its server gives: a fingerprint, a date, or neither', () => clean(async () => {
  const now = quietDay();
  const asked = [];
  let answer = () => ({ unchanged: true });
  const source = async (entry, etag, modified) => { asked.push({ url: entry.url, link: entry.link, etag, modified }); return answer(); };

  // 1. a server that gives a fingerprint: it is sent back
  const withTag = await addLink(LINK, { name: 'Tagged', trust: true, download: play(FILE, { etag: '"v1"' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, withTag.id);
  assert.equal(await checkLists({ download: source, now: now + MIN }, db), 0);
  assert.equal(asked.length, 0); // asked a moment ago: not yet
  assert.equal(await checkLists({ download: source, now: now + HOUR }, db), 0);
  assert.deepEqual(asked.pop(), { url: LINK, link: true, etag: '"v1"', modified: '' });

  // a changed file waits, and is taken in only when you say so; the new fingerprint and date are kept
  const CHANGED = FILE.replace('草莓;cǎoméi;strawberry', '草莓;cǎoméi;a strawberry').replace('的;de;of\n', '') + '西瓜;xīguā;watermelon\n';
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
  const withDate = await addLink(LINK, { name: 'Dated', download: play(FILE, { modified: 'Mon, 01 Jan 2026 00:00:00 GMT' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, withDate.id);
  asked.length = 0;
  await checkLists({ download: source, now: now + HOUR }, db);
  assert.deepEqual(asked.pop(), { url: LINK, link: true, etag: '', modified: 'Mon, 01 Jan 2026 00:00:00 GMT' });
  removeList(withDate.id, db);

  // 3. a server that gives neither: the whole file would have to be downloaded, so once a day, or when you ask
  const bare = await addLink(LINK, { name: 'Bare', download: play(FILE) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now, bare.id);
  asked.length = 0;
  answer = () => ({ text: FILE, etag: '', modified: '' });
  await checkLists({ download: source, now: now + 5 * HOUR }, db);
  assert.equal(asked.length, 0);                                       // not within the day
  await checkLists({ download: source, now: now + 5 * HOUR, force: true }, db);
  assert.equal(asked.length, 1);                                       // "Check for changes now" does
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

test('a list from a link never rewords a card you already have', () => clean(async () => {
  // a ready-made list has two of the words; one of your own cards a third
  const HSK = 'No.,Word,Pinyin,Meaning\n1,葡萄,pútao,grapes (HSK)\n2,你好,nǐhǎo,hello (HSK)\n';
  await fetchList('hsk-1', { download: async () => HSK }, db);
  const own = createNote({ hanzi: '草莓', english: 'my strawberry' }, db);
  const now = quietDay();
  feedLists(now, db);
  const card = (hanzi) => db.prepare('SELECT english, pinyin, needs_check AS flagged, source FROM notes WHERE hanzi = ?').get(hanzi);
  const before = { grape: { ...card('葡萄') }, hello: { ...card('你好') } };
  assert.equal(before.grape.english, 'grapes (HSK)');
  // the linked file gives 葡萄 another meaning, and 你好 none at all (so the dictionary's guess)
  const first = await addLink(LINK, { name: 'Class', trust: true, download: play() }, db);
  assert.deepEqual({ ...card('葡萄') }, before.grape);  // not "grapes (HSK); grape"
  assert.deepEqual({ ...card('你好') }, before.hello);   // and no dictionary guess added to a real meaning
  assert.equal(getNote(own.id ?? own, db).english, 'my strawberry');
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === first.id).fetched.merged, []); // nothing to announce
  // a second linked list with other wording changes nothing on the first one's cards either
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card('香蕉').english, 'banana');
  await addLink('https://lists.example/second.csv', { name: 'Second', download: play('Word,Meaning\n香蕉,a yellow fruit\n的,possessive\n') }, db);
  assert.equal(card('香蕉').english, 'banana');
  assert.equal(card('的').english, 'of');
  // a ready-made list fetched later leaves it alone too: the linked list gave a meaning of its own, and you may be learning it
  await fetchList('hsk-2', { download: async () => 'No.,Word,Pinyin,Meaning\n1,香蕉,xiāngjiāo,banana (HSK)\n' }, db);
  assert.equal(card('香蕉').english, 'banana');
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === 'hsk-2').fetched.merged, []);
}));

test('a ready-made list replaces the dictionary’s guess on a card, and nothing else', () => clean(async () => {
  const now = quietDay();
  const card = (hanzi) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE hanzi = ?').get(hanzi) });
  const hsk = (rows) => async () => ({ text: 'No.,Word,Pinyin,Meaning\n' + rows.map((r, i) => `${i + 1},${r}`).join('\n') + '\n', etag: `"${rows.length}"`, modified: '' });
  const HSK1 = ['你好,nǐhǎo,hello (HSK)', '葡萄,pútao,grapes (HSK)', '香蕉,xiāngjiāo,banana (HSK)', '苹果,píngguǒ,apple (HSK)'];
  // three words without a meaning (the dictionary's guess, marked "check") and one with its own
  const first = await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n你好,\n葡萄,grape\n香蕉,\n西瓜,\n') }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card('你好').flagged, 1);
  // saving a card by hand takes the "check" flag off, also with the meaning unchanged: it is no longer a guess
  const banana = db.prepare("SELECT id, pinyin, english FROM notes WHERE hanzi = '香蕉'").get();
  updateNote(banana.id, { hanzi: '香蕉', pinyin: banana.pinyin, english: banana.english }, db);
  assert.deepEqual(card('香蕉'), { english: banana.english, flagged: 0 });
  const melon = card('西瓜');
  await fetchList('hsk-1', { download: hsk(HSK1) }, db);
  assert.deepEqual([card('你好'), card('葡萄').english, card('香蕉').english, card('西瓜')], [{ english: 'hello (HSK)', flagged: 0 }, 'grape', banana.english, melon]);
  // the page is told which cards were replaced
  assert.deepEqual(listLists(now, db).lists.find((l) => l.id === 'hsk-1').fetched.merged.map((m) => [m.hanzi, m.after, m.replaced]), [['你好', 'hello (HSK)', true]]);
  // a word that becomes a card only now takes the ready-made meaning from the start
  await addLink('https://lists.example/late.csv', { name: 'Late', download: play('Word,Meaning\n苹果,\n') }, db);
  feedLists(now, db);
  assert.deepEqual(card('苹果'), { english: 'apple (HSK)', flagged: 0 });
  // a ready-made list that gains the word later, in an update: the replacement is shown like any other change
  await checkLists({ download: async (entry) => (entry.id === 'hsk-1' ? hsk([...HSK1, '西瓜,xīguā,watermelon (HSK)'])() : { unchanged: true }), now: now + DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card, i.cardAfter]), [['西瓜', 'updated', 'xī guā · watermelon (HSK)']]);
  applyListUpdate('hsk-1', now + DAY, db);
  assert.deepEqual(card('西瓜'), { english: 'watermelon (HSK)', flagged: 0 });
  // the linked list later gives 你好 a meaning of its own: the card says what the ready-made list says, so it is kept
  await checkLists({ download: async (entry) => (entry.url === LINK ? { text: 'Word,Meaning\n你好,hi there\n葡萄,grape\n香蕉,\n西瓜,\n', etag: '', modified: '' } : { unchanged: true }), now: now + 2 * DAY, force: true }, db);
  assert.deepEqual(listUpdate(first.id, db).items.map((i) => [i.hanzi, i.card]), [['你好', 'kept']]);
  applyListUpdate(first.id, now + 2 * DAY, db);
  assert.equal(card('你好').english, 'hello (HSK)');
}));

test('a new card takes its wording from the list that makes it, however it is made', () => clean(async () => {
  const now = quietDay();
  const card = (hanzi) => ({ ...db.prepare('SELECT english, needs_check AS flagged FROM notes WHERE hanzi = ?').get(hanzi) });
  // the ready-made list is added first, and has every word
  await fetchList('hsk-1', { download: async () => 'No.,Word,Pinyin,Meaning\n1,葡萄,pútao,grape (HSK)\n2,香蕉,xiāngjiāo,banana (HSK)\n3,西瓜,xīguā,watermelon (HSK)\n4,苹果,píngguǒ,apple (HSK)\n5,草莓,cǎoméi,strawberry (HSK)\n' }, db);
  updateList('hsk-1', { paused: true }, db); // so that every card below is made by the linked list
  const TEACHER = 'Word,Meaning\n葡萄,grape (teacher)\n香蕉,banana (teacher)\n西瓜,watermelon (teacher)\n苹果,\n草莓,strawberry (teacher)\n';
  const seen = await previewLink(LINK, { trust: true, download: play(TEACHER) }, db);
  assert.equal(seen.sample[0].english, 'grape (teacher)');
  const { id } = await addLink(LINK, { name: 'Class', trust: true, download: play(TEACHER) }, db);
  // the check, both answers
  judgeWord(id, '香蕉', true, now, db);
  judgeWord(id, '西瓜', false, now, db);
  assert.deepEqual([card('香蕉').english, card('西瓜').english], ['banana (teacher)', 'watermelon (teacher)']);
  // "More now": the card says what the preview said, not what the list added earlier says
  moreNow(id, now, db);
  assert.equal(card('葡萄').english, 'grape (teacher)');
  // the daily words: the word without a meaning takes the ready-made one, the other its own
  db.exec('DELETE FROM notes');
  updateList(id, { paused: false }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now + DAY, db);
  assert.deepEqual([card('葡萄'), card('苹果'), card('草莓').english], [{ english: 'grape (teacher)', flagged: 0 }, { english: 'apple (HSK)', flagged: 0 }, 'strawberry (teacher)']);
  // and a card the ready-made list makes says what that list says
  db.exec('DELETE FROM notes');
  updateList(id, { paused: true }, db); updateList('hsk-1', { paused: false }, db);
  feedLists(now + 2 * DAY, db);
  assert.equal(card('葡萄').english, 'grape (HSK)');
}));

test('a card that follows a ready-made list keeps following it, whatever a linked list says later', () => clean(async () => {
  const now = quietDay();
  const card = () => ({ ...db.prepare("SELECT english, needs_check AS flagged FROM notes WHERE hanzi = '葡萄'").get() });
  const hsk = (meaning, etag) => async (entry) => (entry.id === 'hsk-1' ? { text: `No.,Word,Pinyin,Meaning\n1,葡萄,pútao,${meaning}\n`, etag, modified: '' } : { unchanged: true });
  const link = (meaning) => async (entry) => (entry.url === LINK ? { text: `Word,Meaning\n葡萄,${meaning}\n`, etag: '', modified: '' } : { unchanged: true });
  // a linked list with no meaning makes the card; the ready-made list replaces the guess
  const { id } = await addLink(LINK, { name: 'Class', trust: true, download: play('Word,Meaning\n葡萄,\n') }, db);
  setSettings({ listNewPerDay: 40 });
  feedLists(now, db);
  assert.equal(card().flagged, 1);
  await fetchList('hsk-1', { download: hsk('grape (HSK)', '"1"') }, db);
  assert.deepEqual(card(), { english: 'grape (HSK)', flagged: 0 });
  // the linked list gains a meaning of its own, and the update is taken in: the card says what HSK says, so it is kept
  await checkLists({ download: link('grape (teacher)'), now: now + DAY, force: true }, db);
  assert.deepEqual(listUpdate(id, db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'kept']]);
  applyListUpdate(id, now + DAY, db);
  assert.equal(card().english, 'grape (HSK)');
  // the ready-made list corrects its meaning: the card was following it, so it takes the correction
  await checkLists({ download: hsk('grape (HSK corrected)', '"2"'), now: now + 2 * DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card, i.cardAfter]), [['葡萄', 'updated', 'pú tao · grape (HSK corrected)']]);
  applyListUpdate('hsk-1', now + 2 * DAY, db);
  assert.deepEqual(card(), { english: 'grape (HSK corrected)', flagged: 0 });
  // the other way round: a card saying what the linked list gave it follows that list, and not the ready-made one
  db.exec('DELETE FROM notes');
  updateList('hsk-1', { paused: true }, db);
  feedLists(now + 3 * DAY, db);
  assert.equal(card().english, 'grape (teacher)');
  await checkLists({ download: hsk('grape (HSK again)', '"3"'), now: now + 4 * DAY, force: true }, db);
  assert.deepEqual(listUpdate('hsk-1', db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'edited']]);
  applyListUpdate('hsk-1', now + 4 * DAY, db);
  await checkLists({ download: link('grape (new teacher)'), now: now + 5 * DAY, force: true }, db);
  assert.deepEqual(listUpdate(id, db).items.map((i) => [i.hanzi, i.card]), [['葡萄', 'updated']]);
  applyListUpdate(id, now + 5 * DAY, db);
  assert.equal(card().english, 'grape (new teacher)');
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

test('what is wrong with a list’s source is said on the list, and forgotten with the list', () => clean(async () => {
  const now = quietDay() + 800 * DAY; // a time no other test uses
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(FILE, { etag: '"v1"' }) }, db);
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
  const again = await addLink(LINK, { name: 'Class', download: play(FILE, { etag: '"v1"' }) }, db);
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
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(FILE, { etag: '"v1"' }) }, db);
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

test('a long list is read in steps, so the app can answer other requests meanwhile', () => clean(async () => {
  setSettings({ linkHosts: ['lists.example'] });
  const lines = ['Word'];
  for (let i = 0; lines.length <= 3000; i++) lines.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))}`);
  let others = 0, running = true;
  const other = () => { others++; if (running) setImmediate(other); }; // stands for other requests waiting their turn
  setImmediate(other);
  const seen = await previewLink(LINK, { download: play(lines.join('\n')) }, db);
  running = false;
  assert.ok(seen.counts.words > 2500);
  assert.ok(others >= 5, `other work got ${others} turns while the list was read`);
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
  const added = await addLink(LINK, { name: 'Class', trust: true, download: play(FILE, { etag: '"v1"' }) }, db);
  db.prepare('UPDATE word_lists SET checked_at = ? WHERE id = ?').run(now - DAY, added.id);
  let tries = 0;
  const dead = async () => { tries++; throw new Error('offline'); };
  for (let i = 0; i < 5; i++) await checkLists({ download: dead, now: now + i * 1000 }, db); // five pages opened in five seconds
  assert.equal(tries, 1);
  await checkLists({ download: dead, now: now + 5000, force: true }, db);                     // "Check for changes now" always asks
  assert.equal(tries, 2);
  await checkLists({ download: dead, now: now + 11 * MIN }, db);                              // and after the pause it is tried again
  assert.equal(tries, 3);
  // back again: asked, and the pause is over
  let asked = 0;
  await checkLists({ download: async () => { asked++; return { unchanged: true }; }, now: now + 22 * MIN }, db);
  assert.equal(asked, 1);
}));

// ---------- an older deck, and the routes ----------
test('a deck from before this version gains the two columns and keeps its lists', () => {
  const old = new DatabaseSync(':memory:');
  old.exec(`CREATE TABLE word_lists(id TEXT PRIMARY KEY, title TEXT NOT NULL, tag TEXT NOT NULL, placement INTEGER NOT NULL DEFAULT 0,
    paused INTEGER NOT NULL DEFAULT 0, added_at INTEGER NOT NULL, notice TEXT NOT NULL DEFAULT '', etag TEXT NOT NULL DEFAULT '',
    checked_at INTEGER NOT NULL DEFAULT 0, pending TEXT NOT NULL DEFAULT '');
    INSERT INTO word_lists(id, title, tag, added_at, etag) VALUES('hsk-1', 'HSK 1', 'HSK 1', 5, '"abc"');
    PRAGMA user_version = 8;`);
  migrate(old);
  assert.deepEqual({ ...old.prepare('SELECT id, etag, url, modified FROM word_lists').get() }, { id: 'hsk-1', etag: '"abc"', url: '', modified: '' });
  assert.equal(old.prepare('PRAGMA user_version').get().user_version, 9);
  migrate(old); // again: nothing to do, and no error
  old.close();
});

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

test('through the server, with the internet played: both site questions, the size question, and the stored list', () => clean(() => withServer(async ({ base }) => {
  const post = async (path, body) => {
    const res = await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  const huge = ['Word,Meaning'];
  for (let i = 0; huge.length <= 20001; i++) huge.push(`${String.fromCodePoint(0x4e00 + Math.floor(i / 200))}${String.fromCodePoint(0x5000 + (i % 200))},word ${i}`);
  const net = internet({ 'short.example': [PUBLIC], 'files.example': [OTHER] }, {
    'https://short.example/w': moved('https://files.example/words.csv'),
    'https://files.example/words.csv': file(FILE, { etag: '"v1"' }),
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

test('"Check for changes now" pressed while the background check is running waits for it, and reports what was found', () => clean(() => withServer(async ({ base }) => {
  const post = async (path, body = {}) => (await fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
  let slow = 0, answer = file(FILE, { etag: '"v1"' });
  const net = internet({ 'files.example': [PUBLIC] }, { 'https://files.example/words.csv': async () => { if (slow) await new Promise((r) => setTimeout(r, slow)); return answer; } });
  playNetwork(net);
  const had = process.env.MANDARIN_NO_LIST_CHECK;
  try {
    const added = await post('/api/lists/link', { url: 'https://files.example/words.csv', name: 'Class', trust: ['files.example'] });
    assert.equal(added.total, 5);
    // the source changes, and is slow to answer
    db.prepare('UPDATE word_lists SET checked_at = 0').run();
    answer = file(FILE + '西瓜;xīguā;watermelon\n', { etag: '"v2"' });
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
