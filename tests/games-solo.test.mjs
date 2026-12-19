import test from "node:test";
import assert from "node:assert/strict";
import { GAMES, GAME_LIST, createGame } from "../examples/games/index.mjs";
import { SKETCHES, SKETCH_WORDS, recognise, toCanvas } from "../examples/games/sketches.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const one = [{ id: "me", name: "Kaan" }];
const run = (game, state, inputs = {}, seconds = 400, dt = 1 / 30) => {
  for (let i = 0; i < seconds / dt && state.public.phase !== "end"; i++) game.step(state, typeof inputs === "function" ? inputs(state) : inputs, dt);
  return state.public;
};
const pad = (fn) => { const input = NEUTRAL(); fn(input); return input; };

test("every example game starts with one person", () => {
  for (const def of GAME_LIST) {
    assert.equal(def.minPlayers, 1, `${def.id} plays solo`);
    const { state } = createGame(def.id, one, 3);
    assert.ok(state.public.players.some((p) => p.id === "me"), def.id);
  }
});

test("Bumper Circuit drives on analog pedals once a pedal moves (wheel mode)", () => {
  const game = GAMES["bumper-circuit"];
  const state = game.create(one, 4, { laps: 1 });
  const car = () => state.public.cars[0];
  run(game, state, {}, 3.2); // countdown
  run(game, state, { me: pad((i) => (i.buttons[7] = 1)) }, 1.5);
  assert.equal(car().pedals, true);
  const fast = car().speed;
  assert.ok(fast > 180, `full gas reaches speed (${fast})`);
  run(game, state, { me: pad((i) => (i.buttons[7] = 0.3)) }, 1.5);
  assert.ok(car().speed < fast * 0.6, "easing off the gas slows the car");
  run(game, state, { me: pad((i) => (i.buttons[6] = 1)) }, 0.6);
  assert.ok(car().speed < 15, "the brake pedal stops it");
  // Analog steering from the wheel's stick.left.x.
  const angle = car().angle;
  run(game, state, { me: pad((i) => { i.buttons[7] = 1; i.axes[0] = 0.5; }) }, 0.5);
  assert.notEqual(car().angle, angle);
});

test("Bumper Circuit records lap times and ends when the solo racer is home", () => {
  const game = GAMES["bumper-circuit"];
  const bots = [1, 2, 3].map((i) => ({ id: "cpu" + i, name: "CPU " + i, bot: true }));
  const state = game.create(bots, 42, { laps: 2, limit: 90 });
  const end = run(game, state);
  assert.equal(end.phase, "end");
  assert.ok(end.bestLap && end.bestLap.time > 0, "a best lap is kept");
  assert.ok(end.cars.every((c) => c.bestLap === null || c.bestLap > 0));
});

test("Sky Slalom: CPU pilots fly the whole course; misses and pops change the clock", () => {
  const game = GAMES["sky-slalom"];
  const state = game.create([1, 2, 3].map((i) => ({ id: "cpu" + i, name: "CPU " + i, bot: true })), 5);
  const end = run(game, state);
  assert.equal(end.phase, "end");
  assert.ok(end.pilots.every((p) => p.finished !== null), "every CPU lands");
  // CPU pilots are beatable on purpose: they wander off the line now and then.
  assert.ok(end.pilots.some((p) => p.passed >= end.gates.length - 6), "a CPU threads most gates");
  assert.ok(end.result.winner);
  // A person who never steers flies straight on: every gate is a miss, each one +3 s.
  const idle = game.create(one, 5);
  const finish = run(game, idle);
  const me = finish.pilots[0];
  assert.equal(me.passed + me.missed, finish.gates.length);
  assert.ok(me.total >= finish.time - 0.5 + me.missed * 3 - me.popped - 1e-6 - 0.5);
  assert.equal(finish.result.scores[0].medal, null);
});

test("Sky Slalom throttle comes from the right stick or trigger; fire pops a drone ahead", () => {
  const game = GAMES["sky-slalom"];
  const state = game.create(one, 9);
  run(game, state, {}, 3.1);
  const p = () => state.public.pilots[0];
  run(game, state, { me: pad((i) => (i.axes[3] = -1)) }, 3);
  assert.equal(p().touched, true);
  assert.ok(p().speed > 160, `full throttle (${p().speed})`);
  run(game, state, { me: pad((i) => (i.buttons[7] = 0)) }, 4);
  assert.ok(p().speed < 120, "throttle off slows the glider");
  // Put a drone straight ahead and fire.
  const d = state.public.drones[0];
  Object.assign(d, { x: p().x + Math.sin(p().yaw) * 120, z: p().z + Math.cos(p().yaw) * 120, y: p().y, base: p().y, alive: true, phase: -Math.PI / 2 });
  const popped = p().popped;
  run(game, state, { me: pad((i) => (i.buttons[0] = 1)) }, 1);
  assert.ok(p().popped > popped, "a shot or a pass popped the drone");
});

test("Ink Heist alone: Inky draws for the person and reads the person's drawing", () => {
  const game = GAMES["ink-heist"];
  const state = game.create(one, 11, { roundSeconds: 40 });
  const s = state.public;
  assert.equal(s.players.length, 2);
  assert.ok(s.players[0].bot, "a CPU partner joins");
  assert.equal(s.artist, s.players[0].id, "the partner draws first");
  run(game, state, {}, 12);
  assert.ok(s.canvas.length > 5, "Inky has drawn strokes");
  assert.equal(game.view(state, "me").legacy.prompt, null, "the person does not see the word");
  assert.ok(!JSON.stringify(game.view(state, "me").surface).toLowerCase().includes(state.secret.prompt), "nor does their surface");
  game.event(state, "me", "guess", { text: state.secret.prompt });
  assert.equal(s.phase, "reveal");
  run(game, state, {}, 6);
  assert.equal(s.artist, "me");
  assert.equal(s.phase, "pick");
  assert.ok(state.secret.choices.every((w) => SKETCH_WORDS.includes(w)), "Inky can read every word on offer");
  assert.ok(game.event(state, "me", "pick", { index: 1 }));
  const word = state.secret.prompt;
  assert.ok(SKETCH_WORDS.includes(word), "solo prompts come from the sketchbook");
  for (const stroke of SKETCHES[word]) {
    const points = stroke.map(([x, y]) => toCanvas([x * 0.92 + 0.04, y * 0.9 + 0.05]));
    for (let k = 0; k < points.length; k += 19) assert.ok(game.event(state, "me", "stroke", { points: points.slice(Math.max(0, k - 1), k + 19), color: "#292d37" }));
  }
  for (let i = 0; i < 30 * 30 && s.phase === "play"; i++) game.step(state, {}, 1 / 30);
  assert.equal(s.phase, "reveal");
  assert.ok(s.guessed.includes(s.players[0].id), "Inky read the drawing");
  assert.ok(s.chatter.some((c) => c.ok && c.id === s.players[0].id && c.text === null), "the table hears that Inky got it, never the word");
});

test("the sketchbook recognises its own drawings", () => {
  for (const word of SKETCH_WORDS) {
    const strokes = SKETCHES[word].map((st) => st.map(toCanvas));
    assert.equal(recognise(strokes)[0].word, word);
  }
});

test("Signal Vault alone: the phone holds the whole codebook; the screen shows the order, then reversed, then only in flashes", () => {
  const game = GAMES["signal-vault"];
  const state = game.create(one, 4, { locks: 3 });
  const s = state.public;
  assert.equal(s.solo, true);
  assert.equal(game.view(state, "me").legacy.fragment.pairs.length, 4);
  assert.equal(game.view(state, "me").kind, "surface");
  assert.equal(s.signal, null);
  run(game, state, {}, 1);
  assert.ok(s.signal?.glyphs?.length === 4, "the screen shows the glyph order");
  run(game, state, {}, 20);
  assert.ok(s.signal, "on the first lock the order stays up");
  const twists = [];
  const hold = pad((i) => (i.buttons[0] = 1));
  for (let lock = 0; lock < 3; lock++) {
    run(game, state, {}, 1);
    twists.push(s.twist);
    const shown = s.signal.twist === "reverse" ? [...s.signal.glyphs].reverse() : s.signal.glyphs;
    assert.deepEqual(shown.map((glyph) => game.view(state, "me").legacy.fragment.pairs.find((p) => p.glyph === glyph).digit), state.secret.answer, "read the right way, the screen gives the code");
    if (s.twist === "memory") {
      run(game, state, {}, 3);
      assert.equal(s.signal, null, "on the last lock the order only flashes");
    }
    state.secret.answer.forEach((value, index) => game.event(state, "me", "dial", { index, value }));
    game.event(state, "me", "submit", {});
    if (lock < 2) {
      assert.equal(s.phase, "sync");
      run(game, state, { me: hold }, 2.4);
      assert.equal(s.phase, "play");
    }
  }
  assert.deepEqual(twists, ["plain", "reverse", "memory"]);
  assert.equal(s.result.won, true);
});

test("Midnight Table alone: CPU guests fill the table, talk, point and reach an ending", () => {
  const game = GAMES["midnight-table"];
  const state = game.create(one, 4);
  const s = state.public;
  assert.equal(s.players.length, 5);
  assert.equal(s.players.filter((p) => p.bot).length, 4);
  const view = game.view(state, "me").legacy;
  assert.ok(view.choices.length && view.choices[0].event === "accuse", "people point at a suspect by day");
  assert.ok(game.event(state, "me", "accuse", { target: view.choices[0].id }));
  assert.ok(game.event(state, "me", "accuse", { target: view.choices[1].id }), "a finger can move until sundown");
  assert.equal(s.points.me, view.choices[1].id);
  assert.equal(s.lastCall, true, "the only person has pointed: a short last call starts");
  assert.ok(s.timer <= 8);
  const end = run(game, state, (st) => {
    const v = game.view(st, "me").legacy;
    if (v.choices?.length && !v.submitted && !st.public.points?.me) game.event(st, "me", v.choices[0].event, { target: v.choices[0].id });
    return {};
  }, 600);
  assert.equal(end.phase, "end");
  assert.ok(["village", "vampires"].includes(end.result.winner));
  const said = new Set();
  const again = game.create(one, 21);
  let fingers = 0;
  run(game, again, (st) => { for (const line of st.public.log) said.add(line); fingers = Math.max(fingers, Object.keys(st.public.points).length); return {}; }, 30);
  assert.ok([...said].some((line) => again.public.players.some((p) => p.bot && line.startsWith(p.name + ": "))), "guests speak at the table");
  assert.ok(fingers >= 3, "guests point without being asked");
});
