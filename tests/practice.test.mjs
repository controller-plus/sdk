import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { CLASSIC_LABELS, STANDARD_LABELS, NEUTRAL } from "../src/controls.mjs";
import { SHAPE_LABELS } from "../web/face-shapes.mjs";
import { createPocket, KEYS } from "../web/pocket.mjs";
import { createPractice, practiceControls, supportsPractice, tableSlopes, SHELF, PLAY, PAUSED } from "../web/practice.mjs";
import { picturePoint } from "../web/practice-display.mjs";

const source = await readFile(new URL("../web/pocket.wasm", import.meta.url));
const load = options => createPocket({ ...options, source, seed: 123 });
const tick = 1 / 60;
const pressed = i => { const input = NEUTRAL(); input.buttons[i] = 1; return input; };
function phone(options = {}) {
  return createPractice({ load, labels: () => CLASSIC_LABELS, feedback: () => null, track() {}, changed() {},
    read: () => null, write() {}, ...options });
}

test("the controller page can leave out Practice and never preloads the game binary", async () => {
  async function get(url, options) {
    const response = {};
    assert.ok(await serveControllerAssets({ url, method: "GET" }, {
      writeHead(status, headers) { assert.equal(status, 200); response.headers = headers; },
      end(body) { response.body = body; }
    }, options));
    return response;
  }
  assert.ok(supportsPractice());
  assert.equal(supportsPractice(false), false);
  assert.doesNotMatch(String((await get("/join")).body), /controller-plus-practice|pocket\.wasm/);
  assert.match(String((await get("/join", { practice: false })).body), /controller-plus-practice" content="false"/);
  const game = await get("/sdk/web/pocket.wasm");
  assert.equal(game.headers["Content-Type"], "application/wasm");
  assert.deepEqual(game.body, source);
});

test("the shelf accepts a brief press or a tap in picture pixels, START pauses and BACK returns one level", async () => {
  const events = [];
  const p = phone({ track: (name, props) => events.push({ name, ...props }), read: () => "17" });
  await p.open("gamepad");
  const { core } = p;
  assert.equal(core.phase, SHELF);
  assert.equal(core.game().best, 17);
  assert.equal(p.step(.5), 0);
  assert.equal(p.step(.2), 6);
  assert.equal(p.step(tick / 2), 0);
  assert.equal(p.step(tick / 2), 1);
  const rect = { left: 10, top: 20, width: 256, height: 384 };
  const edge = picturePoint(138, 403, rect, 90, 192, 128);
  assert.deepEqual(edge, [191, 64]);
  core.tap(...edge); p.step(tick);
  assert.equal(core.choice, 1);
  p.update(pressed(14)); p.update(NEUTRAL()); p.step(tick);
  assert.equal(core.choice, 0);
  const key = i => { p.update(pressed(i)); p.update(NEUTRAL()); p.step(tick); p.step(tick); };
  key(1);
  assert.equal(core.phase, PLAY);
  key(9);
  assert.equal(core.phase, PAUSED);
  p.setPaused(true);
  assert.equal(p.step(.1), 0);
  p.setPaused(false);
  assert.equal(core.phase, PAUSED);
  for (let i = 0; i < 13; i++) p.step(tick);
  key(9);
  assert.equal(core.phase, PLAY);
  const score = core.score;
  p.close();
  assert.equal(core.phase, SHELF);
  assert.deepEqual(events.map(e => e.name), ["practice_start", "practice_play", "practice_end"]);
  assert.equal(events[2].game, core.game().id);
  assert.equal(events[2].score, score);
  p.close();
  assert.equal(p.active, false);
});

test("the game's A B X Y pictures follow the lettering and the painted caps", async () => {
  let labels = CLASSIC_LABELS;
  const caps = ["#f8cf5a", "#db483b", "#228855", "#2244aa"], pictures = [];
  const p = phone({ labels: () => labels, caps: () => caps, load: async options => {
    const core = await load(options), paint = core.button;
    core.button = (i, rgb) => { pictures[i] = rgb; paint(i, rgb); };
    return core;
  } });
  await p.open("gamepad");
  assert.deepEqual(pictures, [0xdb483b, 0xf8cf5a, 0x2244aa, 0x228855]);
  labels = SHAPE_LABELS;
  p.setCaps();
  assert.deepEqual(pictures, [0xf8cf5a, 0xdb483b, 0x228855, 0x2244aa]);
  assert.equal(p.core.spoken("{A} {B}"), "Cross Circle");
  caps[0] = "#102030";
  p.setCaps();
  assert.equal(pictures[0], 0x102030);
  p.stop();
});

test("button letters, the gas pedal, the flight lever and a Remote tap reach the shared core", async () => {
  for (const [labels, expected] of [[CLASSIC_LABELS, "bayx"], [STANDARD_LABELS, "abxy"], [SHAPE_LABELS, "abxy"]]) {
    for (let i = 0; i < 4; i++) assert.equal(practiceControls("gamepad", pressed(i), labels).keys, KEYS[expected[i]]);
  }
  const p = phone();
  await p.open("wheel");
  p.update(pressed(7)); p.update(NEUTRAL()); p.step(tick);
  assert.equal(p.core.phase, PLAY);
  p.boot("flight");
  assert.deepEqual(practiceControls("flight", { ...pressed(0), axes: [.2,.5,0,-.8] }),
    { keys: KEYS.a, roll: .2, pitch: .5, throttle: .8 });
  p.update(pressed(9)); p.step(tick);
  assert.equal(p.core.phase, PLAY);
  p.boot("remote");
  assert.deepEqual([p.core.width, p.core.height], [160,144]);
  p.core.tap(80, 72); p.step(tick);
  assert.equal(p.core.phase, PLAY);
  const a = 25 * Math.PI / 360;
  assert.ok(Math.abs(tableSlopes([0, Math.sin(a), 0, Math.cos(a)])[0] - 25) < .001);
  p.stop();
  assert.equal(p.step(tick), 0);
});

test("a sentence names the player's own keys, and BOOST's line follows the small game", async () => {
  const core = await load({ translate: word => word });
  core.boot("gamepad");
  assert.equal(core.game().how, "Arrows to run, {A} to jump, {B} to dash.");
  assert.equal(core.spoken(core.game().how), "Arrows to run, A to jump, B to dash.");
  core.shapes(true);
  assert.equal(core.spoken(core.game().how), "Arrows to run, Cross to jump, Circle to dash.");
  core.boot("wheel");
  core.tap(96, 64); core.step(tick); core.step(tick);
  assert.equal(core.phase, PLAY);
  assert.ok(core.charge < 1);
  assert.deepEqual(core.keys().map(key => [key.label, Math.round(key.needs * 100)]), [["DRIFT", 0], ["BOOST", 33]]);
});

test("a join while Practice loads cannot open a shelf over the game", async () => {
  let finish;
  const p = phone({ load: () => new Promise(resolve => { finish = resolve; }) });
  const opening = p.open("wheel");
  assert.equal(p.pending, true);
  p.stop();
  finish(await load());
  assert.equal(await opening, false);
  assert.equal(p.active, false);
});

test("the same game cue uses one rendered buffer and respects both game switches", async () => {
  const heard = [], felt = [];
  const feedback = {
    active: true, preferences: { sound: true, vibration: true },
    audio: { sampleRate: 48000, createBuffer: () => ({ sampleRate: 48000, copyToChannel(data) { this.samples = data.slice(); } }) },
    playBuffer: buffer => heard.push(buffer), vibration: pattern => felt.push(pattern)
  };
  const p = phone({ feedback: () => feedback });
  await p.open("gamepad");
  for (let i = 0; i < 3; i++) {
    if (i === 2) feedback.preferences = { sound: false, vibration: false };
    p.core.tap(96,64); p.step(tick); p.close();
  }
  assert.equal(heard.length, 2);
  assert.equal(heard[0], heard[1]);
  assert.ok(heard[0].samples.some(v => v !== 0));
  assert.deepEqual(felt.map(([pulse]) => pulse.durationMs), [16,16]);
});
