import test from 'node:test';
import assert from 'node:assert/strict';
import * as racket from '../examples/games/racket.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {multiplyQuaternion, rotateVector, RemoteMotion} from '../src/remote.mjs';
import {feedPose, HEAD_HEIGHT} from '../examples/games/racket-pose.mjs';

const player = {id: 'p', name: 'Player'};
const rx = a => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)];
const rz = a => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
const upright = rx(Math.PI / 2);
const input = (orientation, axes = [0, 0, 0, 0], gyro = [0, 0, 0]) => ({...NEUTRAL(), axes, motion: {orientation, gyro, accel: [0, 0, 0]}});
const near = (actual, expected, why) => actual.forEach((n, i) => assert.ok(Math.abs(n - expected[i]) < 1e-8, `${why}: ${actual} vs ${expected}`));
const tick = (g, p) => racket.step(g, {p}, 1 / 60);

test('handle grip: canonical device poses keep the head on +Y and strings normal on +Z', () => {
  const root = Math.sqrt(.5), half = Math.PI / 6;
  const poses = [
    ['upright', upright, [0, 1, 0], [0, 0, 1]],
    ['tilted left', multiplyQuaternion(upright, rz(half)), [-.5, Math.cos(half), 0], [0, 0, 1]],
    ['tilted right', multiplyQuaternion(upright, rz(-half)), [.5, Math.cos(half), 0], [0, 0, 1]],
    ['face up', [0, 0, 0, 1], [0, 0, -1], [0, 1, 0]],
    ['top pointing at TV, edge on', [0, root, 0, root], [0, 0, -1], [1, 0, 0]],
    ['turned 90 degrees', multiplyQuaternion(rz(Math.PI / 2), upright), [0, 1, 0], [1, 0, 0]],
  ];
  for (const [name, q, head, face] of poses) {
    const g = racket.create([player], 1);
    tick(g, input(q));
    near(rotateVector(g.public.orientation, [0, 1, 0]), head, `${name}: head`);
    near(rotateVector(g.public.orientation, [0, 0, 1]), face, `${name}: strings`);
  }
});

test('live angles describe handle lean, tilt toward the TV and unsigned string face without Euler flips', () => {
  const ry=a=>[0,Math.sin(a/2),0,Math.cos(a/2)],deg=Math.PI/180;
  const cases=[['upright',[0,0,0,1],[0,0,0]],['left 29',rz(29*deg),[29,0,0]],['right',rz(-29*deg),[-29,0,0]],
    ['toward TV',rx(-25*deg),[0,25,25]],['away from TV',rx(25*deg),[0,-25,25]],
    ['forehand',feedPose('forehand').q,[-.35/deg,0,0]],['backhand',feedPose('backhand').q,[.5/deg,0,180]],
    ['face 90',ry(Math.PI/2),[0,0,90]]];
  for(const [name,q,expected] of cases) {
    const g=racket.create([player],1);tick(g,input(multiplyQuaternion(upright,q)));
    near(g.public.angles,expected,name);
  }
  let previous=null;
  for(let turn=150;turn<=210;turn++) {
    const g=racket.create([player],1);tick(g,input(multiplyQuaternion(upright,multiplyQuaternion(rz(29*deg),ry(turn*deg)))));
    assert.ok(Math.abs(g.public.angles[0]-29)<1e-8);assert.ok(Math.abs(g.public.angles[1])<1e-8);
    if(previous)assert.ok(g.public.angles.every((v,i)=>Math.abs(v-previous[i])<1.01));
    previous=g.public.angles;
  }
});

test('live motion ignores pointer and stick offsets; CENTER keeps tilt and twist', () => {
  const g = racket.create([player], 2), q = multiplyQuaternion(upright, rz(.4));
  tick(g, input(q, [.8, -.6, .9, -.8]));
  assert.deepEqual(g.public.aim, [0, 0]);
  const pose = [...g.public.orientation], head = racket.racketPosition(g.public);
  racket.event(g, 'p', 'remote-center', {t: 10});
  near(g.public.orientation, pose, 'CENTER preserves gravity');
  tick(g, input(q, [-1, 1, -1, 1]));
  assert.deepEqual(racket.racketPosition(g.public), head);
  assert.equal(Object.hasOwn(g.secret, 'anchor'), false, 'there is no game calibration anchor');
});

test('named feeds reach repeatable forehand/backhand zones rather than following the last pose', () => {
  for (const side of ['forehand', 'backhand']) {
    const g = racket.create([player], 3), ready=feedPose(side),p = input(upright);
    g.public.nextSide=side;
    p.buttons[1] = 1; tick(g, p); p.buttons[1] = 0;
    const offset=rotateVector(ready.q,[0,HEAD_HEIGHT,0]),head={x:ready.hand[0]+offset[0],y:ready.hand[1]+offset[1],z:ready.hand[2]+offset[2]};
    const b = g.public.ball, flight = (head.z - b.z) / b.vz;
    assert.ok(Math.abs(b.x + b.vx * flight - head.x) < .2, 'ball is fed to the head');
    assert.ok(Math.abs(b.y + b.vy * flight - 2.75 * flight ** 2 - head.y) < .01, 'ball reaches string height');
    assert.equal(g.public.feedSide,side);assert.ok(racket.view(g,'p').instruments.lcd.includes(side.toUpperCase()));
  }
});

test('Remote swing detector recognises forehand and backhand with the upright handle grip', () => {
  for (const [speed, dir] of [[8, 'forehand'], [-8, 'backhand']]) {
    const sensor = new RemoteMotion(), events = [];
    for (const [t, rate] of [[0, 0], [100, 0], [320, 0], [340, speed], [360, speed], [380, speed], [400, 0], [420, 0], [440, 0]]) {
      const q = multiplyQuaternion(upright, rz(rate ? (t - 340) / 1000 * rate : 0));
      const sample = sensor.sample({t, orientation: q, gyro: [0, 0, rate], accel: [0, 0, 0]});
      events.push(...sample.events);
    }
    assert.equal(events.length, 1); assert.equal(events[0].event, 'swing'); assert.equal(events[0].payload.dir, dir);
    const g = racket.create([player], 4); tick(g, input(upright));
    assert.equal(racket.event(g, 'p', events[0].event, events[0].payload), true);
    assert.equal(g.public.lastSwing.dir, dir);
  }
});

test('first phone readout and TV instructions explain the handle grip and CENTER', () => {
  const g = racket.create([player], 5), v = racket.view(g, 'p');
  assert.match(v.instruments.lcd.join(' '), /STEP 1 OF 2 TAP MOTION THEN THE BALLS START/);
  assert.equal(v.centre, undefined, 'nobody is asked to face the TV before motion is on');
  // Motion on, but no reading yet: tapping MOTION again would turn it off.
  racket.event(g, 'p', 'motion-state', {tilt: 'on', receiving: false}); tick(g, NEUTRAL());
  assert.match(racket.view(g, 'p').instruments.lcd.join(' '), /STEP 1 OF 2 MOVE YOUR PHONE/);
  racket.event(g, 'p', 'motion-state', {tilt: 'off', receiving: false});
  // Motion on but not yet straight: one instruction, the phone's own words, and progress.
  tick(g, input(multiplyQuaternion(upright, rz(.6))));
  assert.match(racket.view(g, 'p').instruments.lcd.join(' '), /STEP 2 OF 2 HOLD THE RACKET STRAIGHT \d+%/);
  assert.equal(racket.view(g, 'p').centre.prompt, 'Top up, screen to you. Face the TV.');
  // Straight: a countdown to a slow first ball, never an instant one.
  tick(g, input(upright));
  assert.equal(g.public.ready, true); assert.equal(g.public.ball, null);
  assert.deepEqual(racket.view(g, 'p').instruments.lcd, ['BALL COMING', 'FOREHAND SIDE', 'A SLOW ONE FIRST']);
  assert.ok(v.hint.startsWith("Hold your phone like the racket's handle: top up, screen facing you. Face the TV and tap CENTER."));
  assert.ok(racket.definition.instructions.remote.startsWith("Hold your phone like the racket's handle:"));
  assert.ok(v.instruments.lcd.every(line => line.length <= 20));
});
