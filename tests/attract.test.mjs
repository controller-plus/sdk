// The games that play themselves behind a lobby's title (examples/games/attract.mjs), and each game's short
// list of controls. The picture in the browser is checked in tests/lobby-browser.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {GAMES} from '../examples/games/index.mjs';
import {canAttract, createAttract} from '../examples/games/attract.mjs';

/** Everything on the shared screen but the clocks. */
const moving = s => JSON.stringify({...s, time: 0, countdown: 0, timer: 0, clock: 0, sinceUpdate: 0});

for (const id of Object.keys(GAMES)) test(`${id} plays itself while nobody has joined, without a cue for anybody`, () => {
  assert.equal(canAttract(id), true);
  const show = createAttract(id), again = createAttract(id);
  let last = moving(show.state.public), still = 0, longest = 0;
  for (let t = 0; t < 40; t += 1 / 30) {
    show.step(1 / 30); again.step(1 / 30);
    const now = moving(show.state.public); still = now === last ? still + 1 / 30 : 0; longest = Math.max(longest, still); last = now;
    assert.ok(show.dark >= 0 && show.dark <= 1);
    assert.equal(show.state.secret?.feedback?.length || 0, 0, 'no sound or rumble waits for a player');
  }
  // At the Midnight Table the guests also breathe, look about and sleep in the picture itself.
  assert.ok(longest < (id === 'midnight-table' ? 10 : 6), `something happens all the time (${longest.toFixed(1)} s without)`);
  assert.deepEqual(show.picture(), again.picture(), 'the same show every time');
  const picture = show.picture(); picture.phase = 'changed'; assert.notEqual(show.state.public.phase, 'changed', 'the picture is a copy');
});

test('a game without a pilot is refused', () => {assert.equal(canAttract('nothing'), false); assert.throws(() => createAttract('nothing'));});

test('Car Demo and Plane Demo are good drives to watch: on the road, through the rings', () => {
  const car = createAttract('car-demo'), plane = createAttract('plane-demo'); let off = 0, n = 0;
  for (let t = 0; t < 60; t += 1 / 30) {car.step(1 / 30); plane.step(1 / 30); n++; if (car.state.public.vehicle.offroad) off++;}
  const v = car.state.public.vehicle, rings = plane.state.public.vehicle.rings;
  assert.ok(off / n < .05, `off the road ${(off / n * 100).toFixed(1)}% of the time`); assert.ok(v.z > 1500, `${v.z.toFixed(0)} m driven`); assert.ok(v.lastDrift.id >= 2 && v.lastAir.id >= 1, 'it drifts and jumps');
  assert.ok(rings.passed >= 8 && rings.missed <= 1, `${rings.passed} rings, ${rings.missed} missed`);
});

test('no waiting game shakes its picture: the view turns back at most a few times a second, and Run and Gun moves calmly', () => {
  const turn = a => Math.atan2(Math.sin(a), Math.cos(a)), watch = {
    'run-and-gun-demo': s => [s.hero.yaw, s.hero.pitch], 'car-demo': s => [s.vehicle.yaw], 'plane-demo': s => [s.vehicle.yaw], 'sky-slalom': s => [s.pilots[0].yaw],
  };
  for (const [id, view] of Object.entries(watch)) {
    const show = createAttract(id); let last = null, round = show.rounds, way = [], back = [], fastest = 0;
    for (let i = 0; i < 60 * 120; i++) {
      show.step(1 / 60); const now = view(show.state.public);
      if (last && show.rounds === round) now.forEach((v, k) => {
        const d = turn(v - last[k]) * 60; fastest = Math.max(fastest, Math.abs(d));
        if (Math.abs(d) > .03) {if (way[k] && way[k] !== Math.sign(d)) back.push(i / 60); way[k] = Math.sign(d);}
      });
      else way = [];
      last = [...now]; round = show.rounds;
    }
    const most = Math.max(0, ...back.map(at => back.filter(t => t >= at && t < at + 1).length));
    assert.ok(most <= 4, `${id}: ${most} changes of direction within a second`);
    if (id === 'run-and-gun-demo') assert.ok(fastest <= .31, `${id}: turns ${fastest.toFixed(2)} radians a second`);
  }
  // Nothing hits the player there (that shakes the picture too), and it is still a good round to watch.
  const show = createAttract('run-and-gun-demo'); let ouch = 0, best = 0;
  for (let t = 0; t < 100; t += 1 / 30) {show.step(1 / 30); const s = show.state.public; ouch += s.effects.some(e => e.type === 'ouch') ? 1 : 0; best = Math.max(best, s.score);}
  assert.equal(ouch, 0); assert.ok(best > 300, `${best} points`);
});

test('every game lists its controls for each of its controllers, short enough for a row', () => {
  for (const {definition: d} of Object.values(GAMES)) {
    for (const mode of new Set([...d.modes.filter(m => m !== 'keyboard'), ...Object.keys(d.help)])) {
      const list = d.help[mode]; assert.ok(list?.length >= 2 && list.length <= 9, `${d.id} ${mode}`);
      for (const [key, action, ...rest] of list) {
        assert.equal(rest.length, 0); assert.ok(key.length <= 14 && action.length <= 34, `${d.id} ${mode}: ${key} · ${action}`);
        assert.doesNotMatch(key + action, /—/); assert.doesNotMatch(action, /\.$/);
      }
      assert.equal(new Set(list.map(([key]) => key)).size, list.length, `${d.id} ${mode}: no control twice`);
    }
  }
});
