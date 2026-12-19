import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync, existsSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { Session } from '../../../src/client.mjs';
import { parseJoinURL } from '../../../src/protocol.mjs';
import { jsRoute } from './routes.mjs';
import { waitFor } from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const launcher = path.join(here, '../tools/launch.mjs');
const scratch = process.env.GAMEMAKER_TEST_TMP || path.join(process.env.TMPDIR || '/tmp', 'controller-plus-gamemaker');
mkdirSync(scratch, { recursive: true });
const library = existsSync(process.env.GAMEMAKER_LIBRARY || '') ? process.env.GAMEMAKER_LIBRARY
  : execFileSync(path.join(here, '../tools/build.sh'), [scratch], { encoding: 'utf8' }).trim();

function run(port, argv) {
  const child = spawn('node', [launcher, ...argv], { env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
  const run = { child, out: '', exited: new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal }))) };
  for (const stream of [child.stdout, child.stderr]) stream.on('data', chunk => { run.out += chunk; });
  return run;
}
const portFree = port => new Promise(resolve => { const s = net.connect(port, '127.0.0.1'); s.once('connect', () => { s.destroy(); resolve(false); }); s.once('error', () => resolve(true)); });
const get = (port, p, headers) => new Promise((resolve, reject) => http.get({ port, host: '127.0.0.1', path: p, headers }, res => { const parts = []; res.on('data', c => parts.push(c)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(parts) })); }).on('error', reject));
const join = async out => { const url = (await waitFor(() => out().match(/Players join with: (\S+)/), { message: 'The launcher printed no join link' }))[1]; return url; };

test('desktop launcher: the game gets its credentials privately, a phone joins and presses, everything shuts down', { timeout: 60000 }, async () => {
  const port = 49086;
  const l = run(port, ['--', 'python3', '-I', path.join(here, 'launcher-game.py'), library]);
  let phone;
  try {
    const url = await join(() => l.out);
    phone = new Session({ ...parseJoinURL(url), name: 'Ada', peer: false, reconnect: false, WebSocketImpl: WebSocket });
    await phone.connect();
    await waitFor(() => /created true/.test(l.out), { message: 'The game did not connect: ' + l.out });
    const qr = await get(port, '/qr.png');
    assert.equal(qr.status, 200); assert.equal(qr.body.subarray(1, 4).toString(), 'PNG');
    await waitFor(() => l.out.includes('joined ' + phone.playerId), { message: 'The game did not see the phone: ' + l.out });
    phone.input({ axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] }, true);
    phone.input({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }, true);
    const result = await Promise.race([l.exited, waitFor(() => false, { timeoutMs: 20000 }).catch(() => 'timeout')]);
    assert.equal(result.code, 0, 'The launcher exits when the game exits. Output: ' + l.out);
    assert.match(l.out, /pressed /);
    assert.match(l.out, new RegExp('origin http://127.0.0.1:' + port));
    assert.equal(await portFree(port), true, 'The host port is released');
  } finally { phone?.close(); if (l.child.exitCode === null) { l.child.kill('SIGTERM'); await l.exited; } }
  // The private host credential never reached the launcher output. The join token is public by design.
  assert.doesNotMatch(l.out, /hostToken|CONTROLLER_PLUS_HOST_TOKEN/);
});

test('HTML5 launcher: /play hands the credentials over inside a one-use page, never in an address, the page connects, files stay inside the folder', { timeout: 60000 }, async () => {
  const port = 49087;
  const folder = mkdtempSync(path.join(scratch, 'html5-'));
  writeFileSync(path.join(folder, 'index.html'), '<!doctype html><title>game</title>');
  writeFileSync(path.join(folder, 'asset.js'), '// not secret');
  const l = run(port, ['--html5', folder]);
  let phone, route;
  try {
    const url = await join(() => l.out);
    const play = await get(port, '/play');
    assert.equal(play.status, 302);
    assert.match(play.headers.location, new RegExp('^http://127\\.0\\.0\\.1:' + port + '/game/[A-Za-z0-9_-]{22}/index\\.html$'));
    assert.doesNotMatch(play.headers.location, /#|token|endpoint/);
    const navigation = await get(port, '/play', { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate' });
    assert.equal(navigation.status, 302);
    assert.equal((await get(port, '/play', { Origin: 'http://127.0.0.1:' + port, 'Sec-Fetch-Site': 'same-origin' })).status, 302);
    for (const headers of [{ Host: 'localhost:' + port }, { Host: 'evil.example' }, { Host: '127.0.0.1' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' },
      { Origin: 'http://evil.example' }, { Origin: 'null' }, { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'cors' }]) {
      const refused = await get(port, '/play', headers);
      assert.equal(refused.status, 403, JSON.stringify(headers));
      assert.equal(refused.headers.location, undefined);
      assert.doesNotMatch(refused.body.toString(), /token|endpoint=/);
    }
    // The page: served once, to the exact loopback authority, with the credentials inside it.
    const pagePath = new URL(play.headers.location).pathname, assetPath = pagePath.replace('index.html', 'asset.js');
    assert.equal((await get(port, pagePath, { Host: 'localhost:' + port })).status, 404, 'the page is not served to another host name');
    assert.equal((await get(port, pagePath, { 'Sec-Fetch-Site': 'cross-site' })).status, 404, 'nor to a cross-site request');
    assert.equal((await get(port, assetPath)).status, 404, 'files need a code whose page was served');
    const page = await get(port, pagePath, { 'Sec-Fetch-Site': 'none', 'Sec-Fetch-Mode': 'navigate' });
    assert.equal(page.status, 200);
    assert.equal(page.headers['cache-control'], 'no-store');
    assert.match(page.body.toString(), /^<script>window\.cpgm_launch=\{.*\};<\/script><!doctype html><title>game<\/title>/);
    assert.equal((await get(port, pagePath)).status, 404, 'the page code works once');
    assert.equal((await get(port, '/game/index.html')).status, 404, 'no page without a code');
    assert.equal((await get(port, assetPath)).status, 200, 'files load under the served page path');
    assert.equal((await get(port, '/game/AAAAAAAAAAAAAAAAAAAAAA/asset.js')).status, 404, 'an unknown code gets nothing');
    assert.equal((await get(port, play.headers.location.replace('index.html', '..%2f..%2fetc/hosts').replace(/^https?:\/\/[^/]+/, ''))).status, 404);
    assert.equal((await get(port, '/game/%2e%2e/%2e%2e/etc/hosts')).status, 404);
    assert.equal((await get(port, pagePath.replace('index.html', 'missing.html'))).status, 404);
    const handed = JSON.parse(page.body.toString().match(/window\.cpgm_launch=(\{.*\});<\/script>/)[1]);
    assert.ok(handed.token && handed.room && handed.endpoint === `ws://127.0.0.1:${port}/ws` && handed.origin === `http://127.0.0.1:${port}`);
    assert.equal(l.out.includes(handed.token), false, 'The host token is not printed');
    assert.notEqual(handed.token, parseJoinURL(url).token, 'host and join tokens differ');
    route = await jsRoute({ launch: handed });
    const handle = await route.call('cpgm_create', await route.call('cpgm_credential', 'CONTROLLER_PLUS_ENDPOINT'), await route.call('cpgm_credential', 'CONTROLLER_PLUS_ROOM'), await route.call('cpgm_credential', 'CONTROLLER_PLUS_HOST_TOKEN'));
    assert.ok(handle >= 1);
    assert.equal(route.context.window.cpgm_launch, undefined, 'the credentials are removed from the page after the first read');
    assert.equal(route.history.replaced, 0, 'no address to clean');
    phone = new Session({ ...parseJoinURL(url), name: 'Bo', peer: false, reconnect: false, WebSocketImpl: WebSocket });
    await phone.connect();
    await waitFor(async () => { await route.call('cpgm_update', handle); return await route.call('cpgm_player_count', handle) === 1; }, { message: 'The HTML5 route did not see the phone' });
    assert.equal(await route.call('cpgm_player_name', handle, phone.playerId), 'Bo');
  } finally { phone?.close(); await route?.stop(); l.child.kill('SIGTERM'); }
  const result = await l.exited;
  assert.equal(result.code, 143, 'SIGTERM closes the launcher cleanly');
  assert.equal(await portFree(port), true);
});

test('HTML5 extension still reads a hand-made address fragment and removes it', async () => {
  const route = await jsRoute({ hash: '#endpoint=ws%3A%2F%2F127.0.0.1%3A49999%2Fws&room=ROOM01&token=abc' });
  assert.equal(await route.call('cpgm_credential', 'CONTROLLER_PLUS_ROOM'), 'ROOM01');
  assert.equal(await route.call('cpgm_credential', 'CONTROLLER_PLUS_ENDPOINT'), 'ws://127.0.0.1:49999/ws');
  assert.equal(route.history.replaced, 1);
  await route.stop();
});

test('launcher refuses a missing game and a bad port', async () => {
  for (const [env, argv] of [[{}, []], [{ PORT: '80' }, ['--html5', '.']]]) {
    const child = spawn('node', [launcher, ...argv], { env: { ...process.env, ...env }, stdio: 'ignore' });
    assert.equal(await new Promise(resolve => child.once('exit', resolve)), 2);
  }
});
