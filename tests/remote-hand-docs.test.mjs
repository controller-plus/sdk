import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';
import {NEUTRAL} from '../src/controls.mjs';

test('every JavaScript sample in the Remote hand section runs as written', async t => {
  const guide = await readFile(new URL('../docs/remote.md', import.meta.url), 'utf8');
  const section = guide.split('## Estimate a hand position\n')[1].split('\n## ')[0];
  const samples = [...section.matchAll(/```js\n([\s\S]*?)```/g)].map(match => match[1]);
  assert.ok(samples.length, 'the hand section has runnable examples');
  const root = fileURLToPath(new URL('../', import.meta.url));
  await mkdir(path.join(root, '.local'), {recursive: true});
  const scratch = await mkdtemp(path.join(root, '.local/hand-docs-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  for (const [i, sample] of samples.entries()) {
    // Supply the host and game drawing callbacks used by the guide; leave its sample unchanged.
    const file = path.join(scratch, `sample-${i}.mjs`);
    await writeFile(file, `import {EventEmitter} from 'node:events';
const host = new EventEmitter(), drawings = [], movements = [];
const drawHand = (...args) => drawings.push(args);
const moveTool = (...args) => movements.push(args);
${sample}
export {host, hands, drawings, movements};
`);
    const {host, hands, drawings, movements} = await import(pathToFileURL(file));
    host.emit('join', {playerId: 'one'});
    host.emit('join', {playerId: 'two'});
    assert.equal(hands.get('one').hand, 'right');
    host.emit('event', {playerId: 'one', event: 'controller-mode', payload: {mode: 'remote', hand: 'left'}});
    assert.equal(hands.get('one').hand, 'left');
    assert.equal(hands.get('two').hand, 'right');
    const input = {...NEUTRAL(), motion: {orientation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], gyro: [0, 0, 0], accel: [0, 0, 0]}};
    host.emit('input', {playerId: 'one', input, time: 1000});
    host.emit('input', {playerId: 'one', input, time: 1010});
    assert.equal(drawings.length, 2);
    assert.equal(movements.length, 2);
    assert.ok(movements[1][1].every(Number.isFinite));
    assert.equal(hands.get('one').time, 1010);
    const saved = JSON.parse(JSON.stringify(hands.get('one')));
    assert.deepEqual(saved, hands.get('one'));
    hands.set('one', saved);
    host.emit('event', {playerId: 'one', event: 'controller-mode', payload: {mode: 'remote', hand: 'left'}});
    assert.equal(hands.get('one'), saved, 'repeat Hand reports preserve integration');
    host.emit('event', {playerId: 'one', event: 'remote-center', payload: {t: 500}});
    assert.equal(hands.get('one').time, null);
    host.emit('event', {playerId: 'one', event: 'controller-mode', payload: {mode: 'remote'}});
    assert.equal(hands.get('one').hand, 'right', 'omitted Hand defaults to right');
    host.emit('input', {playerId: 'one', input: NEUTRAL(), time: 1020});
    assert.equal(drawings.length, 2, 'touch-only frames do not draw an orientation');
    host.emit('leave', {playerId: 'one'});
    assert.equal(hands.has('one'), false);
    assert.equal(hands.has('two'), true);
  }
});
