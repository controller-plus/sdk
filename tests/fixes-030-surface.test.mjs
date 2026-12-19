import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ControllerHost } from '../adapters/node-host.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { FEATURES } from '../src/protocol.mjs';
import { SurfacePatchUpdates } from '../src/surface-patches.mjs';
import { surface, column, lcd, keys, normalizeSurface, validateSurfacePatch, mergeSurfacePatch, asSurface } from '../src/surface.mjs';
import { applySurfacePatch } from '../web/surface-patch.mjs';
import { denseIds, denseView, clearing, scheduler } from './surface-patch-fixtures.mjs';

for (const kind of ['direct host', 'RelayRoom']) test(`coalescing valid clears delivers every target: ${kind}`, async t => {
  const host = kind === 'direct host'
    ? new ControllerHost({ server: http.createServer(), origin: 'http://127.0.0.1:49800' })
    : new RelayRoom({ room: 'TEST01', joinURL: 'http://127.0.0.1:49800/join', endpoint: 'ws://127.0.0.1:49800/ws', hostToken: 'test-only' }, class {}, { peer: false, localControllers: false });
  t.after(() => host.close());
  if (host.session) host.session.features = new Set(FEATURES);
  host.players.set('p1', { id: 'p1', source: 'phone', features: new Set(FEATURES) });
  let phone = denseView();
  if (host.views) host.views.set('p1', structuredClone(phone)); else host.players.get('p1').view = structuredClone(phone);
  const clock = scheduler(), sent = [];
  host.surfaceUpdates.close();
  host.surfaceUpdates = new SurfacePatchUpdates((id, patch) => {
    validateSurfacePatch(patch);
    sent.push(clock.now()); phone = mergeSurfacePatch(phone, patch);
  }, clock);
  host.patchSurface('p1', { surface: 'dense', parts: { score: { text: 'Go' } } });
  clock.tick(1);
  host.patchSurface('p1', clearing(denseIds.slice(0, 70)));
  assert.doesNotThrow(() => host.patchSurface('p1', clearing(denseIds.slice(70))));
  for (let at = 50; at <= 200; at += 50) clock.tick(at);
  const saved = host.views?.get('p1') ?? host.players.get('p1').view;
  assert.deepEqual(phone, saved, 'the delivered surface must equal the saved surface');
  assert.ok(sent.every((at, i) => i === 0 || at - sent[i - 1] >= 50), 'bounded packets keep the cadence');
  assert.equal(host.patchSurface('p1', clearing(denseIds.slice(70))), true);
  console.log(JSON.stringify({ kind, packets: sent.length, lastLabel: phone.surface.root.children.at(-1).keys.at(-1).label ?? null }));
});

test('quiz questions and sentence answers survive normalization and legacy choices', () => {
  const question = 'A baker shares twenty-four slices between six friends. How many slices should each friend receive?';
  const answer = 'Four slices for each friend';
  const desc = normalizeSurface(surface({ id: 'quiz', root: column([lcd({ text: question }), keys([{ label: answer }])]) }).surface);
  assert.equal(desc.root.children[0].text, question);
  assert.equal(desc.root.children[1].keys[0].label, answer);
  const old = asSurface({ kind: 'choices', text: question, choices: [{ id: 'a', label: answer }] });
  assert.equal(normalizeSurface(old.surface).root.children[1].keys[0].label, answer);
});

test('overlong surface text warns the author through the host error event', async t => {
  const host = new ControllerHost({ server: http.createServer(), origin: 'http://127.0.0.1:49800' });
  t.after(() => host.close());
  host.players.set('p1', { id: 'p1', features: new Set(FEATURES) });
  const errors = []; host.on('error', e => errors.push(e));
  host.setView('p1', surface({ id: 'quiz', root: lcd({ id: 'question', text: 'x'.repeat(513) }) }));
  assert.ok(errors.some(e => e.code === 'surface_text_too_long' && e.limit === 512 && e.length === 513));
});

test('LCD sub, meter and flash patches validate, merge, clear and preserve identity', () => {
  const view = surface({ id: 'hud', root: lcd({ id: 'score', text: 'Ready' }) });
  const changes = { sub: 'Perfect', meter: { label: 'Combo', value: 7, max: 8 }, flash: { text: 'Well timed', id: 'hit-1', tone: 'good' } };
  const patch = { surface: 'hud', parts: { score: changes } };
  assert.deepEqual(validateSurfacePatch(patch), patch);
  const merged = mergeSurfacePatch(view, patch);
  assert.deepEqual(merged.surface.root, { ...view.surface.root, ...changes });
  const desc = normalizeSurface(view.surface), node = desc.root;
  assert.equal(applySurfacePatch(desc, patch), true);
  assert.equal(desc.root, node);
  assert.deepEqual(node.meter, changes.meter);
  for (const fields of [{ meter: { value: NaN } }, { meter: { max: 0 } }, { flash: { tone: 'nope' } }, { flash: { text: 'x'.repeat(121) } }]) {
    assert.throws(() => validateSurfacePatch({ surface: 'hud', parts: { score: fields } }), { code: 'invalid_surface_patch' });
  }
  const clear = { surface: 'hud', parts: { score: { sub: null, meter: null, flash: null } } };
  assert.equal(applySurfacePatch(desc, clear), true);
  assert.ok(!node.sub && !node.meter && !node.flash);
  assert.equal(mergeSurfacePatch(merged, clear).surface.root.text, 'Ready');
});
