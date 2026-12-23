// Real compiled cp_session (tests/probe.c) against a real Node ControllerHost with real SDK Session phones.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { existsSync } from 'node:fs';
import { NEUTRAL } from '../../../src/controls.mjs';
import { startHost, phone, startProbe, startProxy, makeCertificates, creds, withButtons, waitFor, scratch, probePath, PORTS, cleanup } from './harness.mjs';

assert.ok(existsSync(probePath), `Build the probe first (see README): ${probePath}`);
afterEach(cleanup);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const num = (line, key) => Number(new RegExp(`${key}=(-?[0-9.]+)`).exec(line)?.[1]);
const state = async (probe, id) => { const line = await probe.ask(`state ${id}`, new RegExp(`^STATE id=${id} `)); return { ok: num(line, 'ok'), lx: num(line, 'lx'), ly: num(line, 'ly'), rx: num(line, 'rx'), ry: num(line, 'ry'), south: num(line, 'south') }; };
const presses = (probe, id) => probe.lines.filter(l => l.startsWith(`PRESS id=${id} button=0`)).reduce((n, l) => n + num(l, 'count'), 0);
async function boot(options = {}) {
  const h = await startHost(options.host);
  const probe = startProbe(creds(h.host, options.creds), options.probe);
  await probe.wait(/^OPENED abi=1/); await probe.wait(/^READY/);
  return { h, probe, phones: [] };
}
async function finish(t, ...extra) {
  const result = await t.probe.stop();
  for (const p of t.phones) p.close();
  for (const e of extra) await e.close();
  await t.h.close();
  return result;
}

test('two phones: seats keyed by player id (same display name), analog input, press counts, features', async () => {
  const t = await boot();
  const a = await phone(t.h.host, 'Same'), b = await phone(t.h.host, 'Same');
  t.phones.push(a, b);
  assert.notEqual(a.playerId, b.playerId);
  await t.probe.wait(new RegExp(`^JOIN id=${a.playerId} `)); await t.probe.wait(new RegExp(`^JOIN id=${b.playerId} `));
  const features = await t.probe.ask('features', /^FEATURES/);
  assert.equal(Number(/FEATURES (\d+)/.exec(features)[1]) & 1, 1, 'input-time negotiated: ' + features);
  a.input(withButtons(1, 0, [.8, -.6, -.7, .5]), true);
  await t.probe.wait(new RegExp(`^STATE id=${a.playerId} ok=1 lx=0.80 ly=-0.60 rx=-0.70 ry=0.50 south=1`));
  await waitFor(() => presses(t.probe, a.playerId) === 1);
  const other = await state(t.probe, b.playerId);
  assert.deepEqual([other.ok, other.lx, other.south], [1, 0, 0], 'the other seat is untouched');
  a.input(NEUTRAL(), true); await t.probe.wait(new RegExp(`^STATE id=${a.playerId} ok=1 lx=0.00 .*south=0`));
  a.input(withButtons(1), true); await waitFor(() => presses(t.probe, a.playerId) === 2);
  a.input(NEUTRAL(), true);
  b.input(withButtons(0, 0, [-.5, .5, 0, 0]), true);
  await t.probe.wait(new RegExp(`^STATE id=${b.playerId} ok=1 lx=-0.50 ly=0.50`));
  assert.equal(presses(t.probe, b.playerId), 0);
  assert.equal(t.probe.lines.find(l => /^INPUT/.test(l)).includes('recovered=0'), true);
  const result = await finish(t);
  assert.deepEqual(result, { code: 0, signal: null });
  assert.match(t.probe.lines.at(-1), /^CLOSED/);
});

test('host connection loss: neutral at once, reconnect and a held button is not a new press', async () => {
  const h = await startHost();
  const proxy = await startProxy(PORTS.proxy, PORTS.host);
  const probe = startProbe(creds(h.host, { endpoint: h.host.credentials().endpoint.replace(`:${PORTS.host}/`, `:${PORTS.proxy}/`) }));
  const t = { h, probe, phones: [] };
  await probe.wait(/^READY/);
  const a = await phone(h.host, 'Ada'); t.phones.push(a);
  await probe.wait(/^JOIN id=p1 /);
  a.input(withButtons(1, 0, [.5, 0, 0, 0]), true);
  await waitFor(() => presses(probe, 'p1') === 1);
  proxy.sever();
  await probe.wait(/^DISCONNECTED/); await probe.wait(/^LEAVE id=p1 /);
  const lost = await state(probe, 'p1');
  assert.deepEqual([lost.ok, lost.lx, lost.south], [0, 0, 0], 'input is neutral the moment the host is lost');
  assert.equal(num(await probe.ask('features', /^FEATURES/), 'ready'), 0);
  assert.equal(await probe.ask('cue p1', /^CMD cue/), 'CMD cue result=0', 'commands refuse while not ready');
  await probe.wait(/^ERROR code=transport_error/);
  proxy.restore();
  await probe.wait(/^WELCOME/, { count: 2 }); await probe.wait(/^READY/, { count: 2 });
  await probe.wait(/^RESUMED id=p1 /);
  await waitFor(async () => (await state(probe, 'p1')).south === 1);
  await sleep(700);
  assert.equal(presses(probe, 'p1'), 1, 'the recovered held button added no press');
  a.input(NEUTRAL(), true); await waitFor(async () => (await state(probe, 'p1')).south === 0);
  a.input(withButtons(1), true); await waitFor(() => presses(probe, 'p1') === 2);
  await finish(t, proxy);
});

test('phone leave and resume: neutral on leave, same seat back, press after resume counts once', async () => {
  const t = await boot();
  const a = await phone(t.h.host, 'Ada'); t.phones.push(a);
  await t.probe.wait(/^JOIN id=p1 /);
  a.input(withButtons(1), true); await waitFor(() => presses(t.probe, 'p1') === 1);
  const resume = a.resume; a.close();
  await t.probe.wait(/^LEAVE id=p1 /);
  assert.deepEqual(await state(t.probe, 'p1'), { ok: 0, lx: 0, ly: 0, rx: 0, ry: 0, south: 0 });
  const again = await phone(t.h.host, 'Ada', resume); t.phones.push(again);
  assert.equal(again.playerId, 'p1');
  await t.probe.wait(/^RESUMED id=p1 /);
  again.input(withButtons(1), true);
  await waitFor(() => presses(t.probe, 'p1') === 2);
  await sleep(500);
  assert.equal(presses(t.probe, 'p1'), 2);
  await finish(t);
});

test('stale release then the host heals it with recovered: no phantom press', async () => {
  const t = await boot();
  const a = await phone(t.h.host, 'Ada'); t.phones.push(a);
  await t.probe.wait(/^JOIN id=p1 /);
  a.input(withButtons(1), true); await waitFor(() => presses(t.probe, 'p1') === 1);
  const send = a.socket.send.bind(a.socket);
  a.socket.send = () => {}; // the phone goes quiet: the host releases the held button after one second
  await waitFor(async () => (await state(t.probe, 'p1')).south === 0, { timeoutMs: 6000 });
  a.socket.send = send; // refreshes resume: the host reports recovered input
  await t.probe.wait(/^INPUT id=p1 recovered=1 /, { timeoutMs: 6000 });
  await waitFor(async () => (await state(t.probe, 'p1')).south === 1);
  await sleep(500);
  assert.equal(presses(t.probe, 'p1'), 1, 'recovered held state is not a press');
  await finish(t);
});

test('a level load keeps every phone, and presses older than a second are not counted', async () => {
  const t = await startHost(), probe = startProbe(creds(t.host)), phones = [];
  for (const name of ['Ada', 'Grace', 'Linus', 'Margaret']) phones.push(await phone(t.host, name));
  await probe.wait(/^JOIN /, { count: 4 });
  const from = probe.lines.length;
  await probe.ask('busy 3000', /^BUSY$/);
  // Four players move their sticks. Each taps once early in the load; the first also taps at its end.
  const started = Date.now(); let step = 0;
  while (Date.now() - started < 2850) {
    step++;
    phones.forEach((p, i) => p.input(withButtons(Number(step === 2 || (i === 0 && Date.now() - started > 2700)), 0, [step % 100 / 100, 0, 0, 0]), true));
    await new Promise(resolve => setTimeout(resolve, 7));
  }
  phones[0].input(withButtons(0));
  await probe.wait(/^PRESS /);
  await new Promise(resolve => setTimeout(resolve, 300));
  const after = probe.lines.slice(from);
  const waited = after.filter(l => /^INPUT/.test(l)).length;
  assert.ok(waited > 512, `${waited} samples waited, more than 512 are needed`);
  assert.deepEqual(after.filter(l => /^(LEAVE|RESUMED|DISCONNECTED|ERROR|REMOVED)/.test(l)), [], 'nobody left');
  assert.deepEqual(after.filter(l => /^PRESS/.test(l)), [`PRESS id=${phones[0].playerId} button=0 count=1`]);
});

test('commands, receipts, views, public state, removal and invitation', async () => {
  const t = await boot();
  const a = await phone(t.h.host, 'Ada'), b = await phone(t.h.host, 'Bo'); t.phones.push(a, b);
  await t.probe.wait(/^JOIN id=p2 /);
  const url = (await t.probe.ask('url', /^URL/)).replace(/^URL n=\d+ /, '');
  assert.equal(url, t.h.host.credentials().joinURL);
  assert.equal(await t.probe.ask('cue p1 hit-1', /^CMD cue/), 'CMD cue result=1');
  assert.equal(await t.probe.ask('rumble p1 buzz-1', /^CMD rumble/), 'CMD rumble result=1');
  await t.probe.wait(/^FEEDBACK_RESULT id=p1 request=hit-1 status=2/); await t.probe.wait(/^FEEDBACK_RESULT id=p1 request=buzz-1 status=2/);
  await waitFor(() => a.feedbackFrames.some(f => f.mode === 'cue') && a.feedbackFrames.some(f => f.mode === 'rumble'));
  assert.equal(b.feedbackFrames.length, 0, 'feedback goes only to the addressed seat');
  assert.equal(await t.probe.ask('stop p1', /^CMD stop/), 'CMD stop result=1');
  assert.equal(await t.probe.ask('view p1', /^CMD view/), 'CMD view result=1');
  await waitFor(() => a.views.some(v => v.id === 'probe-view'));
  assert.equal(await t.probe.ask('patch p1', /^CMD patch/), 'CMD patch result=1');
  assert.equal(await t.probe.ask('instruments p1', /^CMD instruments/), 'CMD instruments result=1');
  assert.equal(await t.probe.ask('public', /^CMD public/), 'CMD public result=1');
  await waitFor(() => t.h.host.publicState?.round === 3);
  assert.equal(await t.probe.ask('bigview p1', /^CMD bigview/), 'CMD bigview result=-1', 'oversized views never reach the socket');
  assert.equal(await t.probe.ask('cue nobody x', /^CMD cue/), 'CMD cue result=1', 'unknown seats are the host\'s call; the host ignores them');
  b.close(); await t.probe.wait(/^LEAVE id=p2 /);
  assert.equal(await t.probe.ask('remove p2', /^CMD remove/), 'CMD remove result=1');
  await t.probe.wait(/^REMOVED id=p2 /); await t.probe.wait(/^INVITATION/);
  const fresh = (await t.probe.ask('url', /^URL/)).replace(/^URL n=\d+ /, '');
  assert.notEqual(fresh, url, 'the rotated invitation is exposed');
  assert.equal(fresh, t.h.host.credentials().joinURL);
  const commands = [];
  t.h.host.on('command', c => commands.push(c));
  assert.equal(await t.probe.ask('end', /^CMD end/), 'CMD end result=1');
  await waitFor(() => commands.some(c => c.command === 'end'));
  await finish(t);
});

test('a host without negotiated extensions: surface patch is refused locally', async () => {
  const t = await boot({ host: { features: [] } });
  const a = await phone(t.h.host, 'Ada'); t.phones.push(a);
  await t.probe.wait(/^JOIN id=p1 /);
  assert.equal(Number(/FEATURES (\d+)/.exec(await t.probe.ask('features', /^FEATURES/))[1]), 0);
  assert.equal(await t.probe.ask('patch p1', /^CMD patch/), 'CMD patch result=-2');
  a.input(withButtons(1), true); await waitFor(() => presses(t.probe, 'p1') === 1, { timeoutMs: 5000 });
  await finish(t);
});

test('credentials stay private: not in output, arguments or errors', async () => {
  const t = await boot();
  const secret = t.h.host.credentials().hostToken;
  const a = await phone(t.h.host, 'Ada'); t.phones.push(a);
  await t.probe.wait(/^JOIN id=p1 /);
  await t.probe.ask('cue p1 r', /^CMD cue/);
  assert.ok(secret.length > 8);
  assert.equal(t.probe.lines.concat(t.probe.errors).join('\n').includes(secret), false);
  const { execFileSync } = await import('node:child_process');
  assert.equal(execFileSync('ps', ['-o', 'args=', '-p', String(t.probe.child.pid)]).toString().includes(secret), false);
  await finish(t);
});

test('wrong token is fatal and is not retried; unknown room likewise', async () => {
  const h = await startHost();
  const probe = startProbe(creds(h.host, { hostToken: 'definitely-not-the-token' }));
  await probe.wait(/^ERROR code=unauthorized fatal=1/);
  await sleep(1200);
  assert.equal(probe.count(/^WELCOME/), 0);
  assert.equal(probe.count(/^ERROR code=unauthorized/), 1, 'no retry after a fatal answer');
  assert.equal(probe.lines.some(l => l.includes('definitely-not-the-token')), false);
  await probe.stop(); await h.close();
});

test('WebSocket closure: cp_session_close sends a normal close, the host drops the engine socket', async () => {
  const t = await boot();
  const a = await phone(t.h.host, 'Ada'); t.phones.push(a);
  await t.probe.wait(/^JOIN id=p1 /);
  assert.equal(t.h.host.hosts.size, 1);
  assert.deepEqual(await t.probe.stop(), { code: 0, signal: null });
  await waitFor(() => t.h.host.hosts.size === 0);
  assert.deepEqual(t.h.closes, [1000]);
  assert.equal(t.h.host.players.get('p1').socket != null, true, 'phones are unaffected by the game leaving');
  await finish(t);
});

test('wss verifies the certificate chain and host name', async () => {
  const dir = path.join(scratch, 'certs');
  const certs = makeCertificates(dir);
  // good: chain trusted through the extra CA file, name matches 127.0.0.1
  const good = await startHost({ host: undefined, port: PORTS.tls, tls: certs.good });
  const withCa = startProbe(creds(good.host, { caFile: certs.ca }));
  await withCa.wait(/^READY/);
  assert.match(good.host.credentials().endpoint, /^wss:\/\/127\.0\.0\.1:/);
  const a = await phone(good.host, 'Ada', undefined, { ca: certs.ca }); await withCa.wait(/^JOIN id=p1 /);
  a.input(withButtons(1), true); await waitFor(() => presses(withCa, 'p1') === 1);
  a.close(); await withCa.stop();
  // no CA: the chain is refused, and the probe keeps retrying without ever welcoming
  const noCa = startProbe(creds(good.host));
  await noCa.wait(/^ERROR code=transport_error .*verify/i);
  assert.equal(noCa.count(/^WELCOME/), 0);
  await noCa.stop(); await good.close();
  // right chain, wrong name: the host check fails
  const bad = await startHost({ port: PORTS.badTls, tls: certs.bad });
  const wrongName = startProbe(creds(bad.host, { caFile: certs.ca }));
  await wrongName.wait(/^ERROR code=transport_error /);
  await sleep(800);
  assert.equal(wrongName.count(/^WELCOME/), 0);
  assert.match(wrongName.find(/^ERROR/), /verify|certificate/i);
  await wrongName.stop(); await bad.close();
});

test('relay room creation (synthetic relay stub): request shape, invitation for players, refusals', async () => {
  const h = await startHost();
  const requests = [];
  const stub = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => body += c);
    req.on('end', () => {
      requests.push({ method: req.method, url: req.url, type: req.headers['content-type'], body });
      const asked = JSON.parse(body || '{}');
      if (asked.game?.id === 'full-house') { res.writeHead(429, { 'Content-Type': 'application/json', 'Retry-After': '60' }); return res.end(JSON.stringify({ error: 'room_limit', message: 'Too many open rooms.' })); }
      const c = h.host.credentials();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ room: c.room, endpoint: c.endpoint, hostToken: c.hostToken, joinURL: c.joinURL, joinCode: 'K7M2QX', qrSVG: '<svg xmlns="http://www.w3.org/2000/svg"/>', expires: '2099-01-01T00:00:00Z' }));
    });
  });
  await new Promise(resolve => stub.listen(PORTS.relay, '127.0.0.1', resolve));
  const relay = `http://127.0.0.1:${PORTS.relay}`;
  const probe = startProbe({ createRoom: { relay, gameId: 'native-test', gameName: 'Native test' } });
  const created = await probe.wait(/^ROOM_CREATED/).then(() => probe.find(/^ROOM_CREATED/));
  assert.match(created, /code=K7M2QX url=http:\/\/127\.0\.0\.1:49020\/join.* svg=1/);
  assert.equal(created.includes(h.host.credentials().hostToken), false, 'the host token is never printed');
  await probe.wait(/^READY/);
  assert.equal(requests.length, 1);
  assert.deepEqual([requests[0].method, requests[0].url, requests[0].type], ['POST', '/relay/api/rooms', 'application/json']);
  assert.deepEqual(JSON.parse(requests[0].body), { game: { id: 'native-test', name: 'Native test' }, maxPlayers: 4 });
  const a = await phone(h.host, 'Ada'); await probe.wait(/^JOIN id=p1 /);
  a.input(withButtons(1), true); await waitFor(() => presses(probe, 'p1') === 1);
  a.close(); await probe.stop();
  const refused = startProbe({ createRoom: { relay, gameId: 'full-house', gameName: 'Full' } });
  await refused.wait(/^ROOM_FAILED Too many open rooms\./);
  assert.deepEqual(await refused.done, { code: 3, signal: null });
  const invalid = startProbe({ createRoom: { relay, gameId: 'Bad Id', gameName: 'x' } });
  await invalid.wait(/^ROOM_FAILED game_id must be/);
  await invalid.done;
  const insecure = startProbe({ createRoom: { relay: 'http://example.invalid', gameId: 'ok-id', gameName: 'x' } });
  await insecure.wait(/^ROOM_FAILED A relay must use https/);
  await insecure.done;
  assert.equal(requests.length, 2, 'only the relay refusal reached the network; invalid options never did');
  await new Promise(resolve => stub.close(resolve)); await h.close();
});
