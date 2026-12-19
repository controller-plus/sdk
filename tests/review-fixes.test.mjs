import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { Session } from '../src/client.mjs';
import { SDK_VERSION } from '../src/protocol.mjs';

// Defects found by a code review of 0.2.0 and 0.2.1, each reproduced before it was fixed.
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function setup(t) {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  const phones = [];
  t.after(async () => {
    for (const phone of phones) phone.close();
    await host.close();
    await new Promise((resolve) => server.close(resolve));
  });
  return {
    host,
    async phone() {
      const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false });
      phones.push(phone);
      await phone.connect();
      return phone;
    },
  };
}

test('the last invitation still admits phones when a removed listener removes another phone', async (t) => {
  const { host, phone } = await setup(t);
  const first = await phone();
  const second = await phone();
  const links = [];
  host.on('invitation', ({ joinURL }) => links.push(joinURL));
  host.on('removed', ({ playerId }) => { if (playerId === first.playerId) host.remove(second.playerId); });
  host.remove(first.playerId);
  assert.equal(links.at(-1), host.credentials().joinURL);
  const late = Session.fromQR(links.at(-1), { WebSocketImpl: WebSocket, reconnect: false, peer: false });
  t.after(() => late.close());
  await late.connect();
  assert.ok(host.players.has(late.playerId));
});

test('feedback returns false when the frame is dropped on a closing socket', async (t) => {
  const { host, phone } = await setup(t);
  const target = await phone();
  host.players.get(target.playerId).socket.close(1000, 'Closing');
  assert.equal(host.rumble(target.playerId, { low: 0.4, high: 0.2, durationMs: 80, id: 'closing' }), false);
});

test('a phone removed by a join listener is not announced to connected listeners', async (t) => {
  const { host, phone } = await setup(t);
  const events = [];
  host.on('join', ({ playerId }) => { events.push('join'); host.remove(playerId); });
  for (const type of ['leave', 'removed', 'connected']) host.on(type, () => events.push(type));
  await phone().catch(() => {});
  await delay(30);
  assert.deepEqual(events, ['join', 'leave', 'removed']);
  assert.equal(host.players.size, 0);
});

test('a relay view that finishes after its phone was removed is not kept', async (t) => {
  const room = new RelayRoom({ room: 'FIXES001', joinURL: 'http://127.0.0.1:1/join', hostToken: 'h'.repeat(32), endpoint: 'ws://127.0.0.1:1/ws' }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  room.session.command = () => {};
  room.session.emit('state', { room: { players: [{ id: 'p1', name: 'Player', connected: true }] } });
  room.session.emit('state', { room: { players: [] } });
  room.view('p1', { kind: 'secret-role', role: 'spy' });
  assert.equal(room.views.size, 0);
});

test('the declared SDK version matches the package and the runtime', async () => {
  const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const types = await readFile(new URL('../src/index.d.ts', import.meta.url), 'utf8');
  assert.equal(SDK_VERSION, pkg.version);
  assert.match(types, new RegExp(`SDK_VERSION:'${pkg.version.replaceAll('.', '\\.')}'`));
  const protocol = await readFile(new URL('../docs/sdk-protocol.md', import.meta.url), 'utf8');
  assert.ok(protocol.includes(`| \`SDK_VERSION\` | \`'${pkg.version}'\``), 'protocol reference matches the package version');
  const json = async file => JSON.parse(await readFile(new URL('../'+file, import.meta.url), 'utf8'));
  const lock = await json('package-lock.json');
  assert.equal(lock.version,pkg.version);assert.equal(lock.packages[''].version,pkg.version);
  assert.equal((await json('integrations/unity/package.json')).version,pkg.version);
  assert.equal((await json('integrations/unreal/ControllerPlus/ControllerPlus.uplugin')).VersionName,pkg.version);
  for(const file of ['integrations/godot/addons/controller_plus/plugin.cfg','integrations/python/pyproject.toml']) {
    const text=await readFile(new URL('../'+file,import.meta.url),'utf8');
    assert.equal(text.match(/^version\s*=\s*"([^"]+)"/m)?.[1],pkg.version,file);
  }
  assert.ok((await readFile(new URL('../docs/compatibility.md',import.meta.url),'utf8')).includes('SDK '+pkg.version));
});
