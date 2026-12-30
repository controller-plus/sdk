// Wheel and Flight in the browser controller, with real touches: the gas stays where the thumb leaves
// it, the brake wins over it, and whatever takes the wheel out of the player's hands lets go of it.
// Flight's throttle brakes below zero. Both have a D-pad, L and R.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome(), browser = { skip: !chrome && "Chrome is not installed", timeout: 120000 };
const BUTTON = { "face.south": 0, "face.east": 1, "face.west": 2, "face.north": 3, "shoulder.left": 4, "shoulder.right": 5, "trigger.left": 6, "trigger.right": 7, "menu.select": 8, "menu.start": 9, "dpad.up": 12, "dpad.down": 13, "dpad.left": 14, "dpad.right": 15 };
const BRAKE = 6, GAS = 7;

async function fixture(t, run, options = {}) {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, maxPlayers: 16 });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  const inputs = new Map(), joins = [];
  host.on("input", ({ playerId, input }) => inputs.set(playerId, input));
  host.on("join", (event) => joins.push(event));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const open = async (more = {}) => {
      const phone = await driver.openPhone(host.credentials().joinURL, { name: "Ada", mode: "wheel", orientation: "landscape", width: 844, height: 390, ...options, ...more });
      const { playerId } = await phone.ready(), now = () => inputs.get(playerId);
      /** Waits until the game has these values: { 7: .8, 6: 0 } for buttons, { axes: { 3: 0 } } for sticks. */
      const game = (wanted, message) => waitFor(() => {
        const input = now(), { axes = {}, ...buttons } = wanted;
        return input && Object.entries(buttons).every(([i, v]) => Math.abs(input.buttons[i] - v) < .02) && Object.entries(axes).every(([i, v]) => Math.abs(input.axes[i] - v) < .02);
      }, { timeoutMs: 4000 }).catch(() => assert.fail(`${message}: the game has buttons ${now()?.buttons} axes ${now()?.axes}`));
      return { phone, playerId, now, game };
    };
    await run({ driver, host, open, joins });
  });
}
const settle = () => new Promise((r) => setTimeout(r, 150));

test("the gas stays where the thumb leaves it, and the brake wins while it is held", browser, async (t) => {
  await fixture(t, async ({ open }) => {
    const { phone, now, game } = await open();
    await phone.slide("trigger.right", .8); await game({ [GAS]: .8 }, "the gas follows the thumb");
    await phone.release("trigger.right"); await settle();
    await game({ [GAS]: .8 }, "the gas stays when the thumb lifts");
    // The right thumb is free for the buttons, and steering does not touch the gas.
    await phone.press("face.south"); await game({ [GAS]: .8, 0: 1 }, "a button beside the gas");
    await phone.release("face.south"); await phone.stick(-.5, 0, "wheel"); await waitFor(() => now().axes[0] < -.35); await game({ [GAS]: .8 }, "steering with the gas on"); await phone.release("wheel");
    // The brake wins while it is held. The level comes back when it is let go.
    await phone.slide("trigger.left", .6); await game({ [BRAKE]: .6, [GAS]: 0 }, "the brake wins");
    await phone.slide("trigger.left", 1); await game({ [BRAKE]: 1, [GAS]: 0 }, "the brake pressed further");
    await phone.release("trigger.left"); await game({ [BRAKE]: 0, [GAS]: .8 }, "the gas is back after the brake");
    // Both thumbs on the pedals: the player asks for both (a start with spinning wheels).
    await phone.slide("trigger.right", .9); await phone.slide("trigger.left", .7); await game({ [BRAKE]: .7, [GAS]: .9 }, "gas and brake held together");
    await phone.release(); await game({ [BRAKE]: 0, [GAS]: .9 }, "both let go");
    // Slide it down to slow, all the way to zero.
    await phone.slide("trigger.right", .3); await phone.release(); await game({ [GAS]: .3 }, "a lower level stays too");
    await phone.slide("trigger.right", 0); await phone.release(); await settle(); await game({ [GAS]: 0 }, "pulled down it is off");
    assert.deepEqual(phone.errors(), []);
  });
});

test("START, the menu, a hidden page, another controller and a lost connection drop the gas to zero", browser, async (t) => {
  await fixture(t, async ({ host, open, joins }) => {
    const { phone, playerId, game } = await open();
    const drive = async () => { await phone.slide("trigger.right", .7); await phone.release(); await settle(); await game({ [GAS]: .7 }, "driving again"); };
    const stopped = async (what) => { await game({ [GAS]: 0 }, what); await settle(); await game({ [GAS]: 0 }, what + ", and it stays off"); };
    await drive(); await phone.tap("menu.start"); await stopped("START");
    await drive(); await phone.tap("options"); await waitFor(() => phone.evaluate("document.getElementById('options').open")); await stopped("the menu");
    await phone.evaluate("document.getElementById('close-options').click()"); await waitFor(async () => (await phone.controls()).length > 0); await stopped("after the menu");
    await drive();
    const page = (away) => phone.evaluate(`(()=>{window.away=${away};Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.away});document.dispatchEvent(new Event('visibilitychange'));return true})()`);
    await page(true); await stopped("the hidden page"); await page(false); await stopped("back on the page");
    await drive(); await phone.evaluate("(()=>{window.dispatchEvent(new Event('blur'));return true})()"); await stopped("another window");
    await phone.evaluate("(()=>{window.dispatchEvent(new Event('focus'));return true})()"); await stopped("back in the window");
    await drive(); await phone.setSetting("mode", "gamepad"); await stopped("the gamepad");
    await phone.setSetting("mode", "wheel"); await stopped("the wheel again");
    // The game swaps the controller in the player's hands.
    await drive(); host.setView(playerId, { id: "pad", kind: "gamepad", title: "Garage", modes: ["gamepad"] }); await waitFor(async () => (await phone.snapshot()).mode === "gamepad"); await stopped("a game that wants the gamepad");
    host.setView(playerId, { id: "wheel", kind: "gamepad", title: "Race", modes: ["wheel"] }); await waitFor(async () => (await phone.snapshot()).mode === "wheel"); await stopped("the next race");
    // A real loss of the connection, not the driver's own pause.
    await drive(); const before = joins.length; host.players.get(playerId).socket.terminate();
    await waitFor(() => joins.length > before, { timeoutMs: 15000, message: "the phone did not come back" }); await phone.press("face.north"); await game({ 3: 1, [GAS]: 0 }, "the first input after the connection came back"); await phone.release();
    await drive();
    assert.deepEqual(phone.errors(), []);
  });
});

test("a gas set while no game gets it is at zero when a game or its connection comes", browser, async (t) => {
  await fixture(t, async ({ host, open, joins }) => {
    const { phone, playerId, game } = await open();
    const race = (title, more = {}) => host.setView(playerId, { id: title, kind: "gamepad", title, modes: ["wheel"], ...more });
    const push = async () => { await phone.slide("trigger.right", .7); await phone.release(); await settle(); };
    // The next key press sends the whole wheel as the phone shows it.
    const atZero = async (what) => { await settle(); await phone.press("face.north"); await game({ 3: 1, [GAS]: 0 }, what); await phone.release(); await game({ 3: 0, [GAS]: 0 }, what); };
    race("Race"); await push(); await game({ [GAS]: .7 }, "driving");
    // Waiting for the computer's yes, the wheel stands on the screen and no game gets it.
    race("Race", { notice: { code: "J1", text: "Allow this phone on the computer.", level: "info" } }); await waitFor(async () => (await phone.snapshot()).status?.code === "J1" || (await phone.snapshot()).view?.notice);
    await game({ [GAS]: 0 }, "waiting"); await push(); await game({ [GAS]: 0 }, "the game gets nothing while it waits");
    race("Race"); await waitFor(async () => !(await phone.snapshot()).view?.notice); await atZero("allowed");
    // The next game, with the same wheel in the hands.
    await push(); await game({ [GAS]: .7 }, "driving again"); race("Kart cup"); await waitFor(async () => (await phone.snapshot()).view?.title === "Kart cup"); await atZero("another game");
    // The same game sends its view again all the time: that is no reason to stop.
    await push(); race("Kart cup", { hint: "Lap 2" }); await waitFor(async () => (await phone.snapshot()).view?.hint === "Lap 2"); await settle(); await game({ [GAS]: .7 }, "the same game");
    // No network: the thumb can still move the gas, and the game must not get that later.
    const network = async (offline) => { await phone.send("Network.emulateNetworkConditions", { offline, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }); await waitFor(() => phone.evaluate(`navigator.onLine===${!offline}`)); };
    const before = joins.length; await network(true); await game({ [GAS]: 0 }, "no network"); await push(); await network(false); assert.equal(joins.length, before, "a short gap, the same link"); await atZero("the network back");
    await push(); await network(true); host.players.get(playerId).socket.terminate();
    await waitFor(async () => !(await phone.evaluate("controllerPlusTest.snapshot().connected"))); await push();
    await network(false); await waitFor(() => joins.length > before, { timeoutMs: 20000, message: "the phone did not come back" }); await waitFor(() => phone.evaluate("controllerPlusTest.snapshot().connected")); await atZero("the link back");
    assert.deepEqual(phone.errors(), []);
  });
});

test("Gas pedal, Returns: it is a pedal again and the buttons lie under the left thumb", browser, async (t) => {
  await fixture(t, async ({ open }) => {
    const { phone, game } = await open();
    const at = async (id) => (await phone.control(id)).center[0];
    assert.ok(await at("dpad.up") < 422 && await at("face.south") > 422, "Stays: D-pad left, buttons right");
    await phone.slide("trigger.right", .7); await phone.release(); await game({ [GAS]: .7 }, "Stays");
    await phone.setSetting("gas", "springs"); await game({ [GAS]: 0 }, "changing the row lets go of the gas");
    assert.ok(await at("dpad.up") > 422 && await at("face.south") < 422, "Returns: buttons left, D-pad right");
    assert.equal(await phone.evaluate("localStorage.getItem('controller-feel-gasStays')"), "0");
    await phone.slide("trigger.right", .8); await phone.press("face.south"); await game({ [GAS]: .8, 0: 1 }, "the pedal held");
    await phone.slide("trigger.left", .5); await game({ [GAS]: .8, [BRAKE]: .5 }, "two pedals under two thumbs"); await phone.release("trigger.left");
    await phone.release("trigger.right"); await game({ [GAS]: 0, 0: 1 }, "the pedal comes back up"); await phone.release();
    // The choice stays with the phone.
    await phone.reload(); assert.ok(await at("face.south") < 422);
    assert.equal((await phone.evaluate("controllerPlusTest.settings()")).find((row) => row.id === "gas").value, "springs");
    await phone.setSetting("gas", "stays"); assert.ok(await at("face.south") > 422);
    assert.deepEqual(phone.errors(), []);
  });
});

test("a game that changes its buttons lets go of every touch, and only a gas that stays keeps its level", browser, async (t) => {
  await fixture(t, async ({ host, open }) => {
    const { phone, playerId, game } = await open();
    const DRIVE = { kind: "gamepad", modes: ["wheel"], cockpit: { left: [{ button: "face.west", label: "DRIFT", tone: "blue" }], right: [{ button: "face.south", label: "BOOST", tone: "orange" }] } };
    const FULL = { kind: "gamepad", modes: ["wheel"] };
    const show = async (view) => { host.setView(playerId, view); await phone.viewsSettled(); await settle(); };
    // The gas stays: its level is the player's, the button under the thumb is not.
    await show(DRIVE); await phone.slide("trigger.right", .7); await phone.release("trigger.right");
    await phone.press("face.south"); await game({ [GAS]: .7, 0: 1 }, "gas and BOOST");
    await show(FULL); await game({ [GAS]: .7, 0: 0 }, "other buttons, the same level"); await phone.release();
    // A gas that springs back is let go with everything else. It must not stay on without a thumb.
    await phone.setSetting("gas", "springs"); await show(DRIVE);
    await phone.slide("trigger.right", .8); await phone.stick(-.5, 0, "wheel"); await game({ [GAS]: .8 }, "the pedal held");
    await show(FULL); await game({ [GAS]: 0, axes: { 0: 0 } }, "the pedal and the wheel are let go");
    await phone.release(); await settle(); await game({ [GAS]: 0, axes: { 0: 0 } }, "lifting the thumbs changes nothing");
    assert.deepEqual(phone.errors(), []);
  });
});

test("Flight: the throttle stays, and pulled below zero it brakes until it is let go", browser, async (t) => {
  await fixture(t, async ({ open }) => {
    const { phone, now, game } = await open();
    await phone.slide("throttle", .8); await phone.release(); await settle(); await game({ [BRAKE]: 0, axes: { 3: -.8 } }, "the throttle stays");
    // Zero is a place to rest at: a thumb that stops there does not brake.
    await phone.slide("throttle", 0); await game({ [BRAKE]: 0, axes: { 3: 0 } }, "zero"); await phone.release();
    await phone.slide("trigger.left", .5); await game({ [BRAKE]: .5, axes: { 3: 0 } }, "half the brake");
    await phone.slide("trigger.left", 1); await game({ [BRAKE]: 1, axes: { 3: 0 } }, "below zero it brakes");
    // The other thumb and the index fingers keep working meanwhile.
    await phone.press("face.south"); await phone.press("shoulder.right"); await game({ [BRAKE]: 1, 0: 1, 5: 1 }, "FIRE and R with the brake");
    await phone.release("trigger.left"); await settle(); await game({ [BRAKE]: 0, 0: 1, 5: 1, axes: { 3: 0 } }, "it returns to zero"); await phone.release();
    // One finger pulls the lever from high power through zero into the brake, and up again without lifting.
    const lever = await phone.control("throttle"), brake = await phone.control("trigger.left"), [x, bottom] = brake.track.end;
    assert.ok(brake.track.start[1] > lever.track.start[1] && bottom > brake.track.start[1], "the brake lies below zero");
    const top = lever.track.end[1], zero = lever.track.start[1], finger = (type, y) => phone.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y, id: 9 }] });
    await finger("touchStart", top); await game({ [BRAKE]: 0, axes: { 3: -1 } }, "full power");
    await finger("touchMove", (top + zero) / 2); await game({ [BRAKE]: 0, axes: { 3: -.5 } }, "half power");
    await finger("touchMove", bottom); await game({ [BRAKE]: 1, axes: { 3: 0 } }, "the same finger brakes");
    await finger("touchMove", (top + zero) / 2); await game({ [BRAKE]: 0, axes: { 3: -.5 } }, "and gives power again");
    await finger("touchMove", bottom); await game({ [BRAKE]: 1, axes: { 3: 0 } }, "back in the brake"); await finger("touchEnd"); await game({ [BRAKE]: 0, axes: { 3: 0 } }, "let go it rests at zero");
    await phone.slide("throttle", .9); await game({ axes: { 3: -.9 } }, "power"); await phone.release(); await phone.setSetting("mode", "wheel"); await game({ [BRAKE]: 0, [GAS]: 0, axes: { 3: 0 } }, "another controller lets go");
    assert.ok(now().buttons.every((v) => v === 0));
    assert.deepEqual(phone.errors(), []);
  }, { mode: "flight" });
});

test("every key sends its own button on small and wide phones, in both Gas layouts and in Flight", browser, async (t) => {
  await fixture(t, async ({ host, open }) => {
    for (const [width, height] of [[568, 320], [640, 360], [844, 390], [932, 430]]) for (const orientation of width === 640 ? ["landscape", "portrait"] : ["landscape"]) {
      const { phone, playerId, now, game } = await open({ width, height, orientation });
      for (const [mode, gas] of [["wheel", "stays"], ["wheel", "springs"], ["flight"]]) {
        await phone.setSetting("mode", mode); if (gas) await phone.setSetting("gas", gas);
        const where = `${width}x${height} ${orientation} ${mode} ${gas || ""}`, ids = ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "menu.select", "dpad.up", "dpad.down", "dpad.left", "dpad.right"];
        const controls = await phone.controls();
        for (const id of ids) {
          assert.equal(controls.filter((c) => c.id === id).length, 1, `${where}: one ${id}`);
          await phone.press(id); await game({ [BUTTON[id]]: 1 }, `${where}: ${id}`);
          assert.equal(now().buttons.filter((v) => v > 0).length, 1, `${where}: ${id} presses nothing else (${now().buttons})`);
          await phone.release(); await game({ [BUTTON[id]]: 0 }, `${where}: ${id} let go`);
        }
        // The rooms round close keys overlap: just inside a key's own edge, next to its neighbour, it is still that key.
        const keys = controls.filter((c) => c.id.startsWith("face.") && c.label !== "Fire");
        for (const key of keys) for (const other of keys) if (other !== key) {
          const [dx, dy] = [0, 1].map((i) => other.center[i] - key.center[i]), reach = (key.rect[2] / 2 - 1) / Math.hypot(dx, dy);
          await phone.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: key.center[0] + dx * reach, y: key.center[1] + dy * reach, id: 70 }] });
          await game({ [BUTTON[key.id]]: 1, [BUTTON[other.id]]: 0 }, `${where}: the edge of ${key.id} towards ${other.id}`);
          await phone.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await game({ [BUTTON[key.id]]: 0 }, `${where}: ${key.id} let go`);
        }
        // Two fingers of one hand: L while the thumb is on the D-pad, and R while the other presses a button.
        for (const id of ["shoulder.left", "dpad.left", "shoulder.right", "face.west"]) await phone.press(id);
        await game({ 4: 1, 5: 1, 14: 1, 2: 1 }, `${where}: four fingers`); await phone.release(); await waitFor(() => now().buttons.every((v) => v === 0));
      }
      assert.deepEqual(phone.errors(), []);
      await phone.close(); host.remove(playerId);
    }
  });
});

test("a thumb rolls over the D-pad into the corners without lifting", browser, async (t) => {
  await fixture(t, async ({ open }) => {
    const { phone, now, game } = await open();
    const [up, right, down] = await Promise.all(["dpad.up", "dpad.right", "dpad.down"].map(async (id) => (await phone.control(id)).center));
    const touch = (type, points) => phone.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y]) => ({ x, y, id: 40 })) });
    await touch("touchStart", [up]); await game({ 12: 1, 15: 0 }, "up");
    await touch("touchMove", [[(up[0] + right[0]) / 2 + 6, (up[1] + right[1]) / 2 - 6]]); await game({ 12: 1, 15: 1 }, "up and right");
    await touch("touchMove", [right]); await game({ 12: 0, 15: 1 }, "right");
    await touch("touchMove", [down]); await game({ 13: 1, 15: 0 }, "down");
    await touch("touchEnd", []); await waitFor(() => now().buttons.every((v) => v === 0));
    assert.deepEqual(phone.errors(), []);
  });
});
