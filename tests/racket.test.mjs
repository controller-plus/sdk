import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import * as racket from '../examples/games/racket.mjs';
import {GAME_LIST, createGame, restoreGame} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {browserOrientation} from '../src/remote.mjs';
import {sceneOrientation} from '../examples/games/racket-pose.mjs';
import {validateInstruments, validateRemoteView} from '../src/protocol.mjs';

const player = {id: 'p', name: 'Player'};
const pad = (buttons = [], axes = [0, 0, 0, 0], angles) => {
  const p = NEUTRAL(); p.axes = axes; for (const i of buttons) p.buttons[i] = 1;
  if (angles) p.motion = {orientation: browserOrientation(angles), gyro: [0, 0, 0], accel: [0, 0, 0]};
  return p;
};
const run = (g, seconds, input = NEUTRAL()) => {for (let left = seconds; left > 1e-9; left -= 1/60) racket.step(g, {p: input}, Math.min(left, 1/60));};
test('Racket Demo starts first, solo, with no countdown, score target or time limit', () => {
  assert.equal(GAME_LIST[0].id, 'racket-demo');
  const {module, state} = createGame('racket-demo', [player], 1);
  assert.equal(module, racket); assert.equal(state.public.phase, 'play');
  assert.deepEqual(racket.definition.modes, ['remote', 'gamepad']);
  assert.throws(() => racket.create([], 1)); assert.throws(() => racket.create([player, player], 1));
  run(state, 200); assert.equal(state.public.phase, 'play'); assert.equal(state.public.result, null);
  assert.equal(state.public.feedId,0,'wait for ready pose');run(state,200,pad([], [0,0,0,0], {alpha:0,beta:90,gamma:0}));assert.ok(state.public.feedId>25); assert.equal(state.public.players[0].score, 0);
});
test('orientation drives the handle; CENTER leaves the supplied pose intact through an old frame', () => {
  const g = racket.create([player], 2), flat = pad([], [0,0,0,0], {alpha: 0, beta: 0, gamma: 0});
  run(g, .02, flat);
  const tilted = pad([], [0,0,.7,-.4], {alpha: 25, beta: 18, gamma: 12});
  run(g, .02, tilted); assert.ok(g.public.angles.every(a => Math.abs(a) > 5)); assert.deepEqual(g.public.aim, [0, 0]);
  const pose = [...g.public.orientation];
  assert.equal(racket.event(g, 'p', 'remote-center', {t: 10}), true);
  assert.deepEqual(g.public.orientation, pose); assert.deepEqual(g.public.aim, [0,0]);
  run(g, .02, tilted); assert.deepEqual(g.public.aim, [0,0]);
  run(g, .02, pad([], [0,0,0,0], {alpha: 0, beta: 18, gamma: 12}));
  assert.deepEqual(g.public.orientation, sceneOrientation(browserOrientation({alpha:0,beta:18,gamma:12})));
  run(g, .02, pad([], [0,0,.3,0], {alpha: 8, beta: 22, gamma: 20}));
  assert.notDeepEqual(g.public.orientation, [0,0,0,1]); assert.equal(g.public.motion.receiving, true);
});
test('touch, stick, Swing and Feed work before permission; motion uses physical contact', () => {
  const g = racket.create([player], 3);
  run(g, .02, pad([], [0,0,.6,-.4])); assert.deepEqual(g.public.aim, [.6,-.4]);
  run(g, .02, pad([], [-.8,.5,0,0])); assert.deepEqual(g.public.aim, [-.8,.5]);
  run(g, .02, pad([0])); assert.equal(g.public.lastSwing.source, 'button');
  const at = g.public.swingAt; run(g, .4, pad([0])); assert.equal(g.public.swingAt, at, 'held Swing is one press');
  run(g, .02); run(g, .02, pad([1])); assert.equal(g.public.feedId, 1);
  run(g, .2, pad([1])); assert.equal(g.public.feedId, 1, 'held Feed is one press');
  run(g, .02, pad([], [0,0,0,0], {alpha:0,beta:0,gamma:0}));
  const beforeMotionButton=g.public.swingAt;
  run(g, .02, pad([0], [0,0,0,0], {alpha:0,beta:0,gamma:0}));
  assert.ok(g.public.swingAt>beforeMotionButton,'SWING works with motion too');
});
test('CENTER at straight ahead does not swallow the next tilt or twist', () => {
  const g=racket.create([player],31);
  run(g,.02,pad([], [0,0,0,0], {alpha:0,beta:0,gamma:0}));
  racket.event(g,'p','remote-center',{t:10});
  run(g,.02,pad([], [0,0,0,0], {alpha:0,beta:0,gamma:15}));
  assert.deepEqual(g.public.orientation, sceneOrientation(browserOrientation({alpha:0,beta:0,gamma:15})), 'the first new pose remains visible');
});
test('actual ball contact produces speed, hit sound and rumble; a distant racket misses', () => {
  for (const miss of [false, true]) {
    const g = racket.create([player], 4);
    run(g, .02, pad([1])); if(miss){g.public.ball.x=8;delete g.public.ball.arrival;} run(g, 1.35, pad([], [0,0,miss?20:0,0]));
    run(g, .22, pad([0], [0,0,miss?20:0,0]));
    if (miss) {assert.equal(g.public.hitId, 0); continue;}
    assert.equal(g.public.hitId, 1); assert.ok(g.public.lastHit.speed > 15);
    assert.equal(g.public.ball.phase, 'outgoing');
    assert.equal(g.secret.feedback[0].cue, 'game.hit'); assert.ok(g.secret.feedback[0].rumble.durationMs > 50);
  }
});
test('motion gestures reject malformed, repeated and foreign events; reconnect resets the phone clock', () => {
  const g = racket.create([player], 5), shot = {power:.7,speed:9.3,dir:'overhead',hand:'left',t:1234};
  assert.equal(racket.event(g,'other','swing',shot),false);
  assert.equal(racket.event(g,'p','swing',{...shot,speed:Infinity}),false);
  assert.equal(racket.event(g,'p','swing',shot),true); assert.equal(g.public.lastSwing.dir,'overhead');
  assert.equal(racket.event(g,'p','swing',shot),false);
  racket.event(g,'p','connection',{connected:false}); const time=g.public.time;run(g,1);assert.equal(g.public.time,time);
  racket.event(g,'p','connection',{connected:true}); assert.equal(racket.event(g,'p','swing',{...shot,t:10}),true);
});
test('pause freezes balls while live tilt still moves the racket; gamepad keys use their labels', () => {
  const g = racket.create([player], 6, {mode:'gamepad'});
  run(g,.02,pad([1]));run(g,.02,pad([9]));const ball={...g.public.ball};
  run(g,1,pad([], [.5,-.3,0,0]));assert.deepEqual(g.public.ball,ball);assert.deepEqual(g.public.aim,[.5,-.3]);
  run(g,.02,pad([2]));assert.deepEqual(g.public.aim,[0,0]);assert.deepEqual(g.public.keys,['X']);
  run(g,.02,pad([0]));assert.equal(g.public.lastSwing.source,'button');assert.deepEqual(g.public.ball,ball,'only the ball machine pauses');
  run(g,.02,pad([2]));assert.equal(g.public.swingAt,-10,'CENTER cancels an active button stroke immediately');
  assert.match(racket.view(g,'p').hint,/A swings/);
});
test('readouts are valid, short and explain motion before the first tap', () => {
  const g = racket.create([player], 7), v = racket.view(g,'p');
  validateRemoteView(v);validateInstruments(v.instruments);
  assert.deepEqual(v.buttons.map(b=>b.label),['Swing','Feed']);
  assert.ok(v.instruments.lcd.includes('TAP MOTION'));assert.ok(v.instruments.lcd.includes('THEN THE BALLS START'));
  assert.match(v.hint,/MOTION/);
  for(const motion of [{tilt:'denied',receiving:false},{tilt:'unavailable',receiving:false},{tilt:'on',receiving:false}]) {
    racket.event(g,'p','motion-state',motion);run(g,.02);validateInstruments(racket.view(g,'p').instruments);
    if(motion.tilt!=='on')assert.equal(racket.view(g,'p').instruments.lcd[2],motion.tilt==='denied'?'OR SWING TO START':'SWING TO START');
  }
  // Without motion, one press of SWING starts the balls.
  racket.event(g,'p','motion-state',{tilt:'unavailable',receiving:false});run(g,.02);assert.equal(g.public.ready,false);
  run(g,.1,pad([0]));assert.equal(g.public.ready,true);run(g,2);assert.ok(g.public.feedId>0,'the machine feeds a player without motion');
});
test('Remote and Gamepad views carry the current game phase', () => {
  for (const mode of ['remote', 'gamepad']) {
    const g = racket.create([player], 7, {mode});
    assert.equal(racket.view(g, 'p').phase, g.public.phase, mode);
  }
});
test('identical inputs and JSON restoration preserve random feeds, input edges and pending contact', () => {
  const a=racket.create([player],88),b=racket.create([player],88);
  run(a,1.2,pad([1]));run(b,1.2,pad([1]));assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(b)));
  const restored=restoreGame('racket-demo',JSON.parse(JSON.stringify(a))).state;
  run(a,5,pad([0]));run(restored,5,pad([0]));
  assert.deepEqual(JSON.parse(JSON.stringify(a)),JSON.parse(JSON.stringify(restored)));
});
test('shared binding forwards negotiated motion status and delivers real feedback once', () => {
  class Host extends EventEmitter {
    players=new Map([['p',{id:'p',connected:true,input:NEUTRAL()}]]);effects=[];views=[];
    on(...args){super.on(...args);return()=>this.off(...args);} view(id,v){this.views.push(v);}
    state(){} feedback(id,cue){this.effects.push(cue);} rumble(id,effect){this.effects.push(effect);} stopFeedback(){}
  }
  const host=new Host(),g=racket.create([player],8),binding=racket.connect(host,g,{autoStart:false});
  host.emit('status',{playerId:'p',motion:{tilt:'denied',receiving:false}});
  binding.tick(.02);assert.equal(g.public.motion.tilt,'denied');
  host.emit('event',{playerId:'p',event:'motion-state',payload:{tilt:'on',receiving:true}});
  assert.equal(g.public.motion.tilt,'denied','a player cannot forge host motion status');
  host.emit('input',{playerId:'p',input:pad([1])});binding.tick(.02);
  host.emit('input',{playerId:'p',input:NEUTRAL()});for(let i=0;i<81;i++)binding.tick(1/60);
  host.emit('input',{playerId:'p',input:pad([0])});binding.tick(.2);
  assert.equal(host.effects.filter(e=>e==='game.hit').length,1);assert.equal(host.effects.filter(e=>typeof e==='object').length,1);
  binding.tick(.2);assert.equal(host.effects.length,2);binding.close();assert.equal(host.listenerCount('status'),0);
});
test('Remote LCD updates fall back to full views when a host declines instrument patches', () => {
  const emitter=new EventEmitter(), sent=[];
  const host={players:new Map([['p',{id:'p',connected:true,input:NEUTRAL()}]]),
    on(type,fn){emitter.on(type,fn);return()=>emitter.off(type,fn);},
    view(id,v){sent.push(v);},instruments(){return false;},state(){},stopFeedback(){}};
  const g=racket.create([player],9),binding=racket.connect(host,g,{autoStart:false});
  emitter.emit('event',{playerId:'p',event:'remote-center',payload:{t:0}});
  emitter.emit('input',{playerId:'p',input:pad([1], [0,0,0,0], {alpha:0,beta:90,gamma:0})});binding.tick(.12);
  const count=sent.length;
  emitter.emit('input',{playerId:'p',input:pad([], [0,0,.3,0], {alpha:10,beta:82,gamma:13})});binding.tick(.12);
  emitter.emit('input',{playerId:'p',input:pad([1], [0,0,.3,0], {alpha:10,beta:82,gamma:13})});binding.tick(.12);
  assert.ok(sent.length>count);assert.equal(sent.at(-1).instruments.lcd[1],'BACKHAND');
  assert.notEqual(sent.at(-1).instruments.lcd[1], sent[0].instruments.lcd[1]);
  binding.close();
});
test('the default simulation timer sees retained motion status on a composed host', async () => {
  const emitter=new EventEmitter(),host={players:new Map([['p',{id:'p',connected:true,input:NEUTRAL()}]]),
    on(type,fn){emitter.on(type,fn);return()=>emitter.off(type,fn);},view(){},state(){},stopFeedback(){}};
  const g=racket.create([player],10),binding=racket.connect(host,g,{intervalMs:2});
  try {
    host.players.get('p').motion={tilt:'unavailable',receiving:false};
    await new Promise(resolve=>setTimeout(resolve,25));
    assert.equal(g.public.motion.tilt,'unavailable');
    assert.ok(racket.view(g,'p').instruments.lcd.includes('DRAG THE AIM GLASS'));
  } finally {binding.close();}
});
test('CENTER between ticks uses the newest input, then preserves the next rotation', () => {
  const emitter=new EventEmitter(),host={players:new Map([['p',{id:'p',connected:true,input:NEUTRAL()}]]),
    on(type,fn){emitter.on(type,fn);return()=>emitter.off(type,fn);},view(){},state(){},stopFeedback(){}};
  const g=racket.create([player],32),binding=racket.connect(host,g,{autoStart:false});
  emitter.emit('input',{playerId:'p',input:pad([], [0,0,0,0], {alpha:0,beta:72,gamma:17})});binding.tick(.02);
  emitter.emit('input',{playerId:'p',input:pad([], [0,0,0,0], {alpha:0,beta:90,gamma:0})});
  emitter.emit('event',{playerId:'p',event:'remote-center',payload:{t:10}});binding.tick(.02);
  assert.ok(g.public.angles.every(a=>Math.abs(a)<1e-8));
  emitter.emit('input',{playerId:'p',input:pad([], [0,0,0,0], {alpha:0,beta:90,gamma:15})});binding.tick(.02);
  assert.ok(Math.abs(g.public.angles[2]-15)<1e-8);binding.close();
});
