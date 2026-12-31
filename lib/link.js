// Downloading a file from an address you typed (a word list from a link, lib/wordlists.js).
//
// The catalogue's lists come from one address written in the code. A link is different: the app is
// asked to go wherever the text says, and "wherever" includes places it should never go. The app
// runs on your computer, so a request it makes comes from inside your home network: an address
// such as https://192.168.1.1/ would reach your router, and https://localhost:4747/ the app itself.
// Somebody who talks you into pasting a link could use the app to look at things only your
// computer can see. So before anything is asked for:
//
//   1. https only            the answer cannot be read or changed on the way
//   2. no name and password  in the address (https://me:secret@…): they would be sent along
//   3. a public address      the name is looked up first (DNS turns "example.com" into numbers), and
//                            the request is refused if the numbers belong to this computer or to a
//                            home or company network
//   4. that very address     the connection then goes to the numbers that were checked. Looking
//                            the name up a second time could give other numbers than the first
//                            (a trick known as DNS rebinding), so it is not looked up again
//   5. every hop             a server may answer "it has moved, go there" (a redirect). Each such
//                            address goes through 1 to 4 again, and there may be five at most. One
//                            that leads to another site is followed only if you agreed to that site
//   6. a size and a time     the bytes are counted as they arrive, and the whole thing may take
//                            half a minute
//
// What comes back is bytes. Nothing in them is ever run: lib/csv.js reads them as text.
// Nothing about you is sent: no cookies, no name, only the address and a fixed description of the app.
import https from 'node:https';
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import { httpError } from './errors.js';

const MAX_HOPS = 5;
const TIME_LIMIT = 30000; // milliseconds, for the whole download, redirects included
const MAX_ADDRESS = 2000; // characters: longer than any real address

// Addresses that are not on the public internet. Each line is a block: "10.0.0.0/8" means every
// address whose first 8 bits are those of 10.0.0.0, that is 10.anything.
const INSIDE = new BlockList();
for (const [block, bits] of [
  ['0.0.0.0', 8],        // "this network"
  ['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], // home and company networks
  ['100.64.0.0', 10],    // shared by an internet provider among its customers
  ['127.0.0.0', 8],      // this computer (127.0.0.1 is "localhost")
  ['169.254.0.0', 16],   // addresses computers give themselves; also where cloud machines keep their secrets
  ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], // reserved for tests and manuals
  ['224.0.0.0', 4], ['240.0.0.0', 4], // broadcasts to many, and unused
]) INSIDE.addSubnet(block, bits, 'ipv4');
for (const [block, bits] of [
  ['::', 128], ['::1', 128], // "no address", and this computer
  ['fc00::', 7],             // home and company networks
  ['fe80::', 10],            // addresses computers give themselves
  ['ff00::', 8],             // broadcasts to many
  ['fec0::', 10],            // an older kind of home network address
  ['2001:db8::', 32], ['3fff::', 20], // reserved for manuals
  // Ways of wrapping an old-style address (such as 127.0.0.1) inside a new-style one, and of tunnelling
  // to one. What is inside the wrapper could be this computer, so none of them is taken to be public.
  // (One wrapper is judged by what is inside it: see NAT64 in isPublicAddress.)
  ['::', 96], ['::ffff:0:0:0', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['2001::', 23],
  ['100::', 64], ['5f00::', 16], // a block that leads nowhere, and one for routing experiments
]) INSIDE.addSubnet(block, bits, 'ipv6');

/** Is this address (numbers, not a name) on the public internet? */
export function isPublicAddress(address) {
  let a = String(address ?? '').trim().replace(/^\[|\]$/g, '').replace(/%.*$/, ''); // [::1] and fe80::1%en0 as they may be written
  const wrapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a); // an old-style address inside a new-style one: judged as what it is
  if (wrapped) a = wrapped[1];
  const kind = isIP(a);
  if (!kind) return false; // not an address at all
  if (kind === 6 && /^::ffff:/i.test(a)) return false; // the same wrapper written in another way: not worth guessing
  if (kind === 6) {
    // NAT64: on a network that has only new-style addresses, every old-style site is reached through
    // 64:ff9b::/96, with the site's real address in the last 32 bits. Refusing the whole block would
    // refuse most of the internet there, so the address inside is taken out and judged as what it is.
    const inside = nat64(a);
    if (inside) return !INSIDE.check(inside, 'ipv4');
  }
  return !INSIDE.check(a, kind === 4 ? 'ipv4' : 'ipv6');
}

/** The old-style address inside a 64:ff9b::/96 address ("64:ff9b::808:808" -> "8.8.8.8"), or null for any other address. */
function nat64(address) {
  let text = address.toLowerCase();
  const dotted = /^(.*:)(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(text); // the tail may already be written the old way: 64:ff9b::8.8.8.8
  if (dotted) text = dotted[1] + ((Number(dotted[2]) << 8) | Number(dotted[3])).toString(16) + ':' + ((Number(dotted[4]) << 8) | Number(dotted[5])).toString(16);
  const [head, tail] = text.split('::'); // "::" stands for as many zero groups as are missing from eight
  const front = head ? head.split(':') : [], back = tail === undefined ? [] : tail ? tail.split(':') : [];
  const groups = tail === undefined ? front : [...front, ...Array(Math.max(0, 8 - front.length - back.length)).fill('0'), ...back];
  const n = groups.map((g) => parseInt(g, 16));
  if (n.length !== 8 || n.some(Number.isNaN)) return null;
  if (n[0] !== 0x64 || n[1] !== 0xff9b || n[2] || n[3] || n[4] || n[5]) return null;
  return [n[6] >> 8, n[6] & 255, n[7] >> 8, n[7] & 255].join('.');
}

const INSIDE_MESSAGE = 'That address is on this computer or on a home or company network, not on the public internet, so the app will not go there.';

/** The address as typed, checked: a URL object, or an error (400) that says what is wrong with it. */
export function checkLink(typed) {
  if (typed != null && typeof typed !== 'string') throw httpError(400, 'The address must be text.'); // a list of addresses, a number: not an address
  const text = String(typed ?? '').trim();
  if (!text) throw httpError(400, 'Paste the address of a word list first.');
  if (text.length > MAX_ADDRESS) throw httpError(400, 'That address is too long to be the address of a file.');
  let url;
  try { url = new URL(text); } catch { throw httpError(400, 'That is not a web address. It should start with https://'); }
  if (url.protocol !== 'https:') throw httpError(400, 'The address must start with https://, so that the list cannot be changed on its way to you.');
  if (url.username || url.password) throw httpError(400, 'The address has a name or a password in it (the part before @). Use an address without one.');
  if (!url.hostname) throw httpError(400, 'That is not a web address. It should start with https://');
  // The part after # never reaches a server (it tells a browser where to scroll), and a bare "?" asks
  // nothing: without them, two ways of writing one address are one address (and one list, not two).
  url.hash = '';
  if (url.search === '') url.search = '';
  // "example.com." with a dot at the end is the same site as "example.com" (the dot is the full way of writing a name)
  if (url.hostname.endsWith('.')) {
    if (url.hostname.length === 1) throw httpError(400, 'That is not a web address. It should start with https://');
    url.hostname = url.hostname.slice(0, -1);
  }
  // An address that says by itself that it is inside (numbers, or "localhost") is refused here, before
  // any question is asked about it. A name is judged later, by the numbers it turns out to stand for.
  const name = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(name) ? !isPublicAddress(name) : /(^|\.)localhost\.?$/i.test(name)) throw httpError(400, INSIDE_MESSAGE, { inside: true });
  return url;
}


/** `promise`, given up when the time limit (`signal`) runs out: a lookup has no way of being stopped, so it is left behind. */
const within = (signal, promise) => Promise.race([promise, new Promise((_, reject) => {
  if (signal.aborted) reject(new Error('aborted')); else signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
})]);

/** The numbers a name stands for: [{ address, family }]. Replaceable, so the tests can play the internet's phone book. */
const phoneBook = (name) => lookup(name, { all: true, verbatim: true });

/**
 * One request to `url`, connected to `to` ({ address, family }) and nowhere else: { status, headers, body }.
 * `body` is a Buffer, read only for an answer that carries the file (status 200) and given up as soon as
 * it passes `max` bytes. Replaceable, so the tests can play the servers.
 * `transport` is only for the tests of this very function: they run a plain server on this computer, which has no certificate.
 */
export function ask(url, to, headers, { max, signal, transport = https }) {
  return new Promise((resolve, reject) => {
    const name = url.hostname.replace(/^\[|\]$/g, '');
    const req = transport.request({
      host: name, port: url.port || 443, path: url.pathname + url.search, method: 'GET', headers, signal,
      agent: false, // a connection of its own, closed afterwards: none is kept open to be reused for another address
      servername: isIP(name) ? undefined : name, // the name the server's certificate must be for
      // The one place the name is turned into numbers for this connection: always the numbers that were checked.
      lookup: (_name, options, done) => (options?.all ? done(null, [to]) : done(null, to.address, to.family)),
    }, (res) => {
      const tooLarge = () => httpError(502, `The file at that address is larger than a word list should be (over ${Math.round(max / 1024 / 1024) || '<1'} MB), so it was not read.`, { tooLarge: true });
      if (res.statusCode !== 200) { res.resume(); resolve({ status: res.statusCode, headers: res.headers, body: Buffer.alloc(0) }); return; }
      // what the server announces is checked first, to refuse early, but not trusted: the bytes are counted as they arrive
      if (Number(res.headers['content-length']) > max) { req.destroy(); reject(tooLarge()); return; }
      const pieces = [];
      let size = 0;
      res.on('data', (piece) => {
        size += piece.length;
        if (size > max) { req.destroy(); reject(tooLarge()); } else pieces.push(piece);
      });
      res.on('end', () => resolve({ status: 200, headers: res.headers, body: Buffer.concat(pieces) }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end();
  });
}

/**
 * The internet as download() uses it: the phone book and the connection. The tests of the server's
 * routes put a pretend one here (playNetwork), so that a whole request can be tried, from the page's
 * question to the stored list, without anything leaving the computer. Called with nothing, it puts the real one back.
 */
const network = { resolve: phoneBook, request: ask };
export function playNetwork(pretend = { resolve: phoneBook, request: ask }) { Object.assign(network, pretend); }

/**
 * Downloads the file at a link, safely (the six rules at the top of this file).
 *   etag, modified  what the server said about the version you have; sent back, they let it answer
 *                   "unchanged" with no file at all
 *   max             the largest file accepted, in bytes
 *   mayGo           (site) => true if the app may follow a redirect to that site. A redirect to another
 *                   site than the one in the address is a site you were never asked about, and contacting
 *                   it shows it your internet address, so it is followed only with your yes. Without
 *                   this, only redirects within the same site are followed.
 * Returns { unchanged: true }, or { bytes, etag, modified, from, sites } where `from` is the address that
 * finally answered (another one than `typed` after a redirect) and `sites` every site that was contacted.
 * Errors carry a message for the page: 400 for an address the app will not go to, 409 with `askTrust`
 * (the site's name) for a redirect to a site not agreed to, 502 for an address that did not answer with a
 * file. A 502 has `answered: true` when a server did answer, only not with a file: that is not being offline.
 */
export async function download(typed, { etag = '', modified = '', max, mayGo = () => false, resolve = network.resolve, request = network.request, timeLimit = TIME_LIMIT } = {}) {
  const signal = AbortSignal.timeout(timeLimit);
  const headers = {
    'user-agent': 'Mandarinmaxxing (word list reader)', accept: 'text/csv, text/plain;q=0.9, */*;q=0.5',
    'accept-encoding': 'identity', // as it is, not compressed: a small compressed file can unpack into an enormous one
    ...(etag ? { 'if-none-match': etag } : {}), ...(modified ? { 'if-modified-since': modified } : {}),
  };
  let url = checkLink(typed);
  const sites = [url.hostname];
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    const name = url.hostname.replace(/^\[|\]$/g, '');
    let found;
    try { found = isIP(name) ? [{ address: name, family: isIP(name) }] : await within(signal, resolve(name)); } catch {
      if (signal.aborted) throw httpError(502, 'That address took too long to answer, so the app gave up.'); // the time limit covers looking the name up too
      throw httpError(502, `No computer called ${name} could be found. Check the address, and your internet connection.`);
    }
    if (!found.length) throw httpError(502, `No computer called ${name} could be found. Check the address, and your internet connection.`);
    // every one of them: a name may stand for several addresses, and one inside your network among them is reason enough
    if (!found.every((a) => isPublicAddress(a.address))) throw httpError(400, INSIDE_MESSAGE, { inside: true });
    let res;
    // A site may have several addresses (all of them checked above). If one cannot be connected to, the
    // next is tried, as a browser would; an answer of any kind, or a refusal of ours, ends the trying.
    // Each but the last gets only its share of the time, so that one address that never answers
    // does not use up the whole limit before the next is tried.
    for (const [i, to] of found.entries()) {
      const last = i === found.length - 1;
      const turn = last ? signal : AbortSignal.any([signal, AbortSignal.timeout(Math.ceil(timeLimit / found.length))]);
      try { res = await request(url, to, headers, { max, signal: turn }); break; } catch (e) {
        if (e.status) throw e; // already a message for the page (too large)
        if (signal.aborted) throw httpError(502, 'That address took too long to answer, so the app gave up.');
        if (last) throw httpError(502, 'The list could not be downloaded from that address. Check the address, and your internet connection.');
      }
    }
    if (res.status === 304) return { unchanged: true };
    if ([301, 302, 303, 307, 308].includes(res.status) && res.headers.location) {
      // "it has moved": the new address is checked like the first one, from the top of this loop
      let next;
      try { next = new URL(res.headers.location, url); } catch { throw httpError(502, 'That address sends the app on to something that is not an address.', { answered: true }); }
      next = checkLink(next.href);
      if (!sites.includes(next.hostname)) {
        if (!mayGo(next.hostname)) {
          throw httpError(409, `That address passes the app on to ${next.hostname}, a site you have not taken a list from before. Confirm that you want lists from that site too.`, { askTrust: next.hostname });
        }
        sites.push(next.hostname);
      }
      url = next;
      continue;
    }
    if (res.status !== 200) {
      throw httpError(502, res.status === 404 ? 'There is no file at that address (the server answered "not found").'
        : [401, 403].includes(res.status) ? 'That address wants you to sign in. The app can only read a file that anybody can open.'
          : `That address did not answer with a file (the server said ${res.status}).`, { answered: true });
    }
    const one = (value) => (Array.isArray(value) ? value[0] : value) ?? '';
    return { bytes: res.body, etag: one(res.headers.etag).slice(0, 300), modified: one(res.headers['last-modified']).slice(0, 100), from: url.href, sites };
  }
  throw httpError(502, `That address sends the app from one place to the next more than ${MAX_HOPS} times, so it gave up.`, { answered: true });
}
