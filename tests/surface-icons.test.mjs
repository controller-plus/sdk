// Shortcut icons (surface-icons-2): offered as a feature, accepted on keys, and each drawn as its
// own picture inside its key's glass, in both key styles (a filled keycap and dark glass).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest} from '../testing/index.mjs';
import {FEATURES, negotiateFeatures} from '../src/protocol.mjs';
import {SURFACE_ICONS_2, normalizeSurface, surface, keys} from '../src/surface.mjs';

test('surface-icons-2 is a feature, and its icons survive normalisation on keys', () => {
  assert(FEATURES.includes('surface-icons-2'));
  assert.deepEqual(negotiateFeatures(['surface-icons-2', 'surface-quick', 'later-thing']), ['surface-quick', 'surface-icons-2']);
  assert.equal(SURFACE_ICONS_2.length, 18);
  const view = surface({id: 'icons', root: keys([...SURFACE_ICONS_2, 'not-an-icon'].map((icon, i) => ({id: 'k' + i, label: icon, icon})), {shape: 'screen', columns: 8})});
  const drawn = normalizeSurface(view.surface).root.keys;
  assert.deepEqual(drawn.slice(0, 18).map(k => k.icon), [...SURFACE_ICONS_2]);
  // An icon nobody draws is dropped; the key keeps its label, which then fills the glass.
  assert.equal(drawn[18].icon, undefined); assert.equal(drawn[18].label, 'not-an-icon');
});

// Runs in Chrome: every new icon on a 96-pixel screen key, filled and glass.
async function iconMatrix(icons) {
  const [{paintKey}, {padTheme}] = await Promise.all(['/sdk/web/surface-paint.mjs', '/sdk/web/gamepad-paint.mjs'].map(u => import(u)));
  const theme = padTheme('classic'), size = 96, scale = 2, out = {errors: [], pictures: {}};
  const draw = (key, fill) => { const c = document.createElement('canvas'); c.width = c.height = size * scale; const g = c.getContext('2d', {willReadFrequently: true}); g.scale(scale, scale); paintKey(g, {label: '', color: '#3b82f6', ...(fill ? {fill: true} : {}), ...key}, [0, 0, size, size], theme, {shape: 'screen'}); return g.getImageData(0, 0, c.width, c.height).data; };
  for (const fill of [true, false]) {
    const blank = draw({}, fill), seen = new Map();
    for (const icon of icons) {
      const data = draw({icon}, fill);
      let ink = 0, outside = 0, sum = 0;
      // The glass inset is 7.5% of the key; the glyph must stay inside it.
      const inset = Math.max(5, size * 0.075) * scale, lo = inset, hi = size * scale - inset;
      for (let y = 0; y < size * scale; y++) for (let x = 0; x < size * scale; x++) {
        const i = (y * size * scale + x) * 4, d = Math.abs(data[i] - blank[i]) + Math.abs(data[i + 1] - blank[i + 1]) + Math.abs(data[i + 2] - blank[i + 2]);
        if (d > 60) { ink++; sum += x * 7 + y * 13; if (x < lo || x > hi || y < lo || y > hi) outside++; }
      }
      if (ink < 200) out.errors.push({icon, fill, error: 'no picture', ink});
      if (outside) out.errors.push({icon, fill, error: 'outside the glass', outside});
      const signature = ink + ':' + sum;
      if (seen.has(signature)) out.errors.push({icon, fill, error: 'same picture as ' + seen.get(signature)});
      seen.set(signature, icon); out.pictures[icon + (fill ? '' : ' glass')] = ink;
    }
  }
  return out;
}

test('every shortcut icon is its own picture, inside the glass, in both key styles', {timeout: 120000}, async t => {
  if (process.platform === 'darwin') assert(Number(execFileSync('memory_pressure', {encoding: 'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1]) >= 25);
  const port = Number(process.env.SURFACE_ICONS_PORT || 49573);
  const server = http.createServer(async (req, res) => { if (req.url === '/fixture') return res.writeHead(200, {'Content-Type': 'text/html'}).end('<body></body>'); if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(r => server.listen(port, '127.0.0.1', r)); t.after(async () => { server.closeAllConnections(); await new Promise(r => server.close(r)); });
  await withControllerTest({timeoutMs: 100000}, async driver => {
    const page = await driver.openPage('http://127.0.0.1:' + port + '/fixture');
    const result = await page.evaluate('(' + iconMatrix.toString() + ')(' + JSON.stringify(SURFACE_ICONS_2) + ')');
    assert.deepEqual(result.errors, []);
    assert.equal(Object.keys(result.pictures).length, 36);
    await page.close();
  });
});
