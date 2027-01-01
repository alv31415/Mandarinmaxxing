// The careful download of a file from an address you typed (lib/link.js): which addresses the app
// will go to, and how it goes there. The word list such a file becomes is in lists.test.js and list-sources.test.js,
// and so is what the routes of the server refuse.
// No test touches the internet: the phone book (which name is which address) and the servers are played (list-helpers.js).
// Run all tests with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import './helpers.js'; // first: it points the app at a throwaway data folder
import { fails, PUBLIC, OTHER, internet, file, moved } from './list-helpers.js';
import { isPublicAddress, checkLink, download, ask } from '../lib/link.js';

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
