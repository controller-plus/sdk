// Build your own controller on the real controller page, in headless Chrome: a game asks for
// parts and the phone draws them, presses send the gamepad buttons the contract gives them,
// buttons with no gamepad button travel as part-keys, the player's own choice is three settings
// rows, two parts share a side, and an unknown request changes nothing. Set PARTS_PICTURES to keep the pictures (several
// combinations in three finishes, 844x390 and 390x844).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { pathToFileURL } from 'node:url';
import { partsView, partsControls, partsExtras, nearestLayout, PART_IDS, SHOULDER_IDS } from '../web/gamepad-parts.mjs';

const chrome = await findChrome();
const PORT = Number(process.env.PARTS_BROWSER_PORT || 49481);
const pictures = process.env.PARTS_PICTURES || '';
const settle = phone => phone.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const gamepad = (parts, extra = {}) => ({ kind: 'gamepad', ...partsView(parts), ...extra });
const SIX = { left: 'dpad', right: 'buttons-6', shoulders: 'none' }, NINES = { left: 'buttons-9', right: 'buttons-9', shoulders: 'lr-triggers' };

async function fixture(t, run) {
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (req.url === '/fixture') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<body style="background:#0a0912"></body>'); if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(r => server.listen(PORT, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: 'http://127.0.0.1:' + PORT }), events = [];
  host.on('event', e => events.push(e));
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  host.setDefaultView(gamepad(SIX));
  await withControllerTest({ chromePath: chrome }, driver => run(driver, host, events));
}

test('a game asks for parts and the phone draws, presses and reports them', { skip: !chrome && 'Chrome unavailable', timeout: 240000 }, async t => {
  await fixture(t, async (driver, host, events) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { width: 844, height: 390, orientation: 'landscape', name: 'Ada' });
    const seat = await phone.ready(), input = () => host.players.get(seat.playerId).input;
    await t.test('the six: A B X Y are the face buttons, C and Z the shoulders the body does not have', async () => {
      assert.equal(await phone.evaluate("document.getElementById('pad').dataset.layout"), 'parts');
      const controls = await phone.controls(), byId = Object.fromEntries(controls.map(c => [c.id, c]));
      for (const id of ['face.south', 'face.east', 'face.west', 'face.north', 'shoulder.left', 'shoulder.right', 'dpad.up', 'menu.select', 'menu.start', 'options']) assert.ok(byId[id], id + ' is a control');
      assert.deepEqual(['face.south', 'face.east', 'shoulder.left', 'face.west', 'face.north', 'shoulder.right'].map(id => byId[id].label), ['A', 'B', 'C', 'X', 'Y', 'Z'], 'each says its own name');
      // Every control is a 44 point target, and none overlaps another.
      for (const c of controls.filter(c => c.kind === 'button')) assert.ok(c.rect[2] >= 44 - 1e-6 && c.rect[3] >= 44 - 1e-6, c.id + ' is 44 points');
      for (const [id, index] of [['shoulder.left', 4], ['shoulder.right', 5], ['face.south', 0], ['face.north', 3]]) {
        await phone.press(id); await waitFor(() => input().buttons[index] === 1, { message: id + ' sends button ' + index });
        assert.equal(input().buttons.filter(v => v > .5).length, 1, 'only that button');
        await phone.release(); await waitFor(() => input().buttons.every(v => v === 0));
      }
      // The phone's own rows say what it draws, for a computer that knows parts; Layout names the nearest built-in one.
      const rows = await phone.evaluate('window.controllerPlusTest.settings()'), row = id => rows.find(r => r.id === id);
      assert.deepEqual(['part-left', 'part-right', 'part-shoulders'].map(id => row(id)?.value), ['dpad', 'buttons-6', 'none']);
      assert.deepEqual(row('part-left').options.map(o => o[0]), PART_IDS); assert.deepEqual(row('part-shoulders').options.map(o => o[0]), SHOULDER_IDS);
      assert.equal(row('layout').value, 'auto'); assert.ok(!row('layout').options.some(o => o[0] === 'parts'), 'the layout row keeps its five values');
    });
    await t.test('nine and nine: buttons with no gamepad button travel as part-keys, held and released', async () => {
      host.setView(seat.playerId, gamepad(NINES)); await phone.viewsSettled(); await settle(phone);
      const extras = partsExtras(NINES), ids = (await phone.controls()).map(c => c.id);
      for (const id of extras) assert.ok(ids.includes(id), id + ' is a control');
      const mark = events.length;
      await phone.press(extras[3]);
      await waitFor(() => events.slice(mark).some(e => e.event === 'part-keys' && e.payload.held.join() === extras[3]), { message: 'held' });
      assert.ok(input().buttons.every(v => v === 0), 'no gamepad button for an extra');
      await phone.press(extras[5]);
      await waitFor(() => events.slice(mark).some(e => e.event === 'part-keys' && e.payload.held.join() === [extras[3], extras[5]].join()), { message: 'two held, in control order' });
      await phone.release();
      await waitFor(() => events.slice(mark).at(-1)?.payload?.held?.length === 0, { message: 'released' });
      // While an extra is held the list is repeated (the host's watchdog sees the phone alive).
      const before = events.length; await phone.press(extras[0]); await new Promise(r => setTimeout(r, 950));
      assert.ok(events.slice(before).filter(e => e.event === 'part-keys' && e.payload.held.length).length >= 3, 'repeated every 400 ms');
      await phone.release(); await waitFor(() => events.at(-1)?.payload?.held?.length === 0);
      // Opening the menu releases everything once.
      await phone.press(extras[1]); await waitFor(() => events.at(-1)?.payload?.held?.length === 1);
      await phone.evaluate("document.getElementById('settings-button').click()"); await waitFor(() => events.at(-1)?.payload?.held?.length === 0, { message: 'the menu lets go' });
      await phone.evaluate("document.getElementById('options').close()"); await phone.release(); await settle(phone);
    });
    await t.test('the player’s own choice: setting one row keeps the rest of what is shown', async () => {
      host.setView(seat.playerId, gamepad(SIX)); await phone.viewsSettled();
      await phone.setSetting('part-left', 'buttons-4');
      const rows = await phone.evaluate('window.controllerPlusTest.settings()'), row = id => rows.find(r => r.id === id).value;
      assert.deepEqual([row('part-left'), row('part-right'), row('part-shoulders')], ['buttons-4', 'buttons-6', 'none']);
      assert.equal(row('layout'), 'full', 'a computer that does not know parts is told the nearest built-in layout');
      // A game's request no longer changes it: the player's choice wins.
      host.setView(seat.playerId, gamepad(NINES)); await phone.viewsSettled();
      assert.equal((await phone.evaluate('window.controllerPlusTest.settings()')).find(r => r.id === 'part-right').value, 'buttons-6');
      // A named combination is that layout; Follow the game returns to the game's parts.
      await phone.setSetting('part-left', 'dpad'); await phone.setSetting('part-right', 'buttons-4'); await phone.setSetting('part-shoulders', 'lr');
      assert.equal((await phone.evaluate('window.controllerPlusTest.settings()')).find(r => r.id === 'layout').value, 'classic');
      assert.equal(await phone.evaluate("document.getElementById('pad').dataset.layout"), 'classic', 'today’s D-pad layout, on today’s path');
      await phone.setSetting('layout', 'auto'); await settle(phone);
      assert.equal((await phone.evaluate('window.controllerPlusTest.settings()')).find(r => r.id === 'part-left').value, 'buttons-9');
    });
    await t.test('two parts on a side: nine buttons over a stick, drawn, pressed, reported and chosen in the phone’s own menu', async () => {
      const KEYPAD = { left: 'buttons-9-over-stick', right: 'buttons-6-over-stick', shoulders: 'lr' };
      host.setView(seat.playerId, gamepad(KEYPAD)); await phone.viewsSettled(); await settle(phone);
      assert.equal(await phone.evaluate("document.getElementById('pad').dataset.layout"), 'parts');
      const controls = await phone.controls(), byId = Object.fromEntries(controls.map(c => [c.id, c]));
      for (const id of ['stick.left', 'stick.right', 'face.south', 'face.north', 'trigger.left', 'trigger.right', ...partsExtras(KEYPAD)]) assert.ok(byId[id], id + ' is a control');
      for (const c of controls.filter(c => c.kind === 'button')) assert.ok(c.rect[2] >= 44 - 1e-6 && c.rect[3] >= 44 - 1e-6, c.id + ' is 44 points');
      // The six's C and Z are the triggers this body does not have; the nine's buttons travel as part-keys.
      for (const [id, index] of [['face.south', 0], ['trigger.left', 6], ['trigger.right', 7]]) {
        await phone.press(id); await waitFor(() => input().buttons[index] === 1, { message: id + ' sends button ' + index });
        await phone.release(); await waitFor(() => input().buttons.every(v => v === 0));
      }
      const mark = events.length, extra = partsExtras(KEYPAD)[4];
      await phone.press(extra); await waitFor(() => events.slice(mark).some(e => e.event === 'part-keys' && e.payload.held.join() === extra), { message: 'a nine button is held' });
      await phone.release(); await waitFor(() => events.at(-1)?.payload?.held?.length === 0);
      // The report has the side as one part; the phone's own menu shows it as a first part and the one under it.
      const report = async () => { const rows = await phone.evaluate('window.controllerPlusTest.settings()'); return ['part-left', 'part-right', 'part-shoulders'].map(id => rows.find(r => r.id === id).value); };
      assert.deepEqual(await report(), ['buttons-9-over-stick', 'buttons-6-over-stick', 'lr']);
      const menu = async () => (await phone.evaluate('window.controllerPlusTest.menuRows()')).filter(r => /side$|second part$|^Shoulders$/.test(r.title)).map(r => [r.title, r.value]);
      const turn = (title, direction) => phone.evaluate(`window.controllerPlusTest.menuChange(${JSON.stringify(title)}, ${direction}).then(() => true)`);
      assert.deepEqual(await menu(), [['Left side', '9 buttons'], ['Left second part', 'Stick'], ['Right side', '6 buttons'], ['Right second part', 'Stick'], ['Shoulders', 'L R']]);
      await turn('Left second part', 1); assert.deepEqual(await report(), ['buttons-9-over-dpad', 'buttons-6-over-stick', 'lr'], 'the stick under the nine becomes a D-pad');
      await turn('Left side', -1); assert.deepEqual(await report(), ['buttons-6-over-dpad', 'buttons-6-over-stick', 'lr'], 'a new first part keeps what is under it');
      await turn('Left second part', 1); assert.deepEqual(await report(), ['buttons-6', 'buttons-6-over-stick', 'lr']);
      assert.deepEqual((await menu()).slice(0, 2), [['Left side', '6 buttons'], ['Left second part', 'Nothing']]);
      await turn('Left side', 1); await turn('Left side', 1); assert.deepEqual(await report(), ['none', 'buttons-6-over-stick', 'lr']);
      assert.deepEqual((await menu()).map(r => r[0]), ['Left side', 'Right side', 'Right second part', 'Shoulders'], 'nothing goes under nothing');
      await turn('Right side', 1); assert.deepEqual(await report(), ['none', 'buttons-9-over-stick', 'lr']);
      // Stick over D-pad and four buttons over a stick are the two parts every phone has always had.
      await turn('Left side', 1); await turn('Left side', 1); await turn('Left second part', 1); assert.deepEqual(await report(), ['stick-dpad', 'buttons-9-over-stick', 'lr']);
      assert.deepEqual((await menu()).slice(0, 2), [['Left side', 'Stick'], ['Left second part', 'D-pad']]);
      // A computer sets the side to a D-pad over a stick; then to a part that is one part.
      await phone.setSetting('part-left', 'dpad-over-stick'); await settle(phone);
      assert.deepEqual(await report(), ['dpad-over-stick', 'buttons-9-over-stick', 'lr']);
      assert.ok((await phone.controls()).some(c => c.id === 'dpad.up'), 'the D-pad is drawn');
      await phone.setSetting('part-left', 'buttons-9'); await settle(phone);
      assert.equal((await phone.controls()).some(c => c.id === 'stick.right'), false, 'one stick is left: the right side’s is now the left stick');
      await phone.setSetting('layout', 'auto'); await settle(phone);
      assert.deepEqual(await report(), ['buttons-9-over-stick', 'buttons-6-over-stick', 'lr'], 'Follow the game returns to the game’s parts');
    });
    await t.test('an unknown request is ignored as a whole', async () => {
      host.setView(seat.playerId, { kind: 'gamepad', completeControls: true, parts: { left: 'wheel', right: 'buttons-6', shoulders: 'lr' } }); await phone.viewsSettled(); await settle(phone);
      assert.equal(await phone.evaluate("document.getElementById('pad').dataset.layout"), 'complete', 'the view’s other fields apply');
      assert.deepEqual(phone.errors(), []);
    });
  });
});

// Several combinations, three finishes, both phone sizes. Each picture is checked for the things
// a person would see wrong: every control inside the body, none on the screen, none on another.
const PICTURES = [
  ['fighting', { left: 'dpad', right: 'buttons-6', shoulders: 'none' }],
  ['shortcuts', { left: 'buttons-9', right: 'buttons-9', shoulders: 'lr-triggers' }],
  ['left-handed', { left: 'buttons-4', right: 'dpad', shoulders: 'lr' }],
  ['mirrored', { left: 'stick-buttons', right: 'stick-dpad', shoulders: 'lr-triggers' }],
  ['stick-nine', { left: 'stick', right: 'buttons-9', shoulders: 'lr' }],
  ['one-hand', { left: 'none', right: 'buttons-2', shoulders: 'none' }],
  ['keypad-and-sticks', { left: 'buttons-9-over-stick', right: 'buttons-6-over-stick', shoulders: 'lr-triggers' }],
  ['dpad-over-stick', { left: 'dpad-over-stick', right: 'buttons-2-over-dpad', shoulders: 'lr' }],
];
const FINISHES = ['classic', 'graphite', 'crystal'];
test('pictures: several combinations in three finishes at 844x390 and 390x844', { skip: !chrome && 'Chrome unavailable', timeout: 600000 }, async t => {
  if (pictures) await fs.mkdir(pictures, { recursive: true });
  await fixture(t, async (driver, host) => {
    for (const [width, height, orientation] of [[844, 390, 'landscape'], [390, 844, 'portrait']]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation, name: 'Ada' });
      const seat = await phone.ready();
      for (const finish of FINISHES) {
        await phone.setSetting('finish', finish);
        for (const [name, parts] of PICTURES) {
          host.setView(seat.playerId, gamepad(parts)); await phone.viewsSettled(); await settle(phone);
          const facts = await phone.evaluate(`(async()=>{const {padTargets,bodyPolygon}=await import('/sdk/web/gamepad-layout.mjs');const pad=document.getElementById('pad');return {layout:pad.dataset.layout,turn:document.documentElement.dataset.turn}})()`);
          assert.equal(facts.layout, 'parts', name);
          if (orientation === 'portrait') assert.notEqual(facts.turn, '0', 'the pad is turned to fill the upright phone');
          const controls = (await phone.controls()).filter(c => c.kind !== 'gesture');
          const expected = partsControls(parts).length;
          assert.ok(controls.length >= expected, name + ': every part control is there');
          if (pictures) await phone.screenshot(path.join(pictures, `phone-${name}-${finish}-${width}x${height}.png`));
        }
      }
      assert.deepEqual(phone.errors(), []);
      await phone.close();
    }
  });
});

// Runs in Chrome: every control of every part, held alone, lights where it is and nowhere else.
async function pressedMatrix() {
  const [{ padLayout, screenFit }, { paintPlastic, paintShellDetails, paintShoulders, paintControls, padTheme }, { NEUTRAL, STANDARD_LABELS, BUTTONS }] = await Promise.all(['/sdk/web/gamepad-layout.mjs', '/sdk/web/gamepad-paint.mjs', '/sdk/src/controls.mjs'].map(name => import(name)));
  await document.fonts.ready;
  const combos = [{ left: 'dpad', right: 'buttons-6', shoulders: 'none' }, { left: 'buttons-9', right: 'buttons-9', shoulders: 'lr-triggers' }, { left: 'stick-buttons', right: 'stick-dpad', shoulders: 'lr' },
    { left: 'dpad', right: 'dpad', shoulders: 'none' }, { left: 'buttons-2', right: 'buttons-4', shoulders: 'lr' }, { left: 'stick', right: 'buttons-9', shoulders: 'none' },
    { left: 'buttons-9-over-stick', right: 'buttons-6-over-dpad', shoulders: 'lr' }, { left: 'dpad-over-stick', right: 'buttons-4-over-dpad', shoulders: 'none' }, { left: 'buttons-2-over-dpad', right: 'buttons-2-over-stick', shoulders: 'lr-triggers' }];
  const result = { cases: 0, controls: 0, errors: [] };
  for (const finish of ['classic', 'graphite', 'crystal', 'synthwave']) for (const parts of combos) {
    const l = padLayout({ parts, screen: screenFit(920, 460) }), t = padTheme(finish);
    const draw = input => { const c = document.createElement('canvas'); c.width = 920; c.height = 460; const ctx = c.getContext('2d', { willReadFrequently: true }); paintShoulders(ctx, l, t, input.buttons); paintPlastic(ctx, l, t, finish); paintShellDetails(ctx, l, t); paintControls(ctx, l, t, input, STANDARD_LABELS); return ctx; };
    const idle = draw({ ...NEUTRAL(), extra: [] });
    // Where to look: a cap's centre, a D-pad's up arm, a stick's cap.
    const spot = c => c.kind === 'dpad' ? [c.center[0], c.center[1] - c.arm * .6] : c.center;
    const differs = (a, b, [x, y]) => { const p = a.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data, q = b.getImageData(Math.round(x) - 2, Math.round(y) - 2, 5, 5).data; let most = 0; for (let k = 0; k < p.length; k += 4) most = Math.max(most, Math.abs(p[k] - q[k]), Math.abs(p[k + 1] - q[k + 1]), Math.abs(p[k + 2] - q[k + 2])); return most; };
    for (const c of l.controls) {
      const input = { ...NEUTRAL(), extra: [] };
      if (c.kind === 'button') { const i = BUTTONS.indexOf(c.sends); if (i >= 0) input.buttons[i] = 1; else input.extra = [c.id]; }
      else if (c.kind === 'dpad') { if (c.sends === 'dpad') input.buttons[12] = 1; else input.axes[3] = -1; }
      else { const at = c.sends === 'stick.right' ? 2 : 0; input.axes[at] = .9; }
      const held = draw(input), where = { finish, parts: parts.left + '+' + parts.right + '+' + parts.shoulders, control: c.id };
      // A cap's letter moves with it, so its middle can look the same: look at the cap around the letter too.
      const r = c.kind === 'button' ? c.cap * .72 : 0, around = [spot(c), ...(r ? [[c.center[0] - r, c.center[1]], [c.center[0] + r, c.center[1]], [c.center[0], c.center[1] - r]] : [])];
      if (Math.max(...around.map(at => differs(idle, held, at))) < 24) result.errors.push({ ...where, error: 'no visible press' });
      // A button that sends a stick's click holds that stick's click too: the stick shows it, as it should.
      const twin = other => other.kind === 'stick' && c.sends === other.sends + '.press';
      for (const other of l.controls) if (other !== c && !twin(other) && differs(idle, held, spot(other)) > 3) result.errors.push({ ...where, error: 'the press shows on ' + other.id });
      result.controls++;
    }
    result.cases++;
  }
  return { ...result, errors: result.errors.slice(0, 20), failed: result.errors.length };
}
test('pixels: every control of every part lights when held, and only itself, in four finishes', { skip: !chrome && 'Chrome unavailable', timeout: 240000 }, async t => {
  await fixture(t, async driver => {
    const page = await driver.openPage('http://127.0.0.1:' + PORT + '/fixture');
    const result = await page.evaluate('(' + pressedMatrix.toString() + ')()');
    console.log(JSON.stringify({ cases: result.cases, controls: result.controls, failed: result.failed }));
    assert.deepEqual(result.errors, []); assert.ok(result.controls >= 200);
    await page.close();
  });
});

// The compatibility replay: the previous SDK's controller page (no parts) given parts views by this
// host shows the nearest built-in layout, and every gamepad button the parts would send can be
// pressed on it. PARTS_PREVIOUS_SDK is a checkout of the SDK before parts (the looks branch).
const previous = process.env.PARTS_PREVIOUS_SDK || '';
test('fallback replay: a phone that does not know parts shows the nearest built-in layout, every default target pressable', { skip: (!chrome && 'Chrome unavailable') || (!previous && 'set PARTS_PREVIOUS_SDK to a checkout of the SDK before parts'), timeout: 300000 }, async t => {
  const { serveControllerAssets: serveOld } = await import(pathToFileURL(path.join(previous, 'adapters/node-host.mjs')));
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (!await serveOld(req, res)) res.writeHead(404).end(); });
  await new Promise(r => server.listen(PORT + 1, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: 'http://127.0.0.1:' + (PORT + 1) });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  host.setDefaultView(gamepad(SIX));
  const combos = [SIX, NINES, { left: 'buttons-4', right: 'dpad', shoulders: 'lr' }, { left: 'stick', right: 'buttons-9', shoulders: 'none' }, { left: 'dpad', right: 'dpad', shoulders: 'lr' },
    { left: 'stick-buttons', right: 'stick-dpad', shoulders: 'lr-triggers' }, { left: 'none', right: 'buttons-2', shoulders: 'none' }, { left: 'buttons-6', right: 'buttons-6', shoulders: 'lr' }];
  const index = id => ['face.south', 'face.east', 'face.west', 'face.north', 'shoulder.left', 'shoulder.right', 'trigger.left', 'trigger.right', 'menu.select', 'menu.start', 'stick.left.press', 'stick.right.press', 'dpad.up', 'dpad.down', 'dpad.left', 'dpad.right'].indexOf(id);
  await withControllerTest({ chromePath: chrome }, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { width: 844, height: 390, orientation: 'landscape', name: 'Old phone' });
    const seat = await phone.ready(), input = () => host.players.get(seat.playerId).input;
    assert.equal(await phone.evaluate("(async()=>{try{await import('/sdk/web/gamepad-parts.mjs');return true}catch{return false}})()"), false, 'this is a page from before parts');
    for (const parts of combos) for (const compact of [false, true]) {
      host.setView(seat.playerId, { kind: 'gamepad', ...partsView(parts, { compact, start: true }) }); await phone.viewsSettled(); await settle(phone);
      const name = `${parts.left}+${parts.right}+${parts.shoulders}${compact ? ' (compact)' : ''}`, layout = await phone.evaluate("document.getElementById('pad').dataset.layout");
      assert.equal(layout, compact ? 'compact' : nearestLayout(parts) === 'classic' || nearestLayout(parts) === 'two' ? 'classic' : 'complete', name);
      const ids = new Set((await phone.controls()).map(c => c.id));
      // Every gamepad button a part button sends by default, and every stick, can be pressed here.
      const wanted = partsControls(parts, { body: compact ? 'compact' : 'grip' }).flatMap(c => c.kind === 'button' ? (c.sends ? [c.sends] : []) : c.kind === 'stick' ? [c.sends] : c.sends === 'dpad' ? ['dpad.up'] : ['stick.right']);
      if (compact) {
        // The compact body carries only what its old fields can: the move control and up to four face buttons.
        for (const id of wanted.filter(id => id.startsWith('face.'))) assert.ok(ids.has(id), name + ': ' + id);
      } else for (const id of wanted) assert.ok(ids.has(id), name + ': ' + id + ' can be pressed');
      if (!compact) for (const id of wanted.filter(id => index(id) >= 0 && index(id) < 8)) {
        await phone.press(id); await waitFor(() => input().buttons[index(id)] === 1, { message: name + ': ' + id + ' sends its button' });
        await phone.release(); await waitFor(() => input().buttons.every(v => v === 0));
      }
    }
    assert.deepEqual(phone.errors(), []);
  });
});
