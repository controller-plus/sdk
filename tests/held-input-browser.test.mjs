// What a player holds stays held while the game changes the words on the controller, and two quick
// letters after Shift both arrive.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { column, keyboard, lcd, surface } from "../src/surface.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome(), browser = { skip: !chrome && "Chrome is not installed" };
async function fixture(t, run, options = {}) {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  const states = [], events = [], shown = new Set(), held = [];
  host.on("input", ({ input }) => states.push(input));
  host.on("view-result", ({ id }) => shown.add(id));
  host.on("event", ({ event, payload }) => event === "part-keys" ? held.push(payload.held) : events.push([event, payload]));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Ada", orientation: "landscape", ...options }), { playerId } = await phone.ready();
    let serial = 0;
    const show = async (view) => { const id = "view-" + ++serial; host.setView(playerId, { id, ...view }); await waitFor(() => shown.has(id), { message: id + " was not drawn" }); };
    await run({ phone, show, states, events, held, now: () => states.at(-1), drop: () => host.players.get(playerId).socket.terminate() });
    assert.deepEqual(phone.errors(), []);
  });
}
const label = (phone, id) => phone.evaluate(`document.querySelector('#pad [data-control="${id}"]').getAttribute('aria-label')`);

test("new names on the same controls leave a held stick and button alone", browser, async (t) => {
  await fixture(t, async ({ phone, show, states, held, now }) => {
    const compact = (jump, dash) => ({ kind: "gamepad", layout: "compact", move: "stick", buttons: [{ id: "face.south", label: jump }, { id: "face.east", label: dash }] });
    const full = (south) => ({ kind: "gamepad", completeControls: true, captions: { "stick.left": "Move", "face.south": south } });
    const parts = (word, color) => ({ kind: "gamepad", parts: { left: "buttons-9", right: "buttons-9", shoulders: "none", names: { "part.left.5": word }, colors: { "part.left.5": color } } });
    for (const [first, next, spoken] of [[compact("Jump", "Dash"), compact("Open", "Dash"), "Open"], [full("Attack"), full("Talk"), "Talk"], [full("Talk"), { ...full("Talk"), faceLabels: { "face.south": "GO", "face.east": "B", "face.west": "X", "face.north": "Y" } }, "Talk"]]) {
      await show(first);
      await phone.stick(0.9, 0); await waitFor(() => now()?.axes[0] > 0.8);
      await phone.press("face.south"); await waitFor(() => now()?.buttons[0] === 1);
      const from = states.length;
      await show(next);
      await phone.stick(0.9, -0.3); await waitFor(() => now()?.axes[1] < -0.2, { message: "the held stick went dead" });
      assert.ok(states.slice(from).every((s) => s.axes[0] > 0.7 && s.buttons[0] === 1), "nothing was let go");
      assert.equal(await label(phone, "face.south"), spoken);
      await phone.release(); await waitFor(() => now().axes.every((v) => v === 0) && now().buttons.every((v) => v === 0));
    }
    // A button that has no gamepad button of its own, renamed and recoloured while it is down.
    await show(parts("AX", 1));
    await phone.press("part.left.5"); await waitFor(() => held.at(-1)?.includes("part.left.5"));
    const reports = held.length;
    await show(parts("BOW", 2));
    assert.equal(await label(phone, "part.left.5"), "BOW");
    await waitFor(() => held.length > reports, { message: "the held button is no longer reported" });
    assert.ok(held.slice(reports).every((ids) => ids.includes("part.left.5")), "the renamed button was let go");
    await phone.release(); await waitFor(() => held.at(-1)?.length === 0);
    // Other controls are another pad: the stick is let go with the old one.
    await show(compact("Jump", "Dash"));
    await phone.stick(0.9, 0); await waitFor(() => now().axes[0] > 0.8);
    await show({ ...compact("Jump", "Dash"), move: "dpad" });
    await waitFor(() => now().axes[0] === 0);
    await phone.release();
  });
});

test("the second of two quick letters after Shift arrives, in lower case", browser, async (t) => {
  await fixture(t, async ({ phone, show, events }) => {
    await show(surface({ id: "chat", root: column([lcd({ size: 110, title: "Say something", entry: true }), keyboard({ charset: "text", language: "en", submit: { event: "say", label: "Send" } })]) }));
    const say = async (text) => { const from = events.length; await phone.tap("enter:"); await waitFor(() => events.length > from); assert.deepEqual(events.at(-1), ["say", { text }]); };
    // H goes down, I goes down before H is lifted: Shift ends with H, and I becomes i under the finger.
    await phone.tap("shift:");
    await phone.press("char:H"); await phone.press("char:I");
    await phone.release("char:H"); await phone.release("char:I");
    await say("Hi");
    // The place counts on one page of keys only: what turned into a symbol under the finger is not typed.
    await phone.press("char:k"); await phone.tap("page:"); await phone.release("char:k"); await phone.tap("page:");
    await phone.tap("char:o"); await say("o");
  });
});

test("the flight throttle is back after the connection, another tab and another window", browser, async (t) => {
  await fixture(t, async ({ phone, states, now, drop }) => {
    await phone.tap("throttle"); await waitFor(() => now()?.axes[3] < -0.45, { message: "the throttle did not move" });
    const lever = now().axes[3], back = (what) => waitFor(() => Math.abs(now().axes[3] - lever) < 0.02, { message: "the throttle was not sent again after " + what });
    const released = (what) => waitFor(() => now().axes.every((v) => v === 0), { message: what + " did not let go" });
    states.length = 0; drop();
    await waitFor(() => states.length > 0, { message: "the phone did not come back" }); await back("the connection");
    const page = (away) => phone.evaluate(`(()=>{window.away=${away};Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.away});document.dispatchEvent(new Event('visibilitychange'));return true})()`);
    await page(true); await released("the hidden page"); await page(false); await back("another tab");
    await phone.evaluate("(()=>{window.dispatchEvent(new Event('blur'));return true})()"); await released("the other window");
    await phone.evaluate("(()=>{window.dispatchEvent(new Event('focus'));return true})()"); await back("another window");
  }, { mode: "flight" });
});
