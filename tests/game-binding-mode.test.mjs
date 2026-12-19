import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {connectGame} from '../examples/games/common.mjs';
import * as tennis from '../examples/games/tennis.mjs';
import {NEUTRAL} from '../src/controls.mjs';

function host(source = 'phone') {
  const events = new EventEmitter(), views = new Map();
  return {players: new Map([['p', {id: 'p', source, connected: true, motion: {tilt: 'denied', receiving: false}}]]), views,
    on(type, fn) {events.on(type, fn); return () => events.off(type, fn);}, emit: events.emit.bind(events),
    view(id, value) {views.set(id, value);}, state() {}, stopFeedback() {}, rumble() {}};
}

test('standard binding forwards controller-mode and Remote hand to setMode only for connected seats', () => {
  const h=host(),state={public:{players:[{id:'p'}]},secret:{}},calls=[];
  const binding=connectGame(h,state,{step(){},event(){},view(){return {kind:'gamepad'};}},{autoStart:false});
  binding.setMode=(...args)=>{calls.push(args);return true;};
  h.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'remote',hand:'left'}});
  h.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'remote'}});
  h.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'gamepad'}});
  assert.deepEqual(calls,[['p','remote',{hand:'left'}],['p','remote',{hand:'right'}],['p','gamepad',{}]]);
  h.emit('event',{playerId:'foreign',event:'controller-mode',payload:{mode:'remote',hand:'left'}});
  h.emit('leave',{playerId:'p'});
  h.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'remote',hand:'left'}});
  assert.equal(calls.length,3);binding.close();
});

test('standard game binding passes each seat mode, source and current motion to its view', () => {
  const h = host('keyboard'), state = {public: {players: [{id: 'p'}]}, secret: {}};
  const binding = connectGame(h, state, {step() {}, event() {}, view(g, id, options) {return options;}}, {autoStart: false, modes: {p: 'keyboard'}});
  assert.equal(h.views.get('p').mode, 'keyboard');
  assert.equal(h.views.get('p').source, 'keyboard');
  assert.deepEqual(h.views.get('p').motion, h.players.get('p').motion);
  binding.close();
});

test('Rally standard binding uses initial motion and publishes a full pad on mode changes', () => {
  const h = host(), state = tennis.create([{id: 'p', name: 'Player'}], 1);
  const binding = tennis.connect(h, state, {autoStart: false, modes: {p: 'remote'}});
  assert.equal(state.public.players[0].motionStatus, 'denied');
  assert.match(h.views.get('p').instruments.lcd.join(' '), /ALLOW BROWSER MOTION/);
  assert.equal(binding.setMode('p', 'gamepad'), true);
  const view = h.views.get('p');
  assert.equal(view.kind, 'gamepad');
  assert.equal(view.layout, 'full');
  assert.equal(view.completeControls, true);
  assert.doesNotMatch(view.hint, /MOTION|CENTER|Remote:/);
  assert.match(view.hint, /Press A to serve/);
  assert.equal(binding.setMode('p', 'flight'), false);
  binding.close();
});

test('Rally status changes clear live motion after an on sample', () => {
  const h = host(), state = tennis.create([{id: 'p', name: 'Player'}], 1);
  h.players.get('p').motion = {tilt: 'on', receiving: true};
  const binding = tennis.connect(h, state, {autoStart: false});
  const input = NEUTRAL(); input.motion = {orientation: [0, 0, 0, 1]};
  h.emit('input', {playerId: 'p', input}); binding.tick(1 / 60);
  assert.equal(state.public.players[0].motionOn, true);
  for (const tilt of ['off', 'denied']) {
    const motion = {tilt, receiving: false}; h.players.get('p').motion = motion;
    // A sensor frame can still be cached when the reliable status says motion is off.
    h.emit('status', {playerId: 'p', motion});
    binding.tick(1 / 60); binding.sync();
    assert.equal(state.public.players[0].motionOn, false);
    assert.equal(state.public.players[0].motionStatus, tilt);
    assert.match(h.views.get('p').instruments.lcd.join(' '), tilt === 'off' ? /TAP MOTION/ : /ALLOW BROWSER MOTION/);
  }
  const waiting = {tilt: 'on', receiving: false}; h.players.get('p').motion = waiting;
  h.emit('status', {playerId: 'p', motion: waiting}); binding.tick(1 / 60); binding.sync();
  assert.equal(state.public.players[0].motionOn, false, 'enabling motion needs a fresh sensor frame');
  assert.match(h.views.get('p').instruments.lcd.join(' '), /MOVE THE PHONE/);
  h.emit('input', {playerId: 'p', input}); binding.tick(1 / 60);
  assert.equal(state.public.players[0].motionOn, true);
  binding.close();
});

test('Rally lobby names only the active controller and includes the promised sticks', () => {
  for (const mode of ['gamepad', 'keyboard']) {
    const view = tennis.lobbyView(false, {mode, motion: {tilt: 'denied', receiving: false}});
    assert.equal(view.kind, 'gamepad');
    assert.equal(view.completeControls, true);
    assert.doesNotMatch(view.hint, /Remote:|MOTION|CENTER/);
    assert.match(view.hint, mode === 'keyboard' ? /Enter/ : /START/);
  }
});

test('Rally takes keyboard help from the host source even when the seat has a custom id', () => {
  const h = host('keyboard'), state = tennis.create([{id: 'p', name: 'Player'}], 1);
  const binding = tennis.connect(h, state, {autoStart: false});
  assert.equal(state.public.players[0].source, 'keyboard');
  assert.equal(state.public.players[0].controllerMode, 'keyboard');
  assert.match(h.views.get('p').hint, /Press Space to serve/);
  assert.doesNotMatch(h.views.get('p').hint, /MOTION/);
  binding.close();
});
