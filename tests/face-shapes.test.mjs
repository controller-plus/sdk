// PlayStation shapes on the face buttons: the rules a controller follows (which lettering is
// shown, what a computer's letters become), and the painter's pixels in every finish: each shape
// is drawn as a path in the finish's own letter colour, centred on its button, inside it, with
// nothing typed and no finish colour changed. The numbers are the shapes contract's.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest} from '../testing/index.mjs';
import {SHAPE_LABELS, SHAPE_OF, SHAPE_NAMES, SHAPE_STROKE, isShape, shapeLabels, spokenLabel, labelSet} from '../web/face-shapes.mjs';
import {STANDARD_LABELS, CLASSIC_LABELS} from '../src/controls.mjs';

test('which lettering a controller shows, and what a computer’s letters become', () => {
  // The player's own choice wins; "auto" follows the game or computer; anything unknown is classic, as before.
  assert.equal(labelSet('auto', 'playstation'), 'playstation'); assert.equal(labelSet('auto', 'standard'), 'standard'); assert.equal(labelSet('auto', 'classic'), 'classic');
  assert.equal(labelSet('auto', undefined), 'classic'); assert.equal(labelSet('auto', 'something-newer'), 'classic'); assert.equal(labelSet(undefined, 'playstation'), 'playstation');
  for (const own of ['standard', 'classic', 'playstation']) for (const game of ['standard', 'classic', 'playstation', undefined]) assert.equal(labelSet(own, game), own);
  // Cross at the bottom, circle right, square left, triangle on top.
  assert.deepEqual(SHAPE_LABELS, {'face.south':'cross', 'face.east':'circle', 'face.west':'square', 'face.north':'triangle'});
  // With shapes shown, the letters a computer sends are drawn as their shapes wherever they sit;
  // any other label (a shoulder, OFF, a game's word) stays text.
  assert.deepEqual(shapeLabels(STANDARD_LABELS), SHAPE_LABELS);
  assert.deepEqual(shapeLabels(CLASSIC_LABELS), {'face.south':'circle', 'face.east':'cross', 'face.west':'triangle', 'face.north':'square'});
  assert.deepEqual(shapeLabels({'face.south':'Y', 'face.east':'L2', 'face.west':'OFF', 'face.north':'JUMP'}), {'face.south':'triangle', 'face.east':'L2', 'face.west':'OFF', 'face.north':'JUMP'});
  assert.deepEqual(SHAPE_OF, {A:'cross', B:'circle', X:'square', Y:'triangle'});
  // Spoken and written out, a shape has its name; a letter stays a letter.
  assert.deepEqual(Object.keys(SHAPE_NAMES).map(spokenLabel), ['Cross', 'Circle', 'Square', 'Triangle']); assert.equal(spokenLabel('A'), 'A'); assert.equal(spokenLabel(undefined), undefined);
  // A shape's word is lowercase; letters and a game's own words are uppercase, so they never collide.
  for (const word of ['CROSS', 'A', 'X', 'O', '', undefined, 'toString']) assert.equal(isShape(word), false, String(word));
  assert.equal(SHAPE_STROKE, 0.15);
});

test('the browser controller offers Shapes and follows the same rules', async () => {
  const [page, controller, remote] = await Promise.all(['web/controller.html', 'web/controller.mjs', 'web/remote.mjs'].map(name => fs.readFile(new URL('../' + name, import.meta.url), 'utf8')));
  // The option in the settings report is how a controller says it can draw shapes.
  assert.match(page, /<select id="label-select"><option value="auto">Follow game<\/option><option value="standard">A at the bottom \(Xbox style\)<\/option><option value="classic">B at the bottom \(Nintendo style\)<\/option><option value="playstation">Shapes \(PlayStation style\)<\/option><\/select>/);
  assert.match(controller, /labelSet\(\$\("label-select"\)\.value, latestView\?\.labels\)/); assert.match(controller, /set==="playstation"\?shapeLabels\(given\):given/);
  assert.match(remote, /labelSet\(\) === "playstation"/);
  // No typed shape characters anywhere a face button is drawn.
  for (const name of ['web/gamepad-paint.mjs', 'web/wheel-flight-paint.mjs', 'web/remote.mjs', 'web/face-shapes.mjs', 'web/controller.mjs']) assert.doesNotMatch(await fs.readFile(new URL('../' + name, import.meta.url), 'utf8'), /[×○□△✕◯]/u, name);
});

// Runs in Chrome: every finish, both the two-stick and the D-pad layout, idle and held.
async function shapeMatrix() {
  const [{paintControls, padTheme}, {padLayout, screenFit, FACE_IDS}, {FINISHES}, {SHAPE_LABELS, shapePath, SHAPE_STROKE}, {NEUTRAL, STANDARD_LABELS}] = await Promise.all(['/sdk/web/gamepad-paint.mjs', '/sdk/web/gamepad-layout.mjs', '/sdk/web/finish-catalogue.mjs', '/sdk/web/face-shapes.mjs', '/sdk/src/controls.mjs'].map(name => import(name)));
  await document.fonts.ready;
  const scale = 2, blank = Object.fromEntries(FACE_IDS.map(id => [id, '']));
  const typed = []; const fillText = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function(text, ...rest) { typed.push(String(text)); return fillText.call(this, text, ...rest); };
  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const result = {cases:0, shapes:0, errors:[], maxOffset:0, maxReach:0};
  for (const finish of FINISHES) for (const complete of [true, false]) for (const held of [false, true]) {
    const l = padLayout({complete, screen:screenFit(920, 460)}), t = padTheme(finish), w = 1100, h = 600;
    const draw = labels => { const c = document.createElement('canvas'); c.width = w * scale; c.height = h * scale; const ctx = c.getContext('2d', {willReadFrequently:true}); ctx.scale(scale, scale); const input = NEUTRAL(); if (held) for (const i of [0, 1, 2, 3]) input.buttons[i] = 1; paintControls(ctx, l, t, input, labels); return ctx; };
    typed.length = 0;
    const none = draw(blank), shapes = draw(SHAPE_LABELS), letters = draw(STANDARD_LABELS);
    if (typed.some(text => /cross|circle|square|triangle|[×○□△]/i.test(text))) result.errors.push({finish, complete, held, error:'a shape was typed'});
    l.faces.forEach((c, i) => {
      if (!c) return;
      const r = l.faceRadius, dy = held ? 4 : 0, cx = c[0] * scale, cy = (c[1] + dy) * scale, R = Math.ceil(r * scale), x0 = Math.round(cx) - R, y0 = Math.round(cy) - R, size = R * 2;
      const a = none.getImageData(x0, y0, size, size).data, b = shapes.getImageData(x0, y0, size, size).data, d = letters.getImageData(x0, y0, size, size).data;
      const change = (k, other) => Math.max(Math.abs(a[k] - other[k]), Math.abs(a[k + 1] - other[k + 1]), Math.abs(a[k + 2] - other[k + 2]));
      let most = 0, letterMost = 0; for (let k = 0; k < b.length; k += 4) { most = Math.max(most, change(k, b)); letterMost = Math.max(letterMost, change(k, d)); }
      let n = 0, sx = 0, sy = 0, reach = 0, colour = [0, 0, 0], strong = 0, outside = 0;
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        const k = (y * size + x) * 4, diff = change(k, b);
        const px = x0 + x + .5 - cx, py = y0 + y + .5 - cy, dist = Math.hypot(px, py);
        // The neon finishes glow around the shape as they do around a letter: the ink itself is what is measured.
        if (diff < most * .6) continue;
        n++; sx += px; sy += py; reach = Math.max(reach, dist);
        if (dist > .52 * R + 1.5) outside++;
        if (diff >= most * .9) { strong++; for (let j = 0; j < 3; j++) colour[j] += b[k + j]; }
      }
      const id = FACE_IDS[i], where = {finish, complete, held, button:id};
      result.shapes++;
      // As readable as the letter it replaces: the same ink against the same button.
      if (most < letterMost * .8 || most < 12) { result.errors.push({...where, error:'fainter than the letter', shape:most, letter:letterMost}); return; }
      if (n < R * R * .03) { result.errors.push({...where, error:'no shape drawn', pixels:n}); return; }
      const offset = Math.hypot(sx / n, sy / n); result.maxOffset = Math.max(result.maxOffset, offset / scale); result.maxReach = Math.max(result.maxReach, reach / R);
      // Centred by its centre of mass: within 1 unit on the phone-sized drawing (1 point).
      if (offset / scale > 1) result.errors.push({...where, error:'off centre', offset:offset / scale});
      if (outside > n * .01) result.errors.push({...where, error:'outside its bounds', reach:reach / R});
      // Drawn in the letter colour of the finish (white under the neon finishes' glow, as their letters are).
      const neon = !t.mixed && (t.buttonFX ?? t.fx) === 'neon', want = rgb(neon ? '#ffffff' : t.labels[i]), got = colour.map(v => v / Math.max(1, strong));
      if (strong && Math.max(...got.map((v, j) => Math.abs(v - want[j]))) > 40) result.errors.push({...where, error:'not the letter colour', got:got.map(Math.round), want});
      // It is a different picture from the letter, and the button around it is untouched.
      // All three channels: a white shape and a white letter on a red button differ only in green and blue.
      let same = true; for (let k = 0; k < b.length && same; k += 4) if (Math.max(Math.abs(b[k] - d[k]), Math.abs(b[k + 1] - d[k + 1]), Math.abs(b[k + 2] - d[k + 2])) > 24) same = false;
      if (same) result.errors.push({...where, error:'the letter was drawn'});
      const ring = (ctx, angle) => ctx.getImageData(Math.round(cx + Math.cos(angle) * R * .9), Math.round(cy + Math.sin(angle) * R * .9), 1, 1).data;
      for (const angle of [.4, 1.9, 3.5, 5.2]) { const p = ring(shapes, angle), q = ring(none, angle); if (Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2])) > 6) result.errors.push({...where, error:'the button itself changed'}); }
    });
    result.cases++;
  }
  // The geometry itself: every shape's stroke stays inside 0.52 of the cap's radius.
  const probe = document.createElement('canvas').getContext('2d'); probe.lineWidth = SHAPE_STROKE * 100; probe.lineCap = probe.lineJoin = 'round';
  for (const shape of Object.values(SHAPE_LABELS)) { const path = shapePath(shape, [0, 0], 100); for (let a = 0; a < 360; a += 3) { const x = Math.cos(a * Math.PI / 180) * 53, y = Math.sin(a * Math.PI / 180) * 53; if (probe.isPointInStroke(path, x, y)) result.errors.push({shape, error:'reaches past 0.52 r', angle:a}); } }
  CanvasRenderingContext2D.prototype.fillText = fillText;
  return {...result, errors:result.errors.slice(0, 16), failed:result.errors.length};
}

test('shapes are drawn, centred and in the letter colour, in every finish and layout', {timeout:180000}, async t => {
  if (process.platform === 'darwin') assert(Number(execFileSync('memory_pressure', {encoding:'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1]) >= 25);
  const port = Number(process.env.FACE_SHAPES_PORT || 48951);
  const server = http.createServer(async (req, res) => { if (req.url === '/fixture') return res.writeHead(200, {'Content-Type':'text/html'}).end('<body style="background:#0a0912"></body>'); if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(r => server.listen(port, '127.0.0.1', r)); t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  await withControllerTest({timeoutMs:150000}, async driver => {
    const page = await driver.openPage('http://127.0.0.1:' + port + '/fixture');
    const result = await page.evaluate('(' + shapeMatrix.toString() + ')()');
    console.log(JSON.stringify({cases:result.cases, shapes:result.shapes, failed:result.failed, maxOffset:Number(result.maxOffset.toFixed(3)), maxReach:Number(result.maxReach.toFixed(3))}));
    if (process.env.FACE_SHAPES_QA_DIR) await fs.writeFile(process.env.FACE_SHAPES_QA_DIR + '/sdk-face-shapes.json', JSON.stringify(result, null, 2) + '\n');
    assert.deepEqual(result.errors, []); assert(result.cases >= 96 * 2); assert(result.shapes >= result.cases * 2);
    await page.close();
  });
});
