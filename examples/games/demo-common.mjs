import {base, buttonEdges, connectGame, inputFor, movement, clamp, phoneCue, syncSoon} from './common.mjs';
import {openMenu, stepMenu, tapMenu, afterMenu} from './pause-menu.mjs';

export const round = (n, places = 1) => Math.round(n * 10 ** places) / 10 ** places;
export const approach = (a, b, rate, dt) => a + (b - a) * (1 - Math.exp(-rate * dt));
export const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
export function createDemo(definition, players, seed) {
  if (players.length !== 1) throw new RangeError('Choose one player.');
  const g = base(definition.id, players, seed);
  Object.assign(g.public, {phase: 'play', countdown: 0, seed: g.rngBox.s, paused: false,
    support: {modes: definition.modes, features: definition.features, instructions: definition.instructions}});
  // Free roam has no score, timer, finish or objectives.
  delete g.public.players[0].score;
  return g;
}
/** This step's input. `menu` is the demo's START menu: its rows, and what choosing one does. `play` is false
 *  while the menu is open, in the step that closes it, and while the player is away. */
export function demoInput(g, inputs, {rows, choose}) {
  const p = g.public.vehicle, raw = inputFor(inputs, p.id), edge = buttonEdges(g, p.id, raw), here = p.connected && !p.retired;
  // A trip saved while paused, before there was a menu, resumes with it open.
  if (p.paused && !p.menu) openMenu(p, raw);
  const wasOpen = !!p.menu, at = p.menu?.at;
  const row = here ? stepMenu(p, raw, edge, rows(p), p.mode) : null;
  if (row) choose(g, row, raw);
  p.paused = !!p.menu;
  if (wasOpen !== p.paused || at !== p.menu?.at || row) {g.revision++; syncSoon(g);}
  const input = afterMenu(p, raw), [x, y] = movement(input);
  // Saved trips from the earlier demos have no contact feedback state.
  p.impact??={id:0,kind:null,strength:0,speed:0,time:-10};p.shake??=0;p.scrapeAt??=-10;
  const buttons = Array.from({length: 16}, (_, i) => clamp(input.buttons?.[i] || 0, 0, 1));
  p.input = {x, y, throttle: clamp(Math.max(-(input.axes?.[3] || 0), buttons[7]), 0, 1),
    gas: buttons[7], brake: Math.max(buttons[6], buttons[1]), keys: buttons.map((v, i) => v > .5 ? i : -1).filter(i => i >= 0)};
  g.public.paused = !here || p.paused;
  return {p, input, buttons, edge, play: !g.public.paused && !wasOpen};
}
export function demoEvent(g, id, event, payload = {}) {
  const p = g.public.vehicle;
  if (id !== p.id || p.retired) return false;
  if (event === 'connection' && typeof payload.connected === 'boolean') {
    p.connected = payload.connected;
    if (!p.connected) {p.input = {x: 0, y: 0, throttle: 0, gas: 0, brake: 0, keys: []}; g.secret.held = {};}
  } else if (event === 'retire') {p.retired = true; p.connected = false;}
  else if (event === 'menu') return tapMenu(p, payload);
  else return false;
  g.public.paused = !p.connected || p.retired || p.paused;
  g.revision++;
  return true;
}
export const initialVehicle = (id, source) => ({id, ...(source ? {source} : {}), connected: true, paused: false, menu: null, retired: false, camera: 0,
  motion: {tilt: 'off', receiving: false}, impact: {id: 0, kind: null, strength: 0, speed: 0, time: -10},
  contact: null, scrapeAt: -10, shake: 0, input: {x: 0, y: 0, throttle: 0, gas: 0, brake: 0, keys: []}});

export const demoMode = (p, kind) => p.mode || (kind === 'plane' ? 'flight' : 'wheel');
export const usesMotion = (p, kind) => demoMode(p, kind) === (kind === 'plane' ? 'flight' : 'wheel');

// Public host interface only. Some hosts emit status; others expose it on player.motion.
// Reading both also works in the site's ordinary /play host without a game-specific adapter.
export function connectDemo(host, game, module, options = {}) {
  const p = game.public.vehicle, nativeMode = game.public.id === 'plane-demo' ? 'flight' : 'wheel';
  const valid = mode => [nativeMode, 'gamepad', 'keyboard'].includes(mode);
  const seat = host.players.get(p.id), initial = options.modes?.[p.id];
  p.mode = valid(initial) ? initial : seat?.source === 'keyboard' || p.id === 'keyboard' ? 'keyboard' : seat?.source === 'gamepad' ? 'gamepad' : p.mode || nativeMode;
  const refresh = () => {
    const p = game.public.vehicle, seat = host.players.get(p.id);
    if (seat?.motion) p.motion = {tilt: seat.motion.tilt, receiving: !!seat.motion.receiving};
  };
  refresh();
  const binding = connectGame(host, game, {...module, step(g, inputs, dt) {refresh(); module.step(g, inputs, dt);}}, options);
  const status = ({playerId, motion}) => {
    if (playerId === game.public.vehicle.id && motion) {
      game.public.vehicle.motion = {tilt: motion.tilt, receiving: !!motion.receiving};
      binding.sync();
    }
  };
  const off = host.on('status', status), close = binding.close;
  // On the binding itself: connectGame calls it when the phone reports another controller.
  binding.setMode = (id, mode) => {
    if (id !== p.id || !valid(mode)) return false;
    p.mode = mode; binding.sync(true); return true;
  };
  binding.close = () => {if (typeof off === 'function') off(); else host.off('status', status); close();};
  return binding;
}

// Both demos use the same private cue/rumble delivery path as the other games.
export function vehicleContacts(g, contacts) {
  const p=g.public.vehicle;
  if(!contacts.length)return;
  const hit=contacts.reduce((a,b)=>b.speed>a.speed?b:a);p.contact=hit.kind;
  const strength=clamp(hit.speed/38,0,1);
  if(hit.speed>3&&g.public.time-p.impact.time>.18) {
    p.impact={id:p.impact.id+1,kind:hit.kind,strength,speed:hit.speed,time:g.public.time};
    p.shake=Math.max(p.shake,strength);
    phoneCue(g,p.id,'game.hit',{low:.38+strength*.6,high:.3+strength*.65,durationMs:Math.round(130+strength*160)});
  }
  if(['ground','water'].includes(hit.kind)&&g.public.time-p.scrapeAt>.3) {
    p.scrapeAt=g.public.time;
    phoneCue(g,p.id,null,{low:.25+Math.min(.3,p.speed/160),high:.16,durationMs:350});
    p.shake=Math.max(p.shake,.12);
  }
}
