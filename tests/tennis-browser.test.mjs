// One Chrome process for host + two phones, then host + four phones. Real SDK transport and DOM
// sensors; every hit is a phone stroke the game found in live sensor frames. No points are injected.
import test from 'node:test';
import assert from 'node:assert/strict';
import {access, mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {startTennisHost} from '../examples/games/tennis-host.mjs';
import {createGame} from '../examples/games/index.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const controllerRoot = process.env.CONTROLLER_PLUS_REMOTE_SDK || root;
const tmpRoot = process.env.CONTROLLER_PLUS_TEST_TMP || path.join(tmpdir(), 'rally-court-tests');
const artifacts = process.env.TENNIS_ARTIFACTS || path.join(tmpRoot, 'artifacts');
const speed = input => input?.motion?.gyro ? Math.hypot(...input.motion.gyro) : 0;
let remoteAvailable = false;
try {await access(path.join(controllerRoot, 'src/remote.mjs')); remoteAvailable = true;} catch {}

test('Rally Court plays full singles and doubles matches through Remote phones and renders in Chrome', {timeout: 420000}, async t => {
  const chrome = await findChrome();
  if (!chrome) return t.skip('Install Chrome or set CHROME_PATH.');
  if (!remoteAvailable) return t.skip('Merge the Remote SDK, or set CONTROLLER_PLUS_REMOTE_SDK to its read-only checkout.');
  await mkdir(tmpRoot, {recursive: true}); await mkdir(artifacts, {recursive: true});
  const results = [];
  await withControllerTest({chromePath: chrome, tmpRoot, timeoutMs: 20000}, async driver => {
    for (const count of [2, 4]) {
      const app = await startTennisHost({manual: true, controllerRoot});
      const mode = count === 4 ? 'doubles' : 'singles', phones = [], pages = [];
      try {
        const page = await driver.openPage(app.origin, {width: 1920, height: 1080}); pages.push(page);
        await page.waitFor('rallyCourt.scene.stats().triangles > 0');
        const save = async name => {
          await page.waitFor(`rallyCourt.scene.view && Math.abs(rallyCourt.scene.view.time - ${app.game?.public.time || 0}) < 0.0001`, {message: `Rendering ${name}`});
          await page.screenshot(path.join(artifacts, `${mode}-${name}.png`));
          await writeFile(path.join(artifacts, `${mode}-${name}.json`), JSON.stringify({state: app.game?.public, stats: await page.evaluate('rallyCourt.scene.stats()')}, null, 2));
        };
        const seats = [];
        for (let i = 0; i < count; i++) {
          const phone = await driver.openPhone(app.joinURL, {name: ['Kaan', 'Mina', 'Luca', 'Tess'][i], mode: 'remote'});
          phones.push(phone); const seat = await phone.ready(); seats.push(seat.playerId);
          await phone.setSetting('tilt', true);
          await phone.evaluate('(() => {window.spin=0;window.rally=setInterval(()=>{controllerPlusTest.orientation({alpha:0,beta:90,gamma:0});controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:window.spin},acceleration:{x:0,y:0,z:0},interval:30});},30);})()');
        }
        for (const id of seats) await waitFor(() => !!app.inputs.get(id)?.motion);
        if (count === 2) await page.screenshot(path.join(artifacts, 'lobby.png'));
        app.start({mode}); app.advance(130);
        const byId = new Map(seats.map((id, i) => [id, phones[i]]));
        // One phone stroke: the game sees it in the sensor frames while it steps.
        const captured = new Set(), hitters = new Set();
        const stroke = async id => {
          const phone = byId.get(id), before = app.game.public.lastShot;
          await phone.evaluate('window.spin=600'); await waitFor(() => speed(app.inputs.get(id)) >= 3);
          for (let tick = 0; tick < 12; tick++) {
            app.advance();
            const shot = app.game.public.lastShot;
            if (shot !== before && shot?.type !== 'serve' && !captured.has('hit')) {await save('hit'); captured.add('hit');}
          }
          await phone.evaluate('window.spin=0'); await waitFor(() => speed(app.inputs.get(id)) < 1);
        };
        let iteration = 0;
        while (app.game.public.phase !== 'end' && iteration++ < 20000) {
          const s = app.game.public;
          if (s.rallyPhase === 'serve' && s.serveAge > .5) {await stroke(s.server); continue;}
          if (s.rallyPhase === 'rally' && s.meet && !s.meet.missed && s.meet.at - s.time < .1) {
            const receiver = s.players.find(p => p.id === s.meet.playerId);
            // The far side lets every sixth ball go so points end.
            if (!(receiver.team === 1 && s.rally >= 5)) {await stroke(receiver.id); continue;}
          }
          app.advance();
          const current = app.game.public, shot = current.lastShot;
          if (shot) hitters.add(shot.playerId);
          if (current.rally >= 2 && current.rallyPhase === 'rally' && current.ball.targetTeam === 0 && current.ball.z > 3 && !captured.has('rally')) {await save('rally'); captured.add('rally');}
          if (shot && shot.type !== 'serve' && current.time - shot.at < .05 && !captured.has('hit')) {await save('hit'); captured.add('hit');}
          if (current.rallyPhase === 'point' && !captured.has('point')) {await save('point'); captured.add('point');}
        }
        const s = app.game.public;
        assert.equal(s.phase, 'end', 'the phones played a complete match without score injection');
        assert.ok(s.bestRally >= 4, `phones rallied (${s.bestRally} shots)`);
        assert.equal(hitters.size, count, 'every phone hits the ball');
        assert.ok(app.rumble.length > 10);
        for (const name of ['rally', 'hit', 'point']) assert.ok(captured.has(name), `${mode}: captured ${name}`);
        await save('match-end');
        for (const [i, phone] of phones.entries()) {
          await waitFor(async () => (await phone.snapshot()).view?.phase === 'end');
          const snapshot = await phone.snapshot();
          assert.equal(snapshot.view.kind, 'remote'); assert.ok(snapshot.view.instruments.lcd[0].startsWith('GAMES'));
          assert.equal(snapshot.view.buttons[0].label, 'Play again');
          assert.ok((await phone.feedback()).some(f => f.frame.mode === 'rumble'));
          assert.deepEqual(phone.errors(), []);
          if (i === 0 && count === 2) await phone.screenshot(path.join(artifacts, 'phone-end.png'));
        }
        assert.deepEqual(page.errors(), []);
        const stats = await page.evaluate('rallyCourt.scene.stats()');
        assert.deepEqual(stats.views, [0, 1], 'people on both teams split the screen');
        assert.ok(stats.drawCalls < 60, `draw calls ${stats.drawCalls}`);
        results.push({phones: count, mode: s.mode, result: s.result, simulatedSeconds: s.time, hits: app.rumble.length, stats});
        // A 2D state takes over from the tennis scene, then 3D can reopen.
        const race = createGame('bumper-circuit', [{id: 'local', name: 'You'}], 1).state.public;
        await page.evaluate(`rallyCourt.scene.push(${JSON.stringify(race)})`);
        await page.waitFor('rallyCourt.scene.stats().renderer === null');
        await page.evaluate(`rallyCourt.scene.push(${JSON.stringify(s)})`);
        await page.waitFor('rallyCourt.scene.stats().triangles > 0');
        assert.deepEqual(page.errors(), []);
      } finally {for (const p of [...phones, ...pages]) await p.close(); await app.close();}
    }
  });
  await writeFile(path.join(artifacts, 'browser-results.json'), JSON.stringify(results, null, 2));
});
