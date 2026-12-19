// A computer's QR code as a controller.plus link (https://controller.plus/j#v=1&local=<host>:<port>&…):
// the browser controller reads it as the local link it stands for and joins it exactly as that
// link, never trusting it more. One rule for local on every client (QR-LINK-CONTRACT, section 1):
// an IPv4 address or DNS host name and a port 1-65535; no IPv6, user, path, query, escapes or
// spaces; missing or repeated local refused; read only on https://controller.plus/j links.
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseJoinURL, ProtocolError } from '../src/protocol.mjs';
import { localLink, pageJoinLink } from '../web/join-code.mjs';

const TOKEN = 'abcdefghijklmnopqrstuv', RELAY_TOKEN = 't'.repeat(22);
const FIELDS = `room=C093C0&token=${TOKEN}&tlsPort=4321&pin=AB%3ACD&key=KP`;
// The same computer, the same moment: its old QR link and its controller.plus link.
const OLD = `http://192.168.1.20:4320/join#v=1&${FIELDS}&relay=R4K7Q2~${RELAY_TOKEN}`;
const QR = `https://controller.plus/j#v=1&local=192.168.1.20%3A4320&${FIELDS}&relay=R4K7Q2~${RELAY_TOKEN}&name=Kaan%27s+Mac`;
const page = (href) => new URL(href);
const PAGES = ['https://controller.plus/join', 'https://controller.plus/', 'https://controller.plus/j?browser', 'http://192.168.1.20:4320/join', 'https://game.example/controller', 'http://127.0.0.1:8000/join'].map(page);
const withLocal = (local, rest = FIELDS) => `https://controller.plus/j#v=1&local=${encodeURIComponent(local)}&${rest}`;
const refused = (link) => assert.throws(() => parseJoinURL(link), (error) => error instanceof ProtocolError && error.code === 'invalid_qr', link);

test('a controller.plus link is parsed as its local link: the computer\'s own address, never controller.plus', () => {
  const parsed = parseJoinURL(QR);
  assert.deepEqual(parsed, { v: 1, origin: 'http://192.168.1.20:4320', endpoint: 'ws://192.168.1.20:4320/ws', room: 'C093C0', token: TOKEN });
  assert.deepEqual(parsed, parseJoinURL(OLD), 'the same as the old link');
  // The scheme and host in any case, the default port, a query (the join screen's hand-over): the same link.
  for (const head of ['https://CONTROLLER.PLUS/j', 'HTTPS://controller.plus/j', 'https://controller.plus:443/j', 'https://controller.plus/j?browser', 'https://controller.plus/j?'])
    assert.deepEqual(parseJoinURL(QR.replace('https://controller.plus/j', head)), parsed, head);
  // Every address form a computer prints.
  for (const [local, origin] of [
    ['10.0.0.7:47123', 'http://10.0.0.7:47123'],
    ['100.101.102.103:47123', 'http://100.101.102.103:47123'],
    ['0.0.0.0:1', 'http://0.0.0.0:1'],
    ['255.255.255.255:65535', 'http://255.255.255.255:65535'],
    ['kaans-mac.local:47123', 'http://kaans-mac.local:47123'],
    ['KAANS-MAC.LOCAL:47123', 'http://kaans-mac.local:47123'],
    ['studio:47123', 'http://studio:47123'],
    ['1.2.3.mac:47123', 'http://1.2.3.mac:47123'],
    ['xn--bcher-kva.example:47123', 'http://xn--bcher-kva.example:47123'],
    ['192.168.1.20:80', 'http://192.168.1.20'],
  ]) {
    const address = parseJoinURL(withLocal(local));
    assert.equal(address.origin, origin, local);
    assert.equal(address.endpoint, origin.replace('http:', 'ws:') + '/ws', local);
  }
  // A controller path applies to the local address, as in the old link.
  assert.equal(parseJoinURL(withLocal('192.168.1.20:4320', FIELDS + '&path=%2Fphones')).endpoint, 'ws://192.168.1.20:4320/phones');
});

// Anything but one IPv4 address or DNS name and one port is refused, whatever else the link carries.
const HOSTILE = [
  '', '192.168.1.20', '192.168.1.20:', ':4320', '192.168.1.20:0', '192.168.1.20:65536', '192.168.1.20:04320', '192.168.1.20:4320:4320', '192.168.1.20:+4320', '192.168.1.20:4320.0',
  '192.168.1.20:4320/evil', 'evil.example/x:4320', '192.168.1.20:4320/', 'user@192.168.1.20:4320', 'user:pw@192.168.1.20:4320',
  '192.168.1.20:4320?x=1', '192.168.1.20:4320#x', '192.168.1.20:4320\\x', '192.168.1.20\\@evil.example:4320', '192.168.1.20%3A4320', '192.168.1.20:%34320',
  ' 192.168.1.20:4320', '192.168.1.20:4320 ', '192.168.1.20 :4320', '192.168.1.20:43 20', '192.168.1.20:4320\n', '192.168.1.20:4320\t',
  // No IPv6, in any form.
  '[fd00::1]:47123', '[::1]:80', '[::ffff:192.168.1.20]:47123', '[fe80::1%en0]:4320', 'fe80::1:4320', '::1:4320', '[::1]', '[]:4320', 'fd00::1',
  // Numbers that are no plain IPv4 address, and names whose last label is a number.
  '0x7f.1:4320', '0x7f000001:4320', '2130706433:4320', '192.168.01.20:4320', '0177.0.0.1:4320', '1.2.3:4320', '256.1.1.1:4320', '1.2.3.4.5:4320', 'host.123:4320', 'host.0x10:4320', 'host.0x:4320',
  // Not one plain name.
  'exämple.com:4320', '-host:4320', 'host-:4320', 'host..local:4320', '.host:4320', 'host.:4320', 'ho_st:4320', 'a'.repeat(64) + '.local:4320', ('a'.repeat(62) + '.').repeat(4) + 'abc:4320',
  // Whole addresses and schemes.
  'http://evil.example:80', 'https://evil.example:443', 'javascript:alert(1)', '//evil.example:80', 'data:text/html,x:80',
  'a'.repeat(300) + ':4320',
];

test('hostile or malformed local values are not Controller+ codes', () => {
  assert.ok(HOSTILE.length > 60);
  for (const local of HOSTILE) {
    refused(withLocal(local));
    assert.equal(localLink(withLocal(local)), null, JSON.stringify(local));
  }
  // An unencoded local is read as the fragment's own field, and still checked.
  refused(`https://controller.plus/j#v=1&local=evil.example/x&${FIELDS}`);
  // Missing, twice, or with a second # in the fragment.
  refused(`https://controller.plus/j#v=1&${FIELDS}`);
  refused(`https://controller.plus/j#v=1&local=&${FIELDS}`);
  refused(QR + '&local=10.0.0.7%3A4320');
  refused(QR + '&local=192.168.1.20%3A4320');
  refused(QR + '#more');
  refused(QR.replace('&room=', '#&room='));
  // The pairing fields are checked as for any link.
  refused('https://controller.plus/j#v=1&local=192.168.1.20%3A4320&room=C093C0');
  refused('https://controller.plus/j#v=2&local=192.168.1.20%3A4320&' + FIELDS);
});

test('local is read only on https://controller.plus/j links, never on any other link', () => {
  const fragment = QR.slice(QR.indexOf('#'));
  // Each of these is read as the ordinary link it is: its own origin, local ignored, even when local is hostile or repeated.
  for (const head of ['https://controller.plus/join', 'https://controller.plus/', 'https://controller.plus/j/', 'https://controller.plus/J', 'https://controller.plus/j/x', 'https://controller.plus/%6A', 'https://controller.plus./j',
    'http://controller.plus/j', 'https://www.controller.plus/j', 'https://controller.plus:8443/j', 'https://evil.example/j', 'http://127.0.0.1:4317/j', 'http://192.168.1.20:4320/join']) {
    const link = head + fragment, own = new URL(link).origin;
    for (const variant of [link, link + '&local=evil.example%2Fx%3A80', link.replace('local=192.168.1.20%3A4320', 'local=%5B%3A%3A1%5D%3A80')]) {
      const address = parseJoinURL(variant);
      assert.equal(address.origin, own, variant);
      assert.equal(address.room, 'C093C0');
      assert.equal(localLink(variant), null, variant);
    }
  }
  // Without local, ordinary links are untouched.
  assert.equal(parseJoinURL(`https://controller.plus/#v=1&room=R4K7Q2&token=${RELAY_TOKEN}&path=%2Frelay%2Fws`).endpoint, 'wss://controller.plus/relay/ws');
});

test('the local link: the computer\'s address with every other field as it was', () => {
  const local = new URL(localLink(QR));
  assert.equal(local.origin + local.pathname, 'http://192.168.1.20:4320/join');
  const fields = [...new URLSearchParams(local.hash.slice(1))];
  assert.deepEqual(fields, [['v', '1'], ['room', 'C093C0'], ['token', TOKEN], ['tlsPort', '4321'], ['pin', 'AB:CD'], ['key', 'KP'], ['relay', 'R4K7Q2~' + RELAY_TOKEN], ['name', "Kaan's Mac"]]);
  assert.deepEqual(parseJoinURL(local.href), parseJoinURL(OLD));
  assert.equal(localLink(withLocal('KAANS-MAC.local:47123')).split('#')[0], 'http://kaans-mac.local:47123/join');
  assert.equal(localLink(QR.replace('/j#', '/j?browser#')), localLink(QR), 'the same from the join screen\'s hand-over');
  for (const other of [OLD, 'https://controller.plus/#v=1&room=R4K7Q2&token=' + RELAY_TOKEN, 'not a link', '', 'https://controller.plus/j', 'https://controller.plus/j#v=1&room=C093C0'])
    assert.equal(localLink(other), null, other);
});

test('every page takes a controller.plus link exactly as it takes the old link', () => {
  const pairs = [
    [QR, OLD],
    // The join screen's hand-over is the same link.
    [QR.replace('/j#', '/j?browser#'), OLD],
    // An offline computer: no relay room.
    [withLocal('192.168.1.20:4320'), `http://192.168.1.20:4320/join#v=1&${FIELDS}`],
    // A room on another listed relay, and a relay that is no relay.
    [QR + '&relayorigin=' + encodeURIComponent('https://na1.controller.plus'), OLD + '&relayorigin=' + encodeURIComponent('https://na1.controller.plus')],
    [QR + '&relayorigin=' + encodeURIComponent('http://evil.example'), OLD + '&relayorigin=' + encodeURIComponent('http://evil.example')],
    // A broken relay field.
    [withLocal('192.168.1.20:4320', FIELDS + '&relay=nope'), `http://192.168.1.20:4320/join#v=1&${FIELDS}&relay=nope`],
  ];
  // What a target means: join or open, where, and its fields (the QR link's name aside).
  const meaning = (target) => {
    const [kind, link] = Object.entries(target)[0], url = new URL(link);
    const fields = [...new URLSearchParams(url.hash.slice(1))].filter(([k]) => k !== 'name').sort(([a], [b]) => a.localeCompare(b));
    return { kind, at: url.origin + url.pathname, fields };
  };
  for (const [qr, old] of pairs)
    for (const at of PAGES) assert.deepEqual(meaning(pageJoinLink(qr, at)), meaning(pageJoinLink(old, at)), `${qr} on ${at.href}`);
});

test('on controller.plus a computer\'s link joins its relay room, or opens its own page when it has none', () => {
  const at = page('https://controller.plus/j?browser');
  const relay = parseJoinURL(pageJoinLink(QR, at).join);
  assert.deepEqual(relay, { v: 1, origin: 'https://controller.plus', endpoint: 'wss://controller.plus/relay/ws', room: 'R4K7Q2', token: RELAY_TOKEN });
  const listed = parseJoinURL(pageJoinLink(QR + '&relayorigin=' + encodeURIComponent('https://na1.controller.plus'), at).join);
  assert.equal(listed.endpoint, 'wss://na1.controller.plus/relay/ws', 'joining it still needs controller.plus to list that relay');
  assert.deepEqual(pageJoinLink(withLocal('192.168.1.20:4320'), at), { open: `http://192.168.1.20:4320/join#v=1&${FIELDS}` });
  // On the computer's own page (plain http on its Wi-Fi) the local link is joined directly.
  assert.deepEqual(pageJoinLink(QR, page('http://192.168.1.20:4320/join')), { join: localLink(QR) });
  // The page's own address: the hand-over (/j?browser#…) is that link; /join#… with local is an ordinary link.
  assert.deepEqual(pageJoinLink(QR.replace('/j#', '/j?browser#'), at), pageJoinLink(QR, at));
  const ordinary = QR.replace('/j#', '/join#');
  assert.deepEqual(pageJoinLink(ordinary, at), { join: ordinary });
  assert.equal(parseJoinURL(ordinary).endpoint, 'wss://controller.plus/ws');
});

test('a controller.plus link is never joined at controller.plus with the computer\'s own room and token', () => {
  for (const at of PAGES)
    for (const qr of [QR, QR.replace('/j#', '/j?browser#'), withLocal('192.168.1.20:4320'), withLocal('kaans-mac.local:47123'), ...HOSTILE.map((h) => withLocal(h)), `https://controller.plus/j#v=1&${FIELDS}`]) {
      const target = pageJoinLink(qr, at);
      if (target.open) { assert.equal(new URL(target.open).protocol, 'http:'); continue; }
      let address = null;
      try { address = parseJoinURL(target.join); } catch { continue; } // Joining says it is not a Controller+ code.
      assert.notEqual(address.endpoint, 'wss://controller.plus/ws', qr);
      if (address.room === 'C093C0') assert.notEqual(new URL(address.endpoint).hostname, 'controller.plus', qr);
    }
});
