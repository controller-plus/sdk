import test from 'node:test';
import assert from 'node:assert/strict';
import * as slalom from '../examples/games/flight.mjs';
import {courseOf, roofAt, block, BLOCK} from '../examples/games/slalom-city.mjs';
import {NEUTRAL} from '../src/controls.mjs';

const field = (humans = 1, bots = 2) => [...Array.from({length: humans}, (_, i) => ({id: i ? 'p' + i : 'me', name: ['Me', 'Ada', 'Bo', 'Cy'][i], source: 'phone'})), ...Array.from({length: bots}, (_, i) => ({id: 'cpu' + i, name: ['Nova', 'Jet', 'Comet'][i], bot: true}))];
function random(seed) {let s = seed >>> 0 || 1; return () => {s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296;};}
// A sloppy person: steers at the next ring late and inaccurately, never perfectly on the line.
function sloppy(seed, id = 'me') {
  const r = random(seed); let bias = 0, next = 0;
  return (s, t) => {
    const p = s.pilots.find(p => p.id === id), g = s.gates[p.next], i = NEUTRAL();
    if (!g) return i;
    if (t >= next) {bias = (r() - .5) * .9; next = t + .8 + r();}
    const want = Math.atan2(g.x - p.x, g.z - p.z), err = Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)) + bias;
    i.axes[0] = Math.max(-1, Math.min(1, err * 1.5)); i.axes[1] = Math.max(-1, Math.min(1, (g.y - p.y) / 40)); i.axes[3] = -.6;
    return i;
  };
}
function race(g, controls, seconds = 200) {
  let t = 0;
  for (let n = 0; n < seconds * 60 && g.public.phase !== 'end'; n++) {
    const inputs = Object.fromEntries(Object.entries(controls).map(([id, f]) => [id, f(g.public, t)]));
    slalom.step(g, inputs, 1 / 60); t += 1 / 60;
  }
  return g.public;
}

test('Sky Slalom: a sloppy first race threads most rings and earns a medal; the assist never steers anyone back', () => {
  let passed = 0, medals = 0;
  for (const seed of [1, 4, 9]) {
    const s = race(slalom.create(field(), seed * 31), {me: sloppy(seed)});
    const me = s.pilots[0];
    passed += me.passed;
    if (s.result.scores.find(x => x.id === 'me').medal) medals++;
  }
  assert.ok(passed / 3 >= 18, `${(passed / 3).toFixed(1)} rings a race`);
  assert.ok(medals >= 2, `${medals} medals in 3 races`);
  // A pilot who keeps turning hard away is not pulled back onto the course.
  const away = slalom.create(field(1, 0), 3);
  race(away, {me: () => {const i = NEUTRAL(); i.axes[0] = 1; i.axes[3] = -.5; return i;}}, 40);
  assert.ok(away.public.pilots[0].passed <= 2, `${away.public.pilots[0].passed} rings while circling away`);
});

test('Sky Slalom: the city is solid where it is drawn and climbable away from the course', () => {
  const g = slalom.create(field(1, 0), 7), s = g.public, course = courseOf(s);
  // Low roofs under the course, taller blocks away from it.
  const near = [], far = [];
  for (let i = -40; i <= 40; i++) for (let j = -10; j <= 90; j++) {
    const b = block(course, i, j);
    if (!b) continue;
    const d = Math.min(...s.gates.map(g => Math.hypot(g.x - b.x, g.z - b.z)));
    (d < 60 ? near : d > 600 ? far : []).push(b.h);
  }
  assert.ok(near.length && Math.max(...near) <= 18, `roofs near the rings ${Math.max(...near)}`);
  assert.ok(far.length && Math.max(...far) > 120, 'towers stand far from the course');
  const b = block(course, Math.floor(s.gates[5].x / BLOCK) + 9, Math.floor(s.gates[5].z / BLOCK));
  assert.ok(b && roofAt(course, b.x, b.z) === b.h && roofAt(course, b.x + b.w / 2 + 1, b.z) === 0, 'roof heights match the drawn footprint');
  // Flying straight off the course at low height, in many directions: the plane climbs the
  // skyline and slides past walls it grazes, without a single bump.
  for (const yaw of [1.05, -.9, 2.2, -2.4, .4, 3, -1.6, -1.2, 1.6]) {
    const flight = slalom.create(field(1, 0), 7), fs = flight.public, p = fs.pilots[0];
    fs.phase = 'play'; fs.countdown = 0; Object.assign(p, {yaw, y: 40});
    let bumps = 0;
    for (let n = 0; n < 30 * 60; n++) {
      const before = p.scrape;
      slalom.step(flight, {me: (() => {const i = NEUTRAL(); i.axes[3] = -.7; return i;})()}, 1 / 60);
      if (p.scrape > before + .5) bumps++;
    }
    assert.equal(bumps, 0, `heading ${yaw}`);
    assert.ok(p.y >= roofAt(course, p.x, p.z), 'above the roofs');
  }
});

test('Sky Slalom: CPU pilots finish their run after the last person lands', () => {
  const g = slalom.create(field(1, 2), 21), s = g.public;
  // A strong person: aims just past each gate centre at full speed.
  const good = (st) => {const p = st.pilots[0], gt = st.gates[p.next], i = NEUTRAL(); if (!gt) return i;
    const tx = gt.x + Math.sin(gt.h) * 20, tz = gt.z + Math.cos(gt.h) * 20, err = Math.atan2(Math.sin(Math.atan2(tx - p.x, tz - p.z) - p.yaw), Math.cos(Math.atan2(tx - p.x, tz - p.z) - p.yaw));
    i.axes[0] = Math.max(-1, Math.min(1, err * 2.5)); i.axes[1] = Math.max(-1, Math.min(1, Math.atan2(gt.y - p.y, 60) / .74 * 1.4)); i.axes[3] = -1; return i;};
  race(g, {me: good});
  assert.equal(s.phase, 'end');
  const landed = s.pilots.filter(p => p.finished !== null);
  assert.ok(landed.length >= 2, 'at least one CPU lands after the person');
  assert.ok(s.result.scores.every((row, i, all) => i === 0 || row.time === null || all[i - 1].time === null || row.time >= all[i - 1].time), 'ranked by time');
});

test('Sky Slalom: whoever is behind flies faster; a CPU far ahead of every person eases off', () => {
  const g = slalom.create(field(2, 1), 5), s = g.public, [a, b, cpu] = s.pilots;
  s.phase = 'play'; s.countdown = 0;
  Object.assign(a, {next: 6, x: s.gates[6].x - Math.sin(s.gates[6].h) * 60, z: s.gates[6].z - Math.cos(s.gates[6].h) * 60, y: s.gates[6].y, yaw: s.gates[6].h});
  Object.assign(cpu, {next: 9, x: s.gates[9].x - Math.sin(s.gates[9].h) * 60, z: s.gates[9].z - Math.cos(s.gates[9].h) * 60, y: s.gates[9].y, yaw: s.gates[9].h});
  slalom.step(g, {}, 1 / 60);
  assert.ok(b.catchUp >= .14, `the trailing person gets ${b.catchUp}`);
  assert.equal(a.catchUp > 0, true, 'the leading person, behind the CPU, also gets some');
  assert.ok(cpu.catchUp < 0, 'the CPU far ahead of every person eases off');
});

test('Sky Slalom: keys read as the phone shows them; LCD lines fit; tilt help is plain', () => {
  const g = slalom.create(field(1, 1), 2);
  for (const mode of ['flight', 'gamepad', 'keyboard']) {
    for (const motion of [{tilt: 'off', receiving: false}, {tilt: 'on', receiving: true}, {tilt: 'denied', receiving: false}]) {
      slalom.event(g, 'me', 'motion-state', motion);
      const v = slalom.view(g, 'me', {mode});
      assert.deepEqual(v.faceLabels, {'face.south': 'FIRE', 'face.east': 'BRAKE', 'face.west': 'STEADY', 'face.north': 'BOOST'});
      assert.ok(v.instruments.lcd.every(line => line.length <= 20 && /^[\x20-\x7e]*$/.test(line)), v.instruments.lcd.join('|'));
      assert.match(v.instruments.lcd[0], /^RING 1\/24/);
      if (mode === 'flight' && motion.tilt === 'off') assert.equal(v.instruments.lcd[2], 'READY 3', 'the countdown wins during the countdown');
      assert.doesNotMatch(v.hint, /\bA slows|\bY levels|\bX gives/, 'no letters for worded keys');
    }
  }
  g.public.phase = 'play'; g.public.countdown = 0;
  slalom.event(g, 'me', 'motion-state', {tilt: 'off', receiving: false});
  assert.equal(slalom.view(g, 'me', {mode: 'flight'}).instruments.lcd[2], 'DRAG THE DIAL');
  slalom.event(g, 'me', 'motion-state', {tilt: 'needs-permission', receiving: false});
  assert.equal(slalom.view(g, 'me', {mode: 'flight'}).instruments.lcd[2], 'TAP THE DIAL');
  assert.equal(slalom.event(g, 'cpu0', 'motion-state', {tilt: 'on'}), false, 'CPU pilots take no phone events');
});

test('Sky Slalom: a host that composes the scene\'s frame gets that frame, not a second render', () => {
  const g = slalom.create(field(1, 1), 1), calls = [];
  slalom.render({canvas: {}}, g.public, {time: 0, fx: {draw: (layer, ctx) => calls.push([layer, !!ctx])}});
  assert.deepEqual(calls, [['top', true]]);
});
