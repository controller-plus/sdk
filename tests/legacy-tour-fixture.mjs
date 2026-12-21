// Scripted, seeded playthroughs of the seven older party games (Bumper Circuit, Sky Slalom,
// Orbit Crew, Midnight Table, Ink Heist, Signal Vault, Rally Court), drawn through the shared
// host scene (scene.mjs) exactly as a TV page draws them. The same input script always gives
// the same game: the browser test checks rendered moments, and the captures are its evidence.
import http from 'node:http';
import {serveControllerAssets} from '../adapters/node-host.mjs';
import {GAMES} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {racerTrack} from '../examples/games/render.mjs';

const page = `<!doctype html><meta charset="utf-8"><title>Party tour</title>
<style>html,body{margin:0;overflow:hidden;background:#000}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>
<script type="module">
const {createScene}=await import('/sdk/examples/games/scene.mjs');
await Promise.all(['/sdk/examples/games/slalom-scene.mjs','/sdk/examples/games/tennis-scene.mjs'].map(u=>import(u)));
const canvas=document.querySelector('canvas');canvas.width=innerWidth;canvas.height=innerHeight;
const scene=createScene(canvas,{audio:false,maxDpr:1});scene.start();
const ctx=canvas.getContext('2d'),fill=ctx.fillText.bind(ctx);let labels=[];
// Every drawn word with its place on the 1280 x 720 screen and its font.
ctx.fillText=(v,x,y,...a)=>{const m=ctx.getTransform(),k=1280/canvas.width;labels.push({text:String(v),x:(m.a*x+m.c*y+m.e)*k,y:(m.b*x+m.d*y+m.f)*k,font:ctx.font,alpha:ctx.globalAlpha});return fill(v,x,y,...a);};
const frame=()=>new Promise(r=>requestAnimationFrame(()=>r()));
window.tour={async push(list,paced=list.length){list.forEach((s,i)=>{if(i<list.length-paced)scene.push(s);});for(const s of paced?list.slice(-paced):[]){scene.push(s);await new Promise(r=>setTimeout(r,50));}},
 async settle(n=12){for(let i=0;i<n;i++)await frame();labels=[];await frame();return labels;},
 pixels(test){const d=ctx.getImageData(0,0,canvas.width,canvas.height).data;let n=0;for(let i=0;i<d.length;i+=4)if(test(d[i],d[i+1],d[i+2]))n++;return n;}};
</script>`;

export function players(id, count = 1) {
  const humans = ['Ada', 'Bo', 'Cy', 'Dee'].slice(0, count).map((name, i) => ({id: 'h' + (i + 1), name}));
  // Mirrors /play: racing and battle games fill the grid with CPU seats; the party games and
  // Rally Court bring their own.
  const cpu = {'bumper-circuit': 3, 'sky-slalom': 2, 'orbit-crew': 1}[id] || 0;
  return [...humans, ...Array.from({length: cpu}, (_, i) => ({id: 'cpu' + (i + 1), name: ['Vex', 'Juno', 'Rook'][i], bot: true}))];
}

export const pad = (o = {}) => {
  const input = NEUTRAL();
  if (o.x !== undefined) input.axes[0] = o.x;
  if (o.y !== undefined) input.axes[1] = o.y;
  if (o.rx !== undefined) input.axes[2] = o.rx;
  if (o.ry !== undefined) input.axes[3] = o.ry;
  for (const b of o.press || []) input.buttons[b] = 1;
  if (o.gas !== undefined) input.buttons[7] = o.gas;
  return input;
};

/** One seeded game run by a script: run(seconds, inputFn) steps at 60 Hz and records 20 Hz
 *  snapshots, so the scene gets the stream it gets from a real host. */
export function playthrough(id, {seed = 17, humans = 1, options = {}} = {}) {
  const mod = GAMES[id], seats = players(id, humans), state = mod.create(seats, seed, options);
  let tick = 0;
  const stream = [];
  return {
    mod, state, seats,
    get public() {return state.public;},
    run(seconds, input = () => ({})) {
      for (let n = Math.round(seconds * 60); n > 0; n--, tick++) {
        const inputs = {};
        for (const s of seats) if (!s.bot) inputs[s.id] = pad(input(state.public, s.id, tick) || {});
        mod.step(state, inputs, 1 / 60);
        if (tick % 3 === 0) stream.push(JSON.parse(JSON.stringify(state.public)));
      }
      return state.public;
    },
    until(test, input, limit = 240) {for (let t = 0; t < limit && !test(state.public); t += 1 / 20) this.run(1 / 20, input); return state.public;},
    event(playerId, name, payload = {}) {const ok = mod.event(state, playerId, name, payload); stream.push(JSON.parse(JSON.stringify(state.public))); return ok;},
    view(playerId, options) {return mod.view(state, playerId, options);},
    /** Every snapshot since the last call: the scene sees an unbroken stream, as on a TV. */
    take() {return stream.splice(0);},
  };
}

export async function tourServer() {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, {'Content-Type': 'text/html'}).end(page);
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  let port = 49170;
  for (; port < 49180; port++) {
    try {await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', () => {server.off('error', reject); resolve();});}); break;}
    catch (error) {if (error.code !== 'EADDRINUSE') throw error;}
  }
  return {origin: `http://127.0.0.1:${port}`, close: () => new Promise(r => {server.closeAllConnections(); server.close(r);})};
}

/** Pushes every snapshot since the last call into the page's scene (the last three seconds in
 *  real time) and returns the labels of one drawn frame: {text, x, y, font, alpha}. */
export async function show(tv, run, paced = 60) {
  const list = run.take();
  for (let i = 0; i < list.length - paced; i += 150) await tv.evaluate(`tour.push(${JSON.stringify(list.slice(i, Math.min(i + 150, list.length - paced)))},0)`);
  await tv.evaluate(`tour.push(${JSON.stringify(list.slice(-paced))})`);
  return tv.evaluate('tour.settle()');
}

// Scripted human players. Each reads only what that player can see (the shared screen's public
// state and their own phone view) and answers with pad input or phone events.
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp1 = v => Math.max(-1, Math.min(1, v));

/** Bumper Circuit: follows the centre line a little ahead, lifts in tight bends, boosts on straights.
 *  `grip` sets how fast it dares take a bend: lower is more careful. */
export function racerDriver(T, grip = 700) {
  return (s, id) => {
    const c = s.cars.find(c => c.id === id); if (!c || s.phase !== 'play') return {gas: s.phase === 'countdown' && s.countdown < .4 ? 1 : 0};
    const k = c.s | 0, ahead = (k + 14 + Math.round(c.speed * .05)) % T.n;
    const err = wrap(Math.atan2(T.y[ahead] - c.y, T.x[ahead] - c.x) - c.angle);
    let bend = 0; for (let i = 4; i < 60; i += 4) bend = Math.max(bend, Math.abs(T.curve[(k + i) % T.n]));
    return {x: clamp1(err * 2.2), gas: c.speed < Math.sqrt(grip / Math.max(bend, 1e-4)) ? 1 : 0, press: c.charge > .5 && bend < .002 ? [0] : []};
  };
}

/** Sky Slalom: flies at the next ring's centre at cruise throttle and fires at drones ahead. */
export function slalomPilot(s, id) {
  const p = s.pilots.find(p => p.id === id), gate = s.gates[Math.min(p?.next ?? 0, s.gates.length - 1)];
  if (!p || !gate) return {};
  const err = wrap(Math.atan2(gate.x - p.x, gate.z - p.z) - p.yaw), flat = Math.hypot(gate.x - p.x, gate.z - p.z);
  const pitch = Math.atan2(gate.y - p.y, Math.max(30, flat));
  const drone = s.drones.some(d => d.alive && Math.hypot(d.x - p.x, d.z - p.z) < 220 && Math.abs(wrap(Math.atan2(d.x - p.x, d.z - p.z) - p.yaw)) < .12 && Math.abs(d.y - p.y) < 20);
  return {x: clamp1(err * 2.4), y: clamp1(pitch / .74 * 1.3), gas: .8, press: drone ? [0] : []};
}

/** Orbit Crew: stays between the reactor and the nearest threat and shoots it (twin stick). */
export function orbitGunner(s, id) {
  const p = s.ships.find(p => p.id === id); if (!p) return {};
  let best = null, bd = Infinity;
  for (const e of s.enemies) {const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) {bd = d; best = e;}}
  if (!best) return {x: (s.core.x - p.x) / 300, y: (s.core.y - p.y) / 300};
  const gx = (s.core.x * .55 + best.x * .45) - p.x, gy = (s.core.y * .55 + best.y * .45) - p.y, a = Math.atan2(best.y - p.y, best.x - p.x);
  return {x: clamp1(gx / 120), y: clamp1(gy / 120), rx: Math.cos(a), ry: Math.sin(a), press: [7]};
}

/** Rally Court on a gamepad: A just as the ball reaches your player, A again to serve. */
export function rallyHitter(s, id) {
  if (s.phase !== 'play') return {};
  if (s.rallyPhase === 'serve' && s.server === id) return {press: s.serveAge > .8 && s.serveAge < .9 ? [0] : []};
  const m = s.meet;
  return {press: m && m.playerId === id && Math.abs(m.at - s.time) < .04 ? [0] : []};
}

/** Midnight Table: points at a different guest each day and watches someone each night. */
function midnightGuest(r, id) {
  const s = r.public;
  if (!s.alive.includes(id)) return;
  const others = s.alive.filter(x => x !== id);
  if (s.phase === 'day' && !s.points[id]) r.event(id, 'accuse', {target: others[s.round % others.length]});
  if (s.phase === 'night') r.event(id, 'choose', {target: others.find(x => x !== s.points?.[id]) || others[0]});
}

/** Signal Vault solo: reads the symbols on the TV (right to left on a reversed lock, from memory
 *  on a flashing one), looks up each number on the phone's own screen and types the code. */
function vaultCracker(r, id) {
  let seen = null;
  const watch = s => {if (s.signal?.glyphs) seen = s.signal.glyphs; return {};};
  const type = (wrongFrom = 4) => {
    const lcd = JSON.stringify(r.view(id, {mode: 'surface'})).match(/"text":"([A-Z]+ \d(?: {2}[A-Z]+ \d)*)"/);
    const number = Object.fromEntries(lcd[1].split(/\s{2}/).map(x => x.split(' ')).map(([glyph, digit]) => [glyph, +digit]));
    const order = r.public.twist === 'reverse' ? [...seen].reverse() : seen;
    order.forEach((glyph, i) => r.event(id, 'dial', {lock: r.public.locks, index: i, value: i >= wrongFrom ? (number[glyph] + 1) % 10 : number[glyph]}));
    r.event(id, 'submit', {lock: r.public.locks});
  };
  const read = () => {seen = null; r.until(s => {watch(s); return !!seen;}, watch, 20);};
  return {watch, type, read};
}

/** The scripted tours: each names its moments; shot(run, name) draws and records one. */
export const TOURS = {
  async 'bumper-circuit'(shot) {
    // A careful driver who slows early for every bend: on the funfair circuit the CPU drivers
    // all beat it, so the result screen shows a person off the podium.
    const r = playthrough('bumper-circuit'), T = racerTrack({points: r.public.track.points, half: r.public.track.half}), drive = racerDriver(T, 280);
    r.run(1.6, drive); await shot(r, 'countdown');
    r.run(6, drive); await shot(r, 'first-bend');
    r.until(s => s.cars.find(c => c.id === 'h1').lap >= 2, drive); r.run(3, drive); await shot(r, 'final-lap');
    r.until(s => s.phase === 'end', drive); r.run(1.5, drive); await shot(r, 'result');
  },
  async 'sky-slalom'(shot) {
    const r = playthrough('sky-slalom');
    r.run(1.5, slalomPilot); await shot(r, 'countdown');
    r.run(6, slalomPilot); await shot(r, 'rings');
    r.until(s => s.pilots[0].popped >= 2, slalomPilot); await shot(r, 'drone');
    r.until(s => s.phase === 'end', slalomPilot); r.run(1.5, slalomPilot); await shot(r, 'result');
  },
  async 'orbit-crew'(shot) {
    const r = playthrough('orbit-crew');
    r.run(1.5, orbitGunner); await shot(r, 'countdown');
    r.run(10, orbitGunner); await shot(r, 'wave1');
    r.until(s => s.wave >= 3, orbitGunner); r.run(6, orbitGunner); await shot(r, 'mothership');
    r.until(s => s.phase === 'end', orbitGunner); r.run(1.5, orbitGunner); await shot(r, 'result');
  },
  async 'rally-court'(shot) {
    const r = playthrough('rally-court');
    r.run(2.5, rallyHitter); await shot(r, 'serve');
    r.until(s => s.rally >= 3, rallyHitter); await shot(r, 'rally');
    r.until(s => s.rallyPhase === 'point', rallyHitter); r.run(.4, rallyHitter); await shot(r, 'point');
    r.until(s => s.phase === 'end', rallyHitter, 400); r.run(1.5, rallyHitter); await shot(r, 'result');
  },
  async 'midnight-table'(shot) {
    const r = playthrough('midnight-table', {seed: 4}), act = () => midnightGuest(r, 'h1');
    r.run(4); act(); r.run(4); await shot(r, 'day');
    r.until(s => s.phase === 'verdict'); r.run(1.6); await shot(r, 'verdict');
    r.until(s => s.phase === 'night'); r.run(1); act(); r.run(2); await shot(r, 'night');
    r.until(s => s.phase === 'dawn'); r.run(1.5); await shot(r, 'dawn');
    for (let i = 0; i < 60 && r.public.phase !== 'end'; i++) {act(); r.run(3);}
    r.run(3); await shot(r, 'result');
  },
  async 'ink-heist'(shot) {
    const r = playthrough('ink-heist'), id = 'h1';
    r.run(8); await shot(r, 'inky-draws');
    // The script types the word a player would read in Inky's drawing.
    r.run(8); r.event(id, 'guess', {text: r.state.secret.prompt}); r.run(1); await shot(r, 'guessed');
    r.until(s => s.phase === 'pick' && s.artist === id); r.run(1); r.event(id, 'pick', {index: 0}); r.run(1);
    const ring = Array.from({length: 20}, (_, a) => [.5 + .3 * Math.cos(a / 19 * 6.283), .5 + .35 * Math.sin(a / 19 * 6.283)]);
    r.event(id, 'stroke', {points: ring, width: 8, stroke: 1}); r.event(id, 'stroke', {points: [[.3, .8], [.7, .2]], width: 8, stroke: 2});
    r.run(6); await shot(r, 'you-draw');
    r.until(s => s.phase === 'end', () => ({}), 600); r.run(2); await shot(r, 'result');
  },
  async 'signal-vault'(shot) {
    const r = playthrough('signal-vault'), id = 'h1', crack = vaultCracker(r, id);
    crack.read(); r.run(3, crack.watch); await shot(r, 'read');
    crack.type(2); r.run(1.2, crack.watch); await shot(r, 'wrong');
    crack.type(); r.run(.8, crack.watch); await shot(r, 'sync');
    for (let lock = 1; lock < 3 && r.public.phase !== 'end'; lock++) {
      r.until(s => s.phase !== 'sync', () => ({press: [0]}), 20);
      crack.read(); if (lock === 1) {r.run(.5, crack.watch); await shot(r, 'reversed');}
      crack.type();
    }
    r.run(2.5, crack.watch); await shot(r, 'result');
  },
  async 'signal-vault-alarm'(shot) {
    const r = playthrough('signal-vault');
    for (let i = 0; i < 5; i++) {r.run(.6); r.event('h1', 'dial', {lock: 0, index: 0, value: (r.state.secret.answer[0] + 1) % 10}); r.event('h1', 'submit', {lock: 0});}
    r.run(2.5); await shot(r, 'result');
  },
};
