import test from "node:test";
import assert from "node:assert/strict";
import {
  ControllerManager,
  evaluateActions,
  validateBindings,
} from "../src/actions.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import {
  TransportRegistry,
  validateConnectionManifest,
} from "../src/connection.mjs";
test("phone and physical controllers feed the same actions, remapping and stale-input release", () => {
  let now = 0;
  const m = new ControllerManager({ now: () => now });
  m.connect("phone", { player: 1 });
  m.connect("usb", { player: 1, source: "physical" });
  const phone = NEUTRAL();
  phone.buttons[0] = 1;
  phone.buttons[15] = 1;
  m.update("phone", phone);
  assert.equal(m.actions(1).primary, true);
  assert.deepEqual(m.actions(1).move, [1, 0]);
  const usb = NEUTRAL();
  usb.axes[0] = -0.8;
  m.update("usb", usb);
  m.disconnect("phone");
  assert.equal(m.actions(1).primary, false);
  assert(m.actions(1).move[0] < 0);
  now = 1001;
  assert.deepEqual(m.actions(1).move, [0, 0]);
  m.configure("usb", {
    buttons: [1, 0, ...Array.from({ length: 14 }, (_, i) => i + 2)],
  });
  usb.buttons[1] = 1;
  m.update("usb", usb);
  assert.equal(m.actions(1).primary, true);
});
test("a phone's small wheel turn reaches the game; a physical stick's drift does not", () => {
  // Each dead zone is applied once, by the device that needs it.
  const m = new ControllerManager({ now: () => 0 });
  m.connect("phone", { player: 1 });
  m.connect("usb", { player: 2, source: "physical" });
  const turn = NEUTRAL();
  turn.axes[0] = 0.05;
  m.update("phone", turn);
  assert.equal(m.actions(1).move[0], 0.05);
  const drift = NEUTRAL();
  drift.axes[0] = 0.08;
  m.update("usb", drift);
  assert.equal(m.actions(2).move[0], 0);
  drift.axes[0] = 0.56;
  m.update("usb", drift);
  assert(Math.abs(m.actions(2).move[0] - 0.5) < 1e-9);
});
test("bindings reject unknown controls and normalize diagonal vectors", () => {
  assert.throws(() =>
    validateBindings({ jump: { kind: "button", buttons: ["fake"] } }),
  );
  const input = NEUTRAL();
  input.buttons[12] = 1;
  input.buttons[15] = 1;
  assert(Math.abs(Math.hypot(...evaluateActions(input).move) - 1) < 1e-8);
});
test("route policy keeps a working developer connection direct and blocks unapproved relay fallback", async () => {
  const registry = new TransportRegistry(),
    used = [];
  registry.register("websocket", {
    connect: async (route) => {
      used.push(route.id);
      return { ok: true };
    },
  });
  const m = {
    v: 1,
    policy: { allowOurRelay: true },
    routes: [
      {
        id: "own",
        transport: "websocket",
        scope: "developer",
        codec: "json-v1",
        endpoint: "wss://games.example/ws",
        priority: 0,
      },
      {
        id: "fallback",
        transport: "websocket",
        scope: "relay",
        codec: "json-v1",
        endpoint: "wss://relay.example/ws",
        priority: 10,
      },
    ],
  };
  const result = await registry.connect(m);
  assert.equal(result.route.id, "own");
  assert.deepEqual(used, ["own"]);
  assert.throws(() =>
    validateConnectionManifest({ ...m, policy: { allowOurRelay: false } }),
  );
});
test("a phone or gamepad that comes back is announced again and keeps its player", () => {
  const manager = new ControllerManager({ now: () => 0 }), heard = [], listeners = {};
  manager.onChange((event) => heard.push(event.type === "connected" ? `${event.device.id} ${event.resumed ? "back" : "new"}` : `${event.id} ${event.type}`));
  manager.bindSession({ on: (type, fn) => { listeners[type] = fn; return () => {}; } });
  const input = (buttons = []) => { const s = NEUTRAL(); for (const i of buttons) s.buttons[i] = 1; return s; };
  listeners["device-input"]({ playerId: "ana", name: "Ana", input: input() });
  listeners["device-left"]({ playerId: "ana" });
  listeners["device-input"]({ playerId: "ana", name: "Ana", input: input([0]) });
  listeners["device-input"]({ playerId: "ana", name: "Ana", input: input() });
  assert.deepEqual(heard, ["ana new", "ana assigned", "ana disconnected", "ana back"], "each change is heard once");
  listeners["device-input"]({ playerId: "ana", input: input([0]) });
  assert.equal(manager.actions("ana").primary, true, "the same player acts on");
  heard.length = 0;
  const pad = { id: "Pad", index: 0, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })) };
  for (const pads of [[pad], [pad], [], [], [pad], [pad]]) manager.pollGamepads(pads);
  assert.deepEqual(heard, ["gamepad:0 new", "gamepad:0 assigned", "gamepad:0 disconnected", "gamepad:0 back"]);
  heard.length = 0;
  manager.disconnect("ana"); manager.connect("ana", { player: "ana" });
  assert.deepEqual(heard, ["ana disconnected", "ana back", "ana assigned"], "connecting it by hand says so too");
});

test("blocked gamepad access releases a physical button without affecting the phone", t => {
  const manager = new ControllerManager({ now: () => 0 });
  const pad = { id: "Pad", index: 0, axes: [0, 0], buttons: [{ value: 1 }] };
  const previous = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  const blocked = () => { throw new DOMException("The page blocks gamepads", "SecurityError"); };
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { getGamepads: blocked } });
  t.after(() => { if (previous) Object.defineProperty(globalThis, "navigator", previous); else delete globalThis.navigator; });
  manager.connect("p1", { player: "phone", source: "phone" });
  const phone = NEUTRAL();
  phone.buttons[0] = 1;
  manager.update("p1", phone);
  manager.pollGamepads([pad]);
  assert.ok(manager.actions("physical-0").primary);
  manager.pollGamepads();
  assert.equal(manager.actions("physical-0").primary, false);
  assert.equal(manager.actions("phone").primary, true);
  manager.pollGamepads([pad]);
  assert.ok(manager.actions("physical-0").primary);
  globalThis.navigator.getGamepads = () => { throw new Error("unexpected device error"); };
  assert.throws(() => manager.pollGamepads(), /unexpected device error/);
});

test("a retained disconnected gamepad releases once and cannot bring its seat back", () => {
  const manager = new ControllerManager({ now: () => 0 });
  const held = { id: "Pad", index: 0, connected: true, axes: [1, 0], buttons: [{ value: 1 }] };
  const stale = { ...held, connected: false };
  const other = { ...held, id: "Other", index: 1 };
  manager.pollGamepads([stale, null]);
  assert.equal(manager.devices.size, 0);
  manager.pollGamepads([held, other]);
  manager.assign("gamepad:0", "blue");
  assert.equal(manager.actions("blue").primary, true);
  const events = [];
  manager.onChange(event => events.push([event.type, event.resumed]));
  for (const pad of [stale, stale, null, stale]) manager.pollGamepads([pad, other]);
  assert.deepEqual(manager.state("blue"), NEUTRAL());
  assert.equal(manager.actions("physical-1").primary, true);
  manager.pollGamepads([held, other]);
  assert.equal(manager.actions("blue").primary, true);
  assert.deepEqual(events, [["disconnected", undefined], ["connected", true]]);
});
