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
