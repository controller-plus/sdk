// Rooms without a relay address, from the compiled library: local HTTP servers of different speed stand in for Controller+'s relays.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { probePath } from './harness.mjs';

const probe = path.join(path.dirname(probePath), 'session_probe_relays');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const HEALTH = '/relay/health', ROOMS = '/relay/api/rooms', LIST = '/api/relays';

// down: how many rooms it answers with 503 before it opens one
async function relay(t, { delay = 0, health = 200, rooms = 201, down = 0 } = {}) {
  const made = { list: null, seen: [], rooms, count: url => made.seen.filter(u => u === url).length };
  const server = http.createServer(async (req, res) => {
    made.seen.push(req.url);
    const answer = (status, value) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(value));
    if (req.url === LIST) return answer(made.list ? 200 : 404, made.list ?? {});
    if (req.url === HEALTH) { await sleep(delay); return answer(health, { ok: true }); }
    if (made.count(ROOMS) <= down) return answer(503, { error: 'relay_error', message: 'Down.' });
    if (made.rooms !== 201) return answer(made.rooms, { error: 'room_limit', message: 'Too many open rooms.' });
    answer(201, { endpoint: 'ws://127.0.0.1:1/relay/ws', room: 'ROOM', hostToken: 'test-token', joinURL: made.origin });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  made.origin = `http://127.0.0.1:${server.address().port}`;
  made.close = () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
  t.after(() => server.listening && made.close());
  return made;
}
const listOf = (relays, standard = 0) => ({ v: 1, default: 'r' + standard, relays: relays.map((r, i) => ({ id: 'r' + i, region: 'eu', origin: r.origin })) });
async function open(home, rooms = 1) {
  const { stdout } = await promisify(execFile)(probe, [home.origin, String(rooms)], { timeout: 20000 });
  return stdout.trim().split('\n').map(line => ({ at: line.slice(0, line.lastIndexOf(' ')), ms: Number(line.slice(line.lastIndexOf(' ') + 1)) }));
}

test('the fastest relay gets the room, and later rooms go there at once', async t => {
  const far = await relay(t, { delay: 120 }), near = await relay(t, { delay: 5 }), middle = await relay(t, { delay: 60 });
  far.list = listOf([far, near, middle]);
  const rooms = await open(far, 2);
  assert.deepEqual(rooms.map(r => r.at), [near.origin, near.origin]);
  assert.ok(rooms[0].ms < 1500, `the far relays are not waited for: ${rooms[0].ms} ms`);
  assert.deepEqual([near.count(HEALTH), far.count(LIST)], [3, 1], 'measured once per program');
});

test('a near tie goes to the default relay', async t => {
  const a = await relay(t), b = await relay(t);
  for (const [standard, expected] of [[0, a], [1, b]]) {
    a.list = listOf([a, b], standard);
    assert.equal((await open(a))[0].at, expected.origin);
  }
});

test('a relay that is gone or refuses health checks is left out', async t => {
  const far = await relay(t, { delay: 50 }), sick = await relay(t, { health: 503 }), gone = await relay(t);
  far.list = listOf([far, sick, gone]);
  await gone.close();
  assert.equal((await open(far))[0].at, far.origin);
});

test('the next relay takes the room when the nearest is down, but a refusal is final', async t => {
  for (const delay of [50, 400]) { // the other one answered too, or had not answered yet
    const far = await relay(t, { delay }), near = await relay(t, { rooms: 503 });
    far.list = listOf([far, near]);
    assert.deepEqual((await open(far, 2)).map(r => r.at), [far.origin, far.origin]);
    assert.equal(near.count(ROOMS), 1, 'not asked again');
    near.rooms = 429;
    assert.equal((await open(far))[0].at, 'Too many open rooms.');
    assert.equal(far.count(ROOMS), 2, 'a refusal is not passed on');
  }
});

test('two relays in a row that are down are measured again for the next room', async t => {
  const far = await relay(t, { delay: 50, down: 1 }), near = await relay(t, { down: 1 }), third = await relay(t, { delay: 100 });
  far.list = listOf([far, near, third]);
  assert.deepEqual((await open(far, 2)).map(r => r.at), ['Down.', near.origin]);
  assert.deepEqual([near.count(HEALTH), third.count(ROOMS)], [6, 0], 'a lost connection does not end on a far relay');
});

test('controller.plus takes the room when there is no list', async t => {
  for (const list of [null, [], { v: 2, relays: [] }, { v: 1 }, { v: 1, relays: [{ id: 'x', origin: 'ftp://127.0.0.1' }, { id: 'y', origin: 'https://127.0.0.1' }, { id: 'Z!', origin: 'http://127.0.0.1:1' }] }]) {
    const home = await relay(t);
    home.list = list;
    assert.equal((await open(home))[0].at, home.origin, JSON.stringify(list));
    assert.equal(home.count(HEALTH), 0);
  }
});
