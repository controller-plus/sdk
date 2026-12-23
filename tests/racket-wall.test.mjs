import test from 'node:test';
import assert from 'node:assert/strict';
import * as racket from '../examples/games/racket.mjs';
import {restoreGame} from '../examples/games/index.mjs';
import {AIM, ASSIST, COURT, GRAVITY, faceAngles, lift, wallAim, wallShot, wallReturn, targetAt} from '../examples/games/racket-assist.mjs';
import {feedPose, HEAD_HEIGHT, SCENE_SCALE} from '../examples/games/racket-pose.mjs';
import {rotateVector} from '../src/remote.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {aimedPhone, playSeason} from '../testing/racket-season.mjs';

const DEG = Math.PI / 180;
const near = (a, b, tolerance = 1e-8) => assert.ok(Math.abs(a - b) <= tolerance, `${a} != ${b}`);
const at = (p, v, t) => p.map((x, i) => x + v[i] * t - (i === 1 ? GRAVITY * t * t / 2 : 0));
const make = (mode = 'keyboard') => {const g = racket.create([{id:'p'}], 117, {mode}); g.public.machine = false; g.public.nextFeed = 999; return g;};
const step = (g, p = NEUTRAL(), seconds = 1 / 120) => racket.step(g, {p}, seconds);

test('non-fault contact, aim, power and scatter grid clears the net by 0.3 and meets the wall inside its edges', () => {
  for (const x of [-4.4, 0, 4.4]) for (const y of [.12, .6, 1.2, 2.5, 4.8]) for (const z of [-1.6, 3.2, 5.3])
  for (const turn of [-60, -20, 0, 20, 60]) for (const rise of [-48, -24, 0, 32, 58])
  for (const power of [0, .12, .55, 1]) for (const scatter of [[0, 0], [1, 0], [1, .25], [1, .5], [1, .75]]) {
    const p = [x, y, z], aim = wallAim(turn * DEG, rise * DEG, {quality: 0, power, scatter});
    assert.equal(aim.fault, null);
    const shot = wallShot(p, aim, power), net = at(p, shot.velocity, (COURT.net - z) / shot.velocity[2]);
    assert.ok(net[1] >= COURT.netTop + .3 - 1e-8, JSON.stringify({p, aim, power, net}));
    const wall = at(p, shot.velocity, shot.flight);
    near(wall[0], aim.point[0]); near(wall[1], aim.point[1]); near(wall[2], COURT.wall);
    assert.ok(Math.abs(wall[0]) < COURT.wallHalf && wall[1] > 0 && wall[1] < COURT.wallTop);
  }
});

test('wall return grid clears the net and arrives in the air within either hand’s reach', () => {
  for (const hand of ['left', 'right']) for (const side of ['forehand', 'backhand']) {
    const pose = feedPose(side, hand), offset = rotateVector(pose.q, [0, HEAD_HEIGHT, 0]);
    const head = pose.hand.map((n, i) => n + offset[i]);
    for (const x of [-7.1, -3.8, 0, 3.8, 7.1]) for (const y of [.4, 2.1, 3.8])
    for (const dx of [-.45, 0, .45]) for (const dy of [-.27, 0, .27]) for (const pace of [0, .5, 1]) {
      const from = [x, y, COURT.wall], to = [head[0] + dx, Math.max(1.2, Math.min(3.1, head[1] + dy)), ASSIST.plane];
      const v = wallReturn(from, to, pace), flight = (to[2] - from[2]) / v[2];
      const net = at(from, v, (COURT.net - from[2]) / v[2]);
      assert.ok(net[1] >= COURT.netTop + .3, JSON.stringify({from, to, pace, net}));
      at(from, v, flight).forEach((n, i) => near(n, to[i]));
      assert.ok(Math.hypot(...to.map((n, i) => n - head[i])) / SCENE_SCALE < ASSIST.reach);
    }
  }
});

test('power shortens flight without steering; timing tightens scatter and power loosens it', () => {
  for (const turn of [-20, 0, 20]) {
    const slow = wallAim(turn * DEG, 0, {quality: 1, power: .2, scatter:[1, 0]});
    const hard = wallAim(turn * DEG, 0, {quality: 1, power: 1, scatter:[1, 0]});
    near(slow.raw[0], hard.raw[0]); near(slow.point[1], hard.point[1]);
    assert.ok(Math.abs(slow.point[0] - hard.point[0]) <= .3);
    const a = wallShot([0, 2.5, 3.2], slow, .2), b = wallShot([0, 2.5, 3.2], hard, 1);
    assert.ok(b.flight < a.flight);
    const poor = wallAim(turn * DEG, 0, {quality: 0, power: 1, scatter:[1, 0]});
    assert.ok(Math.abs(poor.point[0] - poor.raw[0]) > Math.abs(hard.point[0] - hard.raw[0]));
  }
});

test('face angles use either side of the strings, ten degrees of rest is level, and only angles past AIM fault', () => {
  for (const turn of [-70, -60, -20, 0, 20, 60, 70]) for (const rise of [-70, -48, 0, 58, 70]) {
    const normal = [Math.sin(turn * DEG) * Math.cos(rise * DEG), Math.sin(rise * DEG), -Math.cos(turn * DEG) * Math.cos(rise * DEG)];
    for (const sign of [1, -1]) faceAngles(normal.map(n => n * sign)).forEach((n, i) => near(n, [turn, rise][i] * DEG));
    const expected = Math.abs(turn) > 60 ? 'WIDE' : rise < -48 ? 'NET' : rise > 58 ? 'LONG' : null;
    assert.equal(wallAim(turn * DEG, rise * DEG).fault, expected);
  }
  for (const base of [-35, 0, 35]) for (const delta of [-10, 0, 10]) near(lift((base + delta) * DEG, base * DEG), 0);
  for (const lit of [0, 1, 2]) {
    const turn = ((lit - 1) * 3.8 + 1.1) / 3.8 * AIM.side;
    const dim = wallAim(turn, 0), bright = wallAim(turn, 0, {lit});
    assert.ok(Math.abs(bright.point[0] - COURT.targets[lit][0]) < Math.abs(dim.point[0] - COURT.targets[lit][0]));
  }
});

test('calm aim survives a wild swing direction and a fast backswing past 45 degrees, then expires after 1.5 seconds', () => {
  const g = make('remote');
  step(g, aimedPhone(-20 * DEG), .1); const aim = [...g.public.aimPoint], face = [...g.public.aimFace];
  for (const direction of ['forehand', 'backhand', 'overhead', 'underhand']) {
    racket.event(g, 'p', 'swing', {t: g.public.time * 1000 + 1, dir: direction, speed: 30, power: 1, hand: 'right'});
    step(g, aimedPhone(80 * DEG, .6, [30, -20, 15]), .1);
    assert.deepEqual(g.public.aimFace, face); assert.deepEqual(g.public.aimPoint, aim);
  }
  for (let i = 0; i < 16; i++) step(g, aimedPhone(80 * DEG, .6, [30, -20, 15]), .1);
  assert.deepEqual(g.public.aimFace, [0, g.public.aimBase]);
  const base = g.public.aimBase;
  step(g, aimedPhone(0, 80 * DEG, [10, 0, 0]), .1); near(g.public.aimBase, base);
  for (let i = 0; i < 200; i++) step(g, aimedPhone(0, 80 * DEG), .1);
  assert.ok(g.public.aimBase <= 35 * DEG && g.public.aimBase > 34 * DEG);
});

test('a calm backswing between 45 degrees and the fault limits keeps the last aim', () => {
  const g=make('remote');step(g,aimedPhone(-20*DEG),.1);
  const face=[...g.public.aimFace],point=[...g.public.aimPoint];
  step(g,aimedPhone(50*DEG),.1);
  assert.deepEqual(g.public.aimFace,face);assert.deepEqual(g.public.aimPoint,point);
  step(g,aimedPhone(70*DEG),.1);
  assert.equal(g.public.aimFault,'WIDE','a deliberately held face past the fault limit still faults');
});

test('resting lean is learned only from calm input, including the first sample', () => {
  const g=make('remote');step(g,aimedPhone(0,60*DEG,[10,0,0]),.1);
  assert.equal(g.public.aimBase,null);assert.deepEqual(g.public.aimFace,[0,0]);
  step(g,aimedPhone(0,20*DEG),.1);near(g.public.aimBase,20*DEG);
});

test('all four gesture directions send the same saved aim to the same wall spot', () => {
  const hits=[];
  for(const dir of ['forehand','backhand','overhead','underhand']) {
    const g=make('remote');step(g,aimedPhone(),.1);step(g,aimedPhone(-20*DEG),.1);
    const feed=aimedPhone(-20*DEG);feed.buttons[1]=1;step(g,feed);
    let swung=false;
    for(let i=0;i<300 && !g.public.lastHit;i++) {
      if(!swung && g.public.arrival?.remaining<.1){
        racket.event(g,'p','swing',{t:1000+i,dir,speed:12,power:.6,hand:'right'});swung=true;
      }
      // The whip is tipped far back (a LONG face if it were read) but stays on the ball's side.
      step(g,swung?aimedPhone(-20*DEG,1.1,[20,-15,10]):aimedPhone(-20*DEG),.01);
    }
    assert.ok(g.public.lastHit);assert.equal(g.public.lastHit.fault,null);
    assert.equal(targetAt(...g.public.lastHit.target.slice(0,2)).target,0);
    hits.push(g.public.lastHit.target);
  }
  for(const hit of hits)assert.deepEqual(hit,hits[0]);
});

test('the simulation scores the wall crossing itself, including targets, bullseyes and the moving light', () => {
  for (const [x, y, lit, points, bull] of [[6, 2, 1, 1, false], [-3.8, 2.5, 1, 3, false], [-3.8, 2.1, 1, 6, true], [0, 2.5, 1, 5, false], [0, 2.1, 1, 10, true]]) {
    const g = make(), s = g.public; s.lit = lit;
    // The end of the next physics step is past the wall. The score must use
    // where the ball crossed the wall, not where it would be behind the wall.
    const p = [-4.4, .6, 3.2], shot = wallShot(p, {point:[x, y], fault:null}, 1);
    const start = at(p, shot.velocity, shot.flight - .003);
    s.ball = {x:start[0], y:start[1], z:start[2], vx:shot.velocity[0], vy:shot.velocity[1] - GRAVITY * (shot.flight - .003), vz:shot.velocity[2], phase:'outgoing', age:0};
    step(g);
    near(s.wallHit.x, x); near(s.wallHit.y, y);
    assert.equal(s.wallHit.points, points); assert.equal(s.wallHit.bull, bull);
    assert.equal(s.score, points); assert.equal(s.rally, 1); assert.equal(s.best, 1);
    assert.equal(s.ball.phase, 'incoming'); assert.equal(s.ball.at,s.time); assert.equal(s.feedSide, 'forehand');
    if (s.wallHit.lit) assert.notEqual(s.lit, lit); else assert.equal(s.lit, lit);
    const next = NEUTRAL(); next.buttons[1] = 1; step(g, next);
    assert.equal(s.rally, 0); assert.equal(s.best, 1); assert.equal(s.score, points);
  }
  assert.equal(targetAt(0, 2.1).bull, true); assert.equal(targetAt(0, 2.6).bull, false);
});

test('keys and sticks must swing, arrows reach both side targets, and a held phone blocks', () => {
  for (const mode of ['keyboard', 'gamepad']) {
    const g = make(mode), p = NEUTRAL(); p.buttons[1] = 1; step(g, p);
    for (let i = 0; i < 360 && !g.public.outcome; i++) step(g);
    assert.equal(g.public.hitId, 0); assert.equal(g.public.outcome.kind, 'MISS');
  }
  for (const [button, target] of [[14, 0], [15, 2]]) {
    const g = make(), p = NEUTRAL(); p.buttons[button] = 1; step(g, p);
    assert.equal(g.public.aimTarget, target);
    assert.ok(Math.abs(g.public.aimPoint[0] - COURT.targets[target][0]) < COURT.ring);
  }
  const held = playSeason('held-phone', {seconds:30});
  assert.ok(held.blocks > 8); assert.equal(held.blocks, held.hits); assert.equal(held.faults.MISS, 0);
});

test('up and down arrows produce the lead’s lob and slice without faults', () => {
  for(const [arrow,shot] of [[12,'Lob'],[13,'Slice']]) {
    const g=make(),p=NEUTRAL();p.buttons[arrow]=1;p.buttons[1]=1;step(g,p);p.buttons[1]=0;
    for(let i=0;i<300 && !g.public.lastHit;i++){
      p.buttons[0]=g.public.arrival?.remaining<.1?1:0;step(g,p);
    }
    assert.equal(g.public.lastHit?.shot,shot);assert.equal(g.public.lastHit.fault,null);
  }
});

test('NET, WIDE, LONG and MISS end the rally while keeping score and best', () => {
  for(const kind of ['NET','WIDE','LONG','MISS']) {
    const g=make(),s=g.public;Object.assign(s,{rally:4,best:7,score:31});
    if(kind==='MISS')s.ball={x:0,y:2.5,z:8.99,vx:0,vy:0,vz:20,age:0,phase:'incoming'};
    else {
      const aim=wallAim(kind==='WIDE'?70*DEG:0,kind==='NET'?-60*DEG:kind==='LONG'?70*DEG:0);
      const {velocity:[vx,vy,vz]}=wallShot([0,2.5,3.2],aim,.55);
      s.ball={x:0,y:2.5,z:3.2,vx,vy,vz,age:0,phase:'outgoing'};
    }
    for(let i=0;i<300 && !s.outcome;i++)step(g);
    assert.equal(s.outcome?.kind,kind);assert.equal(s.outcome.rally,4);
    assert.equal(s.rally,0);assert.equal(s.best,7);assert.equal(s.score,31);
  }
});

test('wall-rally aim, score, random light and pending return survive JSON restoration', () => {
  let saved;
  playSeason('keys-lit', {seconds:5, onFrame(g) {if (!saved && g.public.wallHit) saved = JSON.parse(JSON.stringify(g));}});
  const copy = structuredClone(saved), a = restoreGame('racket-demo', saved).state, b = restoreGame('racket-demo', copy).state;
  for (let i = 0; i < 360; i++) {const p = NEUTRAL(); p.buttons[0] = i % 40 === 0 ? 1 : 0; step(a, p); step(b, p);}
  assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)));
});

test('every shot, fault and long rally keeps all LCD lines within twenty characters', () => {
  const g = make();
  for (const shot of ['Block', 'Smash', 'Lob', 'Slice', 'Cross', 'Drive', 'Into the net', 'Wide', 'Long'])
  for (const score of [0, 999, 10000, 1000000]) for (const kind of [null, 'NET', 'WIDE', 'LONG', 'MISS']) {
    Object.assign(g.public, {score, rally:10000, lastHit:{at:0, power:1, shot}, outcome:kind ? {kind, at:0} : null});
    const instruments = racket.view(g, 'p').instruments;
    validateInstruments(instruments);
    for (const line of instruments.lcd) assert.ok(line.length <= 20, JSON.stringify(instruments.lcd));
  }
});
