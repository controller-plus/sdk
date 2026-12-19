// ENTER CODE in the browser controller: the typed code, the lookup at controller.plus and the link
// the page joins with (web/join-code.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { typedCode, normalizeCode, joinCodeURL, lookupJoinCode, pageJoinLink, JOIN_CODE_TEXT, JOIN_CODE_API, CODE_ALPHABET, LOOKUP_TIMEOUT_MS } from '../web/join-code.mjs';
import { parseJoinURL } from '../src/protocol.mjs';

const page = (href) => new URL(href);
const LINK = 'http://192.168.1.20:4320/join#v=1&room=C093C0&token=abcdefghijklmnopqrstuv&tlsPort=4321&pin=AB%3ACD&relay=R4K7Q2~' + 't'.repeat(22);
const respond = (status, body) => async () => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

test('typing keeps capitals and digits, six at most, with S as 5 and Z as 2; a whole code ignores spaces and dashes', () => {
  assert.equal(CODE_ALPHABET, 'ABCDEFGHJKMNPQRTUVWXY23456789');
  for (const ch of '0O1ILSZ') assert.ok(!CODE_ALPHABET.includes(ch), ch);
  assert.equal(typedCode('k7m-q2x'), 'K7MQ2X');
  assert.equal(typedCode(' k7m q2x zzz'), 'K7MQ2X');
  assert.equal(typedCode('s7m-q2z'), '57MQ22', 'a typed S is 5 and a typed Z is 2, as on the code');
  assert.equal(typedCode('0O1IL k7'), '0O1ILK', 'lookalikes stay as typed, so the code reads back and is not found');
  assert.equal(typedCode('é!?'), '');
  assert.equal(typedCode(undefined), '');
  assert.equal(normalizeCode('k7m-q2x'), 'K7MQ2X');
  assert.equal(normalizeCode('K7M Q2X'), 'K7MQ2X');
  assert.equal(normalizeCode('s7m q2z'), '57MQ22');
  for (const bad of ['K7MQ2', 'K7MQ2XY', 'C093C0', 'K7MQ2O', null, 42]) assert.equal(normalizeCode(bad), null, String(bad));
});

test('the LCD words are the contract\'s', () => {
  assert.deepEqual({ ...JOIN_CODE_TEXT }, {
    title: 'TYPE THE CODE UNDER THE QR',
    checking: 'CHECKING THE CODE…',
    miss: 'CODE NOT FOUND. CHECK IT ON YOUR COMPUTER.',
    limited: 'TOO MANY TRIES. WAIT A MINUTE.',
    offline: 'NO INTERNET. SCAN THE QR INSTEAD.',
    error: "CAN'T CHECK THE CODE RIGHT NOW. SCAN THE QR INSTEAD.",
  });
  assert.equal(LOOKUP_TIMEOUT_MS, 5000);
});

test('codes are looked up at controller.plus; controller.plus itself asks its own origin', () => {
  assert.equal(JOIN_CODE_API, 'https://controller.plus/api/join-codes/');
  assert.equal(joinCodeURL('K7MQ2X', page('https://controller.plus/')), 'https://controller.plus/api/join-codes/K7MQ2X');
  assert.equal(joinCodeURL('K7MQ2X', page('https://www.controller.plus/join')), 'https://www.controller.plus/api/join-codes/K7MQ2X');
  assert.equal(joinCodeURL('K7MQ2X', page('http://192.168.1.20:4320/join')), 'https://controller.plus/api/join-codes/K7MQ2X', "a computer's own page");
  assert.equal(joinCodeURL('K7MQ2X', page('https://game.example/controller')), 'https://controller.plus/api/join-codes/K7MQ2X');
  assert.equal(joinCodeURL('K7MQ2X', page('http://controller.plus.example/')), 'https://controller.plus/api/join-codes/K7MQ2X');
});

test('the lookup answers ok with the link, miss, limited, offline or error, within 5 seconds', async () => {
  const at = page('https://controller.plus/');
  const calls = [];
  const ok = await lookupJoinCode('k7m-q2x', { page: at, online: true, fetchImpl: async (url, options) => { calls.push({ url, options }); return respond(200, { link: LINK })(); } });
  assert.deepEqual(ok, { result: 'ok', link: LINK });
  assert.equal(calls[0].url, 'https://controller.plus/api/join-codes/K7MQ2X', 'normalized before it is sent');
  assert.equal(calls[0].options.credentials, 'omit');
  assert.equal(calls[0].options.cache, 'no-store');
  assert.equal(calls[0].options.referrerPolicy, 'no-referrer');
  assert.equal(calls[0].options.method, undefined, 'a plain GET');
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(404, { error: 'not_found' }) }), { result: 'miss' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(429, { error: 'rate_limited' }) }), { result: 'limited' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(410, { error: 'gone' }) }), { result: 'miss' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(400, { error: 'invalid_code' }) }), { result: 'miss' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(503, { error: 'unavailable' }) }), { result: 'error' }, 'controller.plus answered, but not with a link');
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: respond(200, { link: 42 }) }), { result: 'error' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: async () => new Response('<html>', { status: 200 }) }), { result: 'error' });
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }), { result: 'offline' });
  let asked = 0;
  assert.deepEqual(await lookupJoinCode('K7MQ2X', { page: at, online: false, fetchImpl: async () => { asked++; } }), { result: 'offline' }, 'an offline phone asks nobody');
  assert.deepEqual(await lookupJoinCode('K7MQ2', { page: at, fetchImpl: async () => { asked++; } }), { result: 'miss' }, 'five characters are no code');
  for (const lookalike of ['K7MQ2O', 'K7MQ20', 'K7MQ2I', 'K7MQ21', 'K7MQ2L'])
    assert.deepEqual(await lookupJoinCode(lookalike, { page: at, fetchImpl: async () => { asked++; } }), { result: 'miss' }, lookalike + ': no computer has it, so nobody is asked');
  const sent = [];
  await lookupJoinCode('s7mq2z', { page: at, fetchImpl: async (url) => { sent.push(url); return respond(404, {})(); } });
  assert.deepEqual(sent, ['https://controller.plus/api/join-codes/57MQ22'], 'S and Z are sent as 5 and 2');
  assert.equal(asked, 0);
  const started = Date.now();
  const slow = await lookupJoinCode('K7MQ2X', { page: at, timeoutMs: 120, fetchImpl: (url, { signal }) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))) });
  assert.deepEqual(slow, { result: 'offline' });
  assert.ok(Date.now() - started < 1000, 'gave up at the timeout');
});

test('a link is joined as the QR it came from would be; a secure page uses the same link\'s relay room', () => {
  // A computer's own page (plain HTTP on this Wi-Fi) or a game's page: the link as it is.
  assert.deepEqual(pageJoinLink(LINK, page('http://192.168.1.20:4320/join')), { join: LINK });
  const secureLink = 'https://controller.plus/#v=1&room=R4K7Q2&token=' + 't'.repeat(22) + '&path=%2Frelay%2Fws';
  assert.deepEqual(pageJoinLink(secureLink, page('https://controller.plus/')), { join: secureLink });
  // controller.plus cannot open a plain socket to a computer's local address: the link's relay room.
  const relay = pageJoinLink(LINK, page('https://controller.plus/'));
  assert.ok(relay.join);
  const parsed = parseJoinURL(relay.join);
  assert.equal(parsed.endpoint, 'wss://controller.plus/relay/ws');
  assert.equal(parsed.room, 'R4K7Q2');
  assert.equal(parsed.token, 't'.repeat(22));
  // A room on another relay: that relay (joining it still needs controller.plus to list it).
  const listed = pageJoinLink(LINK + '&relayorigin=' + encodeURIComponent('https://na1.controller.plus'), page('https://controller.plus/'));
  assert.equal(parseJoinURL(listed.join).endpoint, 'wss://na1.controller.plus/relay/ws');
  // A relay origin that is not https is no relay: the link is opened as the phone's camera would.
  assert.deepEqual(pageJoinLink(LINK + '&relayorigin=' + encodeURIComponent('http://evil.example'), page('https://controller.plus/')), { open: LINK + '&relayorigin=' + encodeURIComponent('http://evil.example') });
  const local = 'http://192.168.1.20:4320/join#v=1&room=C093C0&token=abcdefghijklmnopqrstuv';
  assert.deepEqual(pageJoinLink(local, page('https://controller.plus/')), { open: local }, 'no relay room: opened like a camera opens it');
  assert.deepEqual(pageJoinLink('not a link', page('https://controller.plus/')), { join: 'not a link' }, 'joining reports it as no Controller+ code');
});
