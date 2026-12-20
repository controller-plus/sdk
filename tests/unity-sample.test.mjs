import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, stat } from 'node:fs/promises';

const read = rel => readFile(new URL(rel, import.meta.url), 'utf8');
const unity = '../integrations/unity/';

test('the Unity start page shows exactly the scripts of the existing-game sample', async () => {
  const page = await read('../docs/unity.md');
  const blocks = [...page.matchAll(/```csharp\n([\s\S]*?)```/g)].map(m => m[1]);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0], await read(unity + 'Samples~/ExistingGame/PhoneSeats.cs'));
  assert.equal(blocks[1], await read(unity + 'Samples~/ExistingGame/SeatsExample.cs'));
});

test('every sample in package.json exists and has stable .meta files', async () => {
  const manifest = JSON.parse(await read(unity + 'package.json'));
  assert.deepEqual(manifest.samples.map(s => s.path), ['Samples~/PhoneDots', 'Samples~/ExistingGame', 'Samples~/PuckDuel']);
  const guids = new Set();
  for (const sample of manifest.samples) {
    const dir = new URL(unity + sample.path + '/', import.meta.url);
    for (const name of await readdir(dir, { recursive: true })) {
      if (name.endsWith('.meta') || (await stat(new URL(name, dir))).isDirectory()) continue;
      const meta = await read(unity + sample.path + '/' + name + '.meta');
      const guid = /^guid: ([0-9a-f]{32})$/m.exec(meta)?.[1];
      assert.ok(guid, name + ' needs a .meta with a guid');
      assert.ok(!guids.has(guid), 'duplicate guid ' + guid);
      guids.add(guid);
    }
  }
});

test('the Phone Dots scene wires the sample scripts by guid and holds no credentials', async () => {
  const scene = await read(unity + 'Samples~/PhoneDots/PhoneDotsScene.unity');
  const dotsGuid = /guid: (\w+)/.exec(await read(unity + 'Samples~/PhoneDots/PhoneDots.cs.meta'))[1];
  const hubGuid = /guid: (\w+)/.exec(await read(unity + 'Runtime/ControllerPlusInput.cs.meta'))[1];
  assert.match(scene, new RegExp(`m_Script: \\{fileID: 11500000, guid: ${dotsGuid}, type: 3\\}`));
  assert.match(scene, new RegExp(`m_Script: \\{fileID: 11500000, guid: ${hubGuid}, type: 3\\}`));
  assert.match(scene, /^  sessionFile: $/m);
  assert.match(scene, /^  relayOrigin: $/m);
  assert.doesNotMatch(scene, /hostToken|joinToken|ws:\/\/|wss:\/\//i);
});

test('the Phone Dots sample still reads the session file and environment variable when supplied', async () => {
  const sample = await read(unity + 'Samples~/PhoneDots/PhoneDots.cs');
  assert.match(sample, /CONTROLLER_PLUS_SESSION_FILE/);
  assert.match(sample, /hub\.Connect\(credentials\.endpoint, credentials\.room, credentials\.hostToken\)/);
  assert.match(sample, /OpenRoom\("phone-dots", "Phone Dots", 4\)/);
});

test('Unity docs name no private path and use no em dash', async () => {
  for (const file of ['../docs/unity.md', unity + 'README.md']) {
    const text = await read(file);
    assert.ok(!text.includes('\u2014'), file + ' has an em dash');
    assert.doesNotMatch(text, /\/Users\/|ControllerPlusLab|universal_controller/);
  }
});
