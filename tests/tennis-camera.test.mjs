// Camera, contact, sound and accessibility checks in one headless Chrome, from natural bot moments.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {withControllerTest, findChrome} from '../testing/index.mjs';
import {startTennisHost} from '../examples/games/tennis-host.mjs';
import * as tennis from '../examples/games/tennis.mjs';

const tmpRoot = process.env.CONTROLLER_PLUS_TEST_TMP || path.join(tmpdir(), 'rally-camera-tests');
const artifacts = process.env.TENNIS_ARTIFACTS || path.join(tmpRoot, 'artifacts');

/** Natural moments from a bot match; the first player is shown as a person on the near side. */
function fixtures(count) {
  const g = tennis.create(Array.from({length: count}, (_, i) => ({id: `p${i}`, name: `Player ${i + 1}`, bot: true})), 42);
  const found = new Map();
  for (let n = 0; n < 40000 && g.public.phase !== 'end'; n++) {
    tennis.step(g, {}, 1 / 60);
    const s = g.public, shot = s.lastShot, nearHit = shot && s.players.find(p => p.id === shot.playerId).team === 0;
    let name;
    if (s.rallyPhase === 'serve' && s.serveAge > .5) name = 'serve';
    if (s.rallyPhase === 'rally' && s.ball.targetTeam === 0 && s.ball.z > 3 && s.ball.z < 5) name = 'incoming';
    if (s.rallyPhase === 'rally' && s.players.some(p => p.team === 0 && Math.abs(p.x) > 3.5)) name = 'sideline';
    if (nearHit && s.time - shot.at < .01 && shot.type === 'drive') name = 'contact';
    if (nearHit && s.time - shot.at < .01 && shot.type === 'lob') name = 'lob';
    if (s.rallyPhase === 'point') name = 'point';
    if (name && !found.has(name)) found.set(name, structuredClone(s));
  }
  for (const name of ['serve', 'incoming', 'sideline', 'contact', 'point']) assert.ok(found.has(name), `Natural ${count}-seat fixture: ${name}`);
  for (const s of found.values()) s.players[0].bot = false; // the person in front of the TV
  return found;
}

test('the camera frames the whole court, the racket meets the ball, sounds play once and Reduce Motion is respected', {timeout: 120000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Install Chrome or set CHROME_PATH.');
  await mkdir(tmpRoot, {recursive: true}); await mkdir(artifacts, {recursive: true});
  const app = await startTennisHost({manual: true});
  const results = [];
  try {
    await withControllerTest({chromePath: chrome, tmpRoot, timeoutMs: 30000}, async driver => {
      const page = await driver.openPage(app.origin, {width: 1920, height: 1080});
      await page.waitFor('rallyCourt.scene.stats().triangles > 0');
      await page.evaluate(`(async () => {
        rallyCourt.scene.destroy();
        document.getElementById('controls').style.display = 'none';
        globalThis.cameraSounds = [];
        globalThis.cameraCheck = (await import('./tennis-scene.mjs')).createRenderer({sound: {play: (...cue) => cameraSounds.push(cue)}});
        globalThis.drawCameraCheck = s => {
          const canvas = document.querySelector('canvas'); canvas.width = innerWidth; canvas.height = innerHeight;
          const ctx = canvas.getContext('2d'), labels = [], fillText = ctx.fillText;
          ctx.fillText = function(value, ...args) {labels.push(String(value)); return fillText.call(this, value, ...args);};
          // Rewind first so each fixture checks settled framing.
          cameraCheck.draw(ctx, {...s, time: -1}, {time: s.time - 1});
          cameraCheck.draw(ctx, s, {time: s.time});
          ctx.fillText = fillText;
          return {...cameraCheck.stats(), labels};
        };
      })()`);
      for (const count of [2, 4]) {
        const states = fixtures(count), mode = count === 2 ? 'singles' : 'doubles';
        for (const [name, s] of states) {
          const stats = await page.evaluate(`drawCameraCheck(${JSON.stringify(s)})`);
          assert.equal(stats.camera.side, 'near'); assert.deepEqual(stats.views, [0]);
          assert.ok(stats.drawCalls < 40, `${mode} ${name}: ${stats.drawCalls} draw calls`);
          for (const p of stats.framing) {
            assert.ok(p.foot.visible && p.top.visible, `${mode} ${name}: player ${p.id} in depth`);
            assert.ok(p.foot.x > 40 && p.foot.x < 1240 && p.top.y > 60 && p.foot.y < 650, `${mode} ${name}: player ${p.id} inside the view ${JSON.stringify(p)}`);
            assert.ok(p.height >= (p.team === 0 ? 130 : 90), `${mode} ${name}: player ${p.id} readable (${p.height} px)`);
          }
          if (name === 'contact' || name === 'lob') assert.ok(stats.contact && stats.contact.distance < .2, `${mode} ${name}: the racket meets the ball ${JSON.stringify(stats.contact)}`);
          results.push({mode, name, stats});
          await page.screenshot(path.join(artifacts, `${mode}-${name}-1920.png`));
        }
        // The contact sound plays once per hit, with the shot's power.
        const contact = states.get('contact'), before = structuredClone(contact);
        before.time = contact.lastShot.at - .01; before.lastShot = null;
        before.effects = before.effects.filter(e => e.at <= before.time); before.effectId = before.effects.at(-1)?.id || 0;
        const sounds = await page.evaluate(`(() => {
          drawCameraCheck(${JSON.stringify(before)}); cameraSounds.length = 0;
          const s = ${JSON.stringify(contact)}, ctx = document.querySelector('canvas').getContext('2d');
          cameraCheck.draw(ctx, s, {time: s.time}); cameraCheck.draw(ctx, s, {time: s.time + .016});
          return cameraSounds;
        })()`);
        const hits = sounds.filter(cue => cue[0] === 'tennisHit');
        assert.equal(hits.length, 1, 'the contact sound plays once per hit');
        assert.equal(hits[0][1], contact.lastShot.power, 'the contact sound receives the shot power');
        // A person's hit names its timing at the racket.
        for (const label of ['Early', 'Perfect', 'Late']) {
          const state = structuredClone(contact); state.lastShot.quality = label; state.lastShot.playerId = state.players[0].id;
          state.time = state.lastShot.at + .1;
          assert.ok((await page.evaluate(`drawCameraCheck(${JSON.stringify(state)})`)).labels.includes(label), `${mode}: draws ${label}`);
        }
        // A moving shot has a short trail; Reduce Motion removes it.
        const flying = structuredClone(contact), steps = [];
        for (let i = 1; i <= 3; i++) {const next = structuredClone(flying); next.time += i / 30; for (const [k, v] of [['x', 'vx'], ['z', 'vz']]) next.ball[k] += next.ball[v] * i / 30; steps.push(next);}
        const trail = await page.evaluate(`(() => {
          drawCameraCheck(${JSON.stringify(contact)});
          const ctx = document.querySelector('canvas').getContext('2d');
          for (const s of ${JSON.stringify(steps)}) cameraCheck.draw(ctx, s, {time: s.time});
          return cameraCheck.stats();
        })()`);
        assert.ok(trail.trail > 0, 'moving shots have a trail');
        await page.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
        const reduced = await page.evaluate(`(() => {const s = ${JSON.stringify(steps.at(-1))}; cameraCheck.draw(document.querySelector('canvas').getContext('2d'), s, {time: s.time + .016}); return cameraCheck.stats();})()`);
        assert.equal(reduced.reducedMotion, true); assert.equal(reduced.trail, 0);
        await page.screenshot(path.join(artifacts, `${mode}-reduce-motion.png`));
        await page.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'no-preference'}]});
        if (count === 2) {
          await page.send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
          await page.evaluate(`(() => {const c = document.querySelector('canvas'); c.width = 1280; c.height = 720; cameraCheck.draw(c.getContext('2d'), ${JSON.stringify(states.get('incoming'))}, {gameplayOnly: true});})()`);
          await mkdir(new URL('../tmp/', import.meta.url), {recursive: true});
          await page.screenshot(fileURLToPath(new URL('../tmp/rally-court-card.png', import.meta.url)));
          await page.send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false});
        }
      }
      // People on both teams split the screen, each side behind its own player.
      const split = fixtures(2).get('incoming'); split.players[1].bot = false;
      const both = await page.evaluate(`drawCameraCheck(${JSON.stringify(split)})`);
      assert.deepEqual(both.views, [0, 1]);
      await page.screenshot(path.join(artifacts, 'singles-split-1920.png'));
      assert.deepEqual(page.errors(), []);
      await page.evaluate('cameraCheck.dispose()');
      // A host can use the standard render hook without the scene wrapper or the tennis adapter.
      const standalone = fixtures(2).get('incoming');
      const colors = await page.evaluate(`(async () => {
        const {render} = await import('./tennis.mjs'), ctx = document.querySelector('canvas').getContext('2d');
        const s = ${JSON.stringify(standalone)};
        render(ctx, s); await new Promise(r => setTimeout(r, 300)); render(ctx, s);
        const {data} = ctx.getImageData(0, 0, ctx.canvas.width, ctx.canvas.height), colors = new Set();
        for (let i = 0; i < data.length; i += 160) colors.add(data[i] + ',' + data[i + 1] + ',' + data[i + 2]);
        return colors.size;
      })()`);
      assert.ok(colors > 500, 'standalone render paints the full 3D court');
      assert.deepEqual(page.errors(), []); await page.close();
    });
  } finally {await app.close();}
  await writeFile(path.join(artifacts, 'camera-checks.json'), JSON.stringify(results, null, 2));
});
