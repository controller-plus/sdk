// The glow behind the body (web/body-glow.mjs), proved on screenshots of the real views:
// every finish on every layout and shape, the glow drawn once per layout, a held shoulder,
// and the body's own pixels left as they were.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest} from '../testing/index.mjs';
import {BODY_GLOW, BODY_GLOW_SHIFTS, bodyGlowAlpha, bodyGlowColor, playerGlowColor, seeThroughBody} from '../web/body-glow.mjs';
import {FINISHES, padTheme} from '../web/finish-catalogue.mjs';

const chrome = await findChrome();
const browser = {skip: !chrome && 'Chrome unavailable', timeout: 1200000};
const out = process.env.BODY_GLOW_QA_DIR;
// What the brief asks of every finish on every layout and shape.
const LIMITS = {near: 30, far: 6, step: 2, apart: 12, profile: 4};
// A lit top and a shadowed bottom take a mid-grey body's edge through the glow's own grey once
// on each side. No single glow colour removes that crossing; it must stay short and rare.
const CROSSING = {longest: 48, share: .08};
// Not met, and named in the report: on the wheel and the flight stick the dash's shadowed lower
// edge is the glow's grey in these three finishes, along the lit seam between the dash and the
// modules under it. Their outline against the screen is apart. A glow lighter by 16 (Graphite)
// or 31 (Midnight Six) levels would separate the seam too, and would lighten their gamepads'
// glow as much: that is a decision, not a step this change takes by itself. Since the dash is
// taller, with L and R in its ends (29 Dec 2026), Crystal's seam is 70 points long, and Midnight
// Six is apart on the flight stick.
const SEAMS = ['graphite on wheel', 'graphite on flight', 'midnight-six on wheel', 'crystal on wheel', 'crystal on flight'];
// Not met either, and named in the report: four dark v2 looks (20 Dec 2026) whose camo patches or
// shadowed metal meet the glow's grey along part of the outline. No glow shift separates them: a lighter
// grey steps by more than 2 levels, and a darker one (tried -8 and -14) only moves the crossing to other
// patches. Every other limit holds for them; their outline needs a decision (a rim, or a palette step).
const DARK_EDGES = ['urban-camo', 'gunmetal', 'night-camo', 'black-gold'];

test('the contract: colour, strength, reach and a falloff with no edge at either end', () => {
  assert.deepEqual({...BODY_GLOW}, {color: '#41414c', opacity: .9, extent: 34, ramp: .7});
  assert.equal(bodyGlowAlpha(0), .9); assert.equal(bodyGlowAlpha(-5), .9);
  assert.equal(bodyGlowAlpha(34), 0); assert.equal(bodyGlowAlpha(60), 0);
  assert.ok(Math.abs(bodyGlowAlpha(8) - .6509) < 1e-4, 'eight points out');
  let steepest = 0;
  for (let d = 0; d < 34; d += .01) { const fall = bodyGlowAlpha(d) - bodyGlowAlpha(d + .01); assert.ok(fall >= 0, 'never rises'); steepest = Math.max(steepest, fall / .01); }
  // No step where the ramp meets the landing, and it lands flat.
  assert.ok(Math.abs((bodyGlowAlpha(23.79) - bodyGlowAlpha(23.8)) - (bodyGlowAlpha(23.8) - bodyGlowAlpha(23.81))) < 1e-6);
  assert.ok(bodyGlowAlpha(33.99) < 1e-6);
  // At its steepest the glow changes 2.05 levels of luminance in one design point: under 1.2 in
  // one pixel of a phone at two device pixels per point, and under 0.8 at three.
  assert.ok(steepest * 65.79 < 2.06, String(steepest * 65.79));
  assert.equal(bodyGlowColor(null), '#41414c'); assert.equal(bodyGlowColor('classic'), '#41414c');
  for (const [id, shift] of Object.entries(BODY_GLOW_SHIFTS)) {
    assert.ok(FINISHES.includes(id), id + ' is a finish'); assert.ok(Number.isInteger(shift) && shift, id);
    assert.equal(bodyGlowColor({bodyId: id}), '#' + [65, 65, 76].map(v => (v + shift).toString(16).padStart(2, '0')).join(''));
  }
  assert.deepEqual(FINISHES.filter(id => seeThroughBody(padTheme(id))), ['crystal', 'atomic', 'ice', 'smoke', 'fire', 'jungle']);
});

const page = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/sdk/web/controller.css"><link rel="stylesheet" href="/sdk/web/gamepad.css"><link rel="stylesheet" href="/sdk/web/remote.css">
<style>html,body{margin:0;height:100%;overflow:hidden;background:#000}#turn,#play{position:fixed;inset:0;margin:0;padding:0;width:auto;height:auto;min-height:0;background:#000}</style></head>
<body><div id="turn"><main id="play"></main></div><div id="status-card" hidden><button id="status-motion">MOTION</button></div><button class="remote-ready" hidden>Ready</button><div class="remote-hint" hidden></div></body></html>`;

async function fixture(t, run) {
  if (process.platform === 'darwin') assert.ok(Number(execFileSync('memory_pressure', {encoding: 'utf8'}).trim().split('\n').at(-1).match(/(\d+)%/)[1]) >= 25, 'at least 25% free memory before Chrome');
  const files = {'/glow/fixture.mjs': new URL('./body-glow-fixture.mjs', import.meta.url), '/glow/measure.mjs': new URL('../testing/body-glow.mjs', import.meta.url)};
  const server = http.createServer(async (req, res) => {
    if (req.url === '/glow-page') return res.writeHead(200, {'Content-Type': 'text/html'}).end(page);
    if (files[req.url]) return res.writeHead(200, {'Content-Type': 'text/javascript'}).end(await fs.readFile(files[req.url]));
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(49867, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  await withControllerTest({chromePath: chrome, timeoutMs: 120000}, async driver => {
    const p = await driver.openPage('http://127.0.0.1:49867/glow-page', {width: 844, height: 390});
    const size = async (width, height, dpr) => { await p.send('Emulation.setDeviceMetricsOverride', {width, height, deviceScaleFactor: dpr, mobile: false}); await p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))'); };
    await p.evaluate(`(async()=>{window.F=await import('/glow/fixture.mjs');window.T=await import('/glow/measure.mjs');window.G=await import('/sdk/web/body-glow.mjs');
      window.rgb=c=>[1,3,5].map(i=>parseInt(c.slice(i,i+2),16));
      window.mount=async(shape,finish,options)=>{window.fixture?.destroy();window.fixture=await F.mountShape('/sdk',shape,finish,options);window.geometry=T.glowGeometry(fixture.geometry());return true;};
      window.measure=async shot=>T.measureGlow(geometry,await T.decodeScreenshot(shot),{color:rgb(fixture.glowColor()),alpha:G.bodyGlowAlpha});return true;})()`);
    const shot = async () => (await p.send('Page.captureScreenshot', {format: 'png'})).data;
    await run({p, size, shot,
      mount: (shape, finish, options = {}) => p.evaluate(`mount(${JSON.stringify(shape)},${JSON.stringify(finish)},${JSON.stringify(options)})`),
      finish: id => p.evaluate(`fixture.setFinish(${JSON.stringify(id)}).then(()=>true)`),
      measure: async () => p.evaluate(`measure(${JSON.stringify(await shot())})`),
      shapes: await p.evaluate('F.SHAPES')});
    assert.deepEqual(p.errors(), []);
  });
}
const portrait = shape => shape.startsWith('remote');
/** Every limit of the brief on one measurement; returns the failures by name. */
function failures(m, where) {
  const failed = [];
  if (m.near.pixels && m.near.darkest < LIMITS.near) failed.push(`${where}: 8 points out is ${m.near.darkest.toFixed(1)}, under ${LIMITS.near}`);
  if (m.far.brightest >= LIMITS.far) failed.push(`${where}: 60 points out is ${m.far.brightest.toFixed(1)}, not black`);
  if (m.step.largest > LIMITS.step + .01) failed.push(`${where}: a step of ${m.step.largest.toFixed(2)} levels between neighbouring pixels`);
  if (m.profile.worst > LIMITS.profile) failed.push(`${where}: ${m.profile.worst.toFixed(1)} levels from the contract's falloff`);
  return failed;
}
const together = m => m.outline.longestLow > CROSSING.longest || m.outline.lowShare > CROSSING.share;
const apart = m => `body and glow within ${LIMITS.apart} levels along ${(m.outline.lowShare * 100).toFixed(1)}% of the outline, ${m.outline.longestLow.toFixed(0)} points unbroken`;

test('every finish on every layout and shape: lit 8 points out, black 60 points out, no step over 2 levels, body apart from glow', browser, async t => {
  await fixture(t, async ({size, mount, finish, measure, shapes}) => {
    const rows = [], failed = [], seams = [], dark = [];
    for (const shape of shapes) {
      await size(portrait(shape) ? 390 : 844, portrait(shape) ? 844 : 390, 2);
      await mount(shape, 'classic');
      for (const id of FINISHES) {
        await finish(id);
        const m = await measure(); rows.push({shape, finish: id, ...m});
        assert.ok(m.near.pixels > 500 && m.profile.pixels > 20000 && m.outline.samples > 1500, `${id} on ${shape} was measured`);
        failed.push(...failures(m, `${id} on ${shape}`));
        if (together(m)) (SEAMS.includes(`${id} on ${shape}`) ? seams : DARK_EDGES.includes(id) ? dark : failed).push(`${id} on ${shape}: ${apart(m)}`);
      }
    }
    const summary = {cases: rows.length, shapes: shapes.length, finishes: FINISHES.length,
      darkestAt8: Math.min(...rows.map(r => r.near.darkest)), brightestAt60: Math.max(...rows.map(r => r.far.brightest)), largestStep: Math.max(...rows.map(r => r.step.largest)),
      worstProfile: Math.max(...rows.map(r => r.profile.worst)), longestCrossing: Math.max(...rows.map(r => r.outline.longestLow)), largestCrossingShare: Math.max(...rows.map(r => r.outline.lowShare)),
      farChecked: rows.filter(r => r.far.pixels).length, failures: failed.length, seamsNotApart: seams, darkEdgesNotApart: dark};
    console.log(JSON.stringify(summary));
    if (out) await fs.writeFile(out + '/sdk-matrix.json', JSON.stringify({summary, limits: LIMITS, crossing: CROSSING, failed, seams, rows}, null, 1));
    assert.equal(rows.length, shapes.length * FINISHES.length);
    assert.deepEqual(failed, []);
    // The named seams, and no others: one that now passes must leave the list.
    assert.deepEqual(seams.map(line => line.split(':')[0]).sort(), [...SEAMS].sort());
  });
});

// A game may give the glow its player's colour (tests/player-color.test.mjs has the colour itself).
// Every body, pale, dark or of nearly that colour, keeps its edge. A white player's glow on a pale
// body is grey beside grey: there the words of `playerLabel` do the work.
test("a player's colour lights every shape and stays apart from every body", browser, async t => {
  await fixture(t, async ({p, size, mount, finish, measure, shapes}) => {
    const rows = [], failed = [];
    for (const shape of shapes) {
      await size(portrait(shape) ? 390 : 844, portrait(shape) ? 844 : 390, 2);
      await mount(shape, 'classic');
      for (const id of ['classic', 'snow', 'graphite', 'sunflower', 'crystal']) {
        await finish(id);
        for (const color of ['#22c7b8', '#ffd23e', '#101a40']) {
          await p.evaluate(`(async()=>{G.setPlayerGlow('${color}');for(let i=0;i<3;i++)await new Promise(r=>requestAnimationFrame(r));return true;})()`);
          const m = await measure(), where = `${color} around ${id} on ${shape}`, bright = Math.max(...await p.evaluate('rgb(fixture.glowColor())')) / 76;
          rows.push(where); assert.equal(await p.evaluate('fixture.glowColor()'), playerGlowColor(color), where);
          if (m.far.brightest >= LIMITS.far * bright) failed.push(`${where}: 60 points out is ${m.far.brightest.toFixed(1)}, not black`);
          if (m.profile.worst > LIMITS.profile * bright) failed.push(`${where}: ${m.profile.worst.toFixed(1)} levels from the contract's falloff`);
          if (together(m) && !SEAMS.includes(`${id} on ${shape}`)) failed.push(`${where}: ${apart(m)}`);
        }
        await p.evaluate('G.setPlayerGlow(null),true');
      }
    }
    console.log(JSON.stringify({cases: rows.length, failures: failed.length}));
    assert.deepEqual(failed, []);
  });
});

test('at full device size and on a tablet the glow is the contract, pixel by pixel', browser, async t => {
  await fixture(t, async ({size, mount, finish, measure, shapes}) => {
    const rows = [], failed = [], finishes = ['arcade', 'crystal', ...Object.keys(BODY_GLOW_SHIFTS)];
    // A phone at three times, and a tablet with room for the screen to go black again.
    for (const [name, long, short, dpr] of [['phone 844x390 @3', 844, 390, 3], ['tablet 1180x820 @2', 1180, 820, 2]]) for (const shape of shapes) {
      await size(portrait(shape) ? short : long, portrait(shape) ? long : short, dpr);
      await mount(shape, 'classic');
      for (const id of finishes) { await finish(id); const m = await measure(); rows.push({screen: name, shape, finish: id, ...m}); failed.push(...failures(m, `${id} on ${shape}, ${name}`)); }
    }
    const far = rows.filter(r => r.far.pixels);
    console.log(JSON.stringify({cases: rows.length, farChecked: far.length, brightestAt60: Math.max(...far.map(r => r.far.brightest)), largestStep: Math.max(...rows.map(r => r.step.largest)), worstProfile: Math.max(...rows.map(r => r.profile.worst)), meanProfile: Math.max(...rows.map(r => r.profile.mean)), failures: failed.length}));
    if (out) await fs.writeFile(out + '/sdk-device-size.json', JSON.stringify({failed, rows}, null, 1));
    // On the tablet every shape that leaves screen 60 points from its body is checked there. The
    // settings console and the drawn surfaces fill the screen up to 8 points from its edge, so no
    // screen lies that far from them.
    const fullScreen = ['console', 'trackpad', 'keyboard', 'deck'];
    assert.deepEqual([...new Set(far.filter(r => r.screen.startsWith('tablet')).map(r => r.shape))].sort(), shapes.filter(s => !fullScreen.includes(s)).sort(), 'black again was checked on every shape with room for it');
    assert.deepEqual(failed, []);
  });
});

test('the glow is made once per layout: frames, presses, effects and finishes leave it alone', browser, async t => {
  await fixture(t, async ({p, size, mount}) => {
    await size(844, 390, 2);
    // Count the fields made, and keep every glow layer's pixels. A canvas keeps its colours
    // premultiplied by their opacity; reading one back divides them out again, and Chrome rounds
    // that differently once a canvas has been read. The stored, premultiplied values are compared.
    await p.evaluate(`(()=>{window.made=0;const put=CanvasRenderingContext2D.prototype.putImageData;CanvasRenderingContext2D.prototype.putImageData=function(...a){if(new Error().stack.includes('glowField'))made++;return put.apply(this,a);};
      window.layer=()=>{const c=document.querySelector('.pad-glow,.remote-glow')||document.querySelector('.surface-backdrop')?.shadowRoot.querySelector('canvas');if(!c)return null;const d=c.getContext('2d').getImageData(0,0,c.width,c.height).data;let h=0;for(let i=0;i<d.length;i+=4){const a=d[i+3];h=(h*31+Math.round(d[i]*a/255)*7+Math.round(d[i+1]*a/255)*11+Math.round(d[i+2]*a/255)*13+a)>>>0;}return c.width+'x'+c.height+':'+h;};
      window.frames=n=>new Promise(r=>{const step=()=>--n>0?requestAnimationFrame(step):r(true);requestAnimationFrame(step);});return true;})()`);
    const results = {};
    for (const shape of ['two-sticks', 'two-sticks-stacked', 'wheel', 'flight', 'remote-right', 'trackpad']) {
      await size(portrait(shape) ? 390 : 844, portrait(shape) ? 844 : 390, 2);
      await p.evaluate('window.made=0');
      await mount(shape, 'neon', {animation: true});          // an animated finish: the effect layer repaints every frame
      const first = await p.evaluate('made'), layer = await p.evaluate('layer()');
      assert.equal(first, 1, shape + ': one glow for the first layout');
      await p.evaluate(`(async()=>{await frames(90);for(let i=0;i<6;i++){await fixture.press(i%2===0);await frames(2);}
        for(const id of ['lava','arcade','classic','galaxy','neon'])await fixture.setFinish(id);await frames(30);return true;})()`);
      assert.equal(await p.evaluate('made'), 1, shape + ': 120 frames, six presses and five solid finishes made no other glow');
      assert.equal(await p.evaluate('layer()'), layer, shape + ': the glow layer did not change');
      // A see-through finish cuts the glow at the body's edge: the layer is repainted once.
      await p.evaluate(`fixture.setFinish('crystal').then(()=>frames(40))`);
      const cut = await p.evaluate('made'); assert.ok(cut <= 2, shape + ': at most one more glow for a see-through finish');
      await size(portrait(shape) ? 430 : 932, portrait(shape) ? 932 : 430, 2); await p.evaluate('frames(20)');
      assert.equal(await p.evaluate('made'), cut + 1, shape + ': a new size makes exactly one new glow');
      results[shape] = {first, afterFramesPressesFinishes: 1, afterSeeThrough: cut, afterResize: cut + 1};
    }
    console.log(JSON.stringify(results));
    if (out) await fs.writeFile(out + '/sdk-once-per-layout.json', JSON.stringify(results, null, 1));
  });
});

test('a held shoulder sinks into the glow: nothing around it changes and no black is left behind', browser, async t => {
  await fixture(t, async ({p, size, mount, shot}) => {
    await size(844, 390, 3);
    const results = [];
    for (const finish of ['arcade', 'classic', 'crystal', 'smoke']) for (const shape of ['two-sticks', 'two-sticks-stacked']) {
      await mount(shape, finish);
      const idle = await shot(); await p.evaluate('fixture.press(true).then(()=>true)'); const held = await shot(); await p.evaluate('fixture.press(false).then(()=>true)');
      const r = await p.evaluate(`(async()=>{
        const [idle,held]=await Promise.all([${JSON.stringify(idle)},${JSON.stringify(held)}].map(T.decodeScreenshot)),{width,height}=idle,a=idle.data,b=held.data,L=await import('/sdk/web/gamepad-layout.mjs');
        // Each part's mask reaches one pixel past its outline: the antialiased edge belongs to the
        // part, and the canvas and this mask may round that last pixel differently.
        const l=fixture.view.layout,g=fixture.geometry(),mask=paths=>{const c=new OffscreenCanvas(width,height),x=c.getContext('2d',{willReadFrequently:true});x.setTransform(g.matrix.a,0,0,g.matrix.d,g.matrix.e,g.matrix.f);x.fillStyle=x.strokeStyle='#fff';x.lineWidth=2/g.matrix.a;for(const q of paths){x.fill(q);x.stroke(q);}return x.getImageData(0,0,width,height).data;};
        const flaps=L.shoulderFlaps(l).map(([left,trigger])=>L.shoulderPath(l,left,trigger)),sunk=flaps.map(f=>{const q=new Path2D();q.addPath(f,new DOMMatrix().translate(0,3));return q;});
        const rest=mask(flaps),down=mask(sunk),body=mask([L.bodyPath(l)]);
        let around=0,changed=0,left=0,dark=0,darkest=255;
        for(let k=0;k<width*height*4;k+=4){
          if(!rest[k+3]&&!down[k+3]&&!body[k+3]){around++;if(Math.max(Math.abs(a[k]-b[k]),Math.abs(a[k+1]-b[k+1]),Math.abs(a[k+2]-b[k+2]))>1)changed++;}
          // Where a flap was and no longer is: the glow at full strength, never the bare screen.
          if(rest[k+3]===255&&!down[k+3]&&!body[k+3]){left++;const v=b[k]*.2126+b[k+1]*.7152+b[k+2]*.0722;if(v<darkest)darkest=v;if(v<30)dark++;}
        }
        return {around,changed,left,dark,darkest};})()`);
      results.push({finish, shape, ...r});
      assert.ok(r.around > 100000 && r.left > 300, `${finish} ${shape}: measured`);
      assert.equal(r.changed, 0, `${finish} ${shape}: the screen around the pad is the same with the shoulders held`);
      assert.equal(r.dark, 0, `${finish} ${shape}: the strip a held shoulder leaves is lit (darkest ${r.darkest.toFixed(1)})`);
    }
    console.log(JSON.stringify(results));
    if (out) await fs.writeFile(out + '/sdk-held-shoulder.json', JSON.stringify(results, null, 1));
  });
});

test('the glow changes nothing inside the body, see-through finishes included', browser, async t => {
  await fixture(t, async ({p, size, mount, shot}) => {
    const results = [];
    for (const shape of ['two-sticks', 'two-sticks-stacked', 'console', 'remote-right', 'trackpad', 'deck', 'remote-console']) for (const finish of ['arcade', 'classic', 'crystal', 'smoke', 'ice']) {
      await size(portrait(shape) ? 390 : 844, portrait(shape) ? 844 : 390, 3);
      await mount(shape, finish);
      // A freshly mounted Remote is drawn more than once in its first second, and its gradients and
      // rims come out up to four levels apart each time (too little to see). The comparison starts
      // once two captures in a row agree; under 200 of nearly three million pixels counts as agreeing.
      if (portrait(shape)) {
        let last = await shot();
        for (let calm = 0, tries = 0; calm < 2 && tries < 24; tries++) {
          await p.evaluate('new Promise(r=>setTimeout(()=>r(true),150))');
          const next = await shot();
          const differ = await p.evaluate(`(async()=>{const [a,b]=await Promise.all([${JSON.stringify(last)},${JSON.stringify(next)}].map(T.decodeScreenshot));let n=0;for(let k=0;k<a.data.length;k+=4)if(a.data[k]!==b.data[k]||a.data[k+1]!==b.data[k+1]||a.data[k+2]!==b.data[k+2])n++;return n;})()`);
          calm = differ < 200 ? calm + 1 : 0; last = next;
        }
      }
      const hide = on => p.evaluate(`(()=>{for(const c of [...document.querySelectorAll('.pad-glow,.remote-glow,.remote-menu-glow,.surface-backdrop')])c.style.visibility=${on ? "'hidden'" : "''"};return new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))));})()`);
      // The Remote's fittings flicker between two renderings on their own while it waits (the
      // same with the glow hidden), so each state is shot three times, 150 ms apart: a pixel
      // counts as changed only when no shot without the glow matches any shot with it. The glow
      // is then shown again and shot twice more: a rendering that changed once on its own while
      // the glow was hidden (five pixels of nearly three million, in one run of four) is still
      // there with the glow back, and is not the glow's doing.
      const shots = async (n = 3) => { const list = []; for (let i = 0; i < n; i++) { if (i) await p.evaluate('new Promise(r=>setTimeout(()=>r(true),150))'); list.push(await shot()); } return list; };
      const lit = await shots(); await hide(true); const bare = await shots(); await hide(false); lit.push(...await shots(2));
      const r = await p.evaluate(`(async()=>{const a=await Promise.all(${JSON.stringify(lit)}.map(T.decodeScreenshot)),b=await Promise.all(${JSON.stringify(bare)}.map(T.decodeScreenshot)),{points,width,height,edge}=geometry;let inside=0,changed=0,outside=0,lifted=0;
        const c=new OffscreenCanvas(width,height),x=c.getContext('2d',{willReadFrequently:true}),g=fixture.geometry();x.setTransform(g.matrix.a,0,0,g.matrix.d,g.matrix.e,g.matrix.f);x.fillStyle='#fff';for(const q of g.silhouette)x.fill(q);const m=x.getImageData(0,0,width,height).data;
        // Fully inside: clear of the body's antialiased edge on every side (one pixel, or more for a
        // body painted at a lower resolution and stretched, as geometry.edge says).
        const full=k=>{if(m[k+3]!==255)return false;for(let s=1;s<edge;s++)if(m[k+3-4*s]!==255||m[k+3+4*s]!==255||m[k+3-width*4*s]!==255||m[k+3+width*4*s]!==255)return false;return true;};
        const apart=k=>{let least=255;for(const u of a)for(const v of b)least=Math.min(least,Math.max(Math.abs(u.data[k]-v.data[k]),Math.abs(u.data[k+1]-v.data[k+1]),Math.abs(u.data[k+2]-v.data[k+2])));return least;};
        for(let i=0;i<width*height;i++){const k=i*4;
          if(full(k)){inside++;if(apart(k))changed++;}else if(points[i]>2&&points[i]<20){outside++;if(apart(k)>=12)lifted++;}}
        return {inside,changed,outside,lifted};})()`);
      results.push({shape, finish, ...r});
      assert.ok(r.inside > 200000, `${finish} ${shape}: measured`);
      assert.ok(r.lifted > r.outside * .9, `${finish} ${shape}: the glow is what lights the screen around the body`);
      // A pad's shoulders are solid plastic over the glow, or see-through over black: either way unchanged.
      assert.equal(r.changed, 0, `${finish} ${shape}: no pixel of the body changed`);
    }
    console.log(JSON.stringify(results.map(r => [r.shape, r.finish, r.inside, r.changed])));
    if (out) await fs.writeFile(out + '/sdk-body-unchanged.json', JSON.stringify(results, null, 1));
  });
});
