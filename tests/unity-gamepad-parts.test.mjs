import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { readFile } from 'node:fs/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { PART_IDS, SHOULDER_IDS } from '../web/gamepad-parts.mjs';

const chrome = await findChrome();
const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');

test('the Unity view builder knows every part the browser controller draws', async () => {
  const code = await read('integrations/unity/Runtime/ControllerPlusView.cs');
  const words = text => [...text.matchAll(/"([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(words(code.match(/string\[\] Parts = \{([^}]+)\}/)[1]), [...PART_IDS]);
  assert.deepEqual(words(code.match(/One\(p\.shoulders, "parts", ([^)]+)\)/)[1]), [...SHOULDER_IDS]);
});

test('two sticks with L and R, as the Unity guide shows them', { skip: !chrome && 'Chrome is not installed', timeout: 90000 }, async t => {
  // The guide's example, so the picture and the words beside it cannot drift apart.
  const example = (await read('integrations/unity/README.md')).match(/Gamepad\("Graveyard"[^;]+;/)[0];
  const parts = example.match(/parts: \("([^"]+)", "([^"]+)", "([^"]+)"\)/).slice(1);
  const captions = Object.fromEntries([...example.matchAll(/\["([^"]+)"\] = "([^"]+)"/g)].map(m => m.slice(1)));
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, game: { id: 'graveyard', name: 'Graveyard', controls: {} } });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  await withControllerTest({ chromePath: chrome }, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: 'Mira', width: 390, height: 844, orientation: 'landscape', deviceScaleFactor: 2 });
    const { playerId } = await phone.ready();
    host.setView(playerId, { id: 'two-sticks', kind: 'gamepad', title: 'Graveyard', completeControls: true, captions, parts: { left: parts[0], right: parts[1], shoulders: parts[2] } });
    await waitFor(async () => (await phone.snapshot()).view?.id === 'two-sticks');
    const ids = (await phone.controls()).map(c => c.id);
    for (const id of Object.keys(captions)) assert.ok(ids.includes(id), id + ' is on the phone');
    assert.ok(!ids.some(id => id.startsWith('face.') || id.startsWith('dpad') || id.startsWith('trigger.')), 'and nothing else is: ' + ids.join(' '));
    if (process.env.PAIRING_CAPTURES) await phone.screenshot(path.join(process.env.PAIRING_CAPTURES, 'two-sticks.png'));
  });
});
