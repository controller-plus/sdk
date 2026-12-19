import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

// The game picks its controller: a new game switches the phone to its preferred mode; a choice the
// player makes during that game stands while the game supports it (Kaan, 7 Nov 2026).
test("a game turns on its own controller mode, and the player's choice in that game stands", async (t) => {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); server.close(); });
  const chromePath = await findChrome();
  await withControllerTest({ chromePath }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Kaan", orientation: "landscape", width: 874, height: 402 });
    const seat = await phone.ready();
    const mode = async () => (await phone.snapshot()).mode;
    host.setView(seat.playerId, { kind: "gamepad", title: "Sky Slalom", modes: ["flight", "gamepad"] });
    await waitFor(async () => (await mode()) === "flight", { timeoutMs: 5000, message: "flight mode on for Sky Slalom" });
    // The player picks the gamepad during Sky Slalom: the game's resends keep that choice.
    await phone.evaluate("(() => { const s = document.getElementById('mode-select'); s.value = 'gamepad'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; })()");
    await waitFor(async () => (await mode()) === "gamepad", { timeoutMs: 5000, message: "player's gamepad choice" });
    host.setView(seat.playerId, { kind: "gamepad", title: "Sky Slalom", modes: ["flight", "gamepad"], hint: "Gate 2" });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal(await mode(), "gamepad");
    // A new game with its own preference: the wheel for Bumper Circuit, then the gamepad for Orbit Crew.
    host.setView(seat.playerId, { kind: "gamepad", title: "Bumper Circuit", modes: ["wheel", "gamepad"] });
    await waitFor(async () => (await mode()) === "wheel", { timeoutMs: 5000, message: "wheel for Bumper Circuit" });
    host.setView(seat.playerId, { kind: "gamepad", title: "Orbit Crew", modes: ["gamepad"] });
    await waitFor(async () => (await mode()) === "gamepad", { timeoutMs: 5000, message: "gamepad for Orbit Crew" });
  });
});

// The playtest's QA2-02: a fresh portrait phone switched to the wheel by the game must take touches at once,
// without the player turning the phone first.
test("a wheel the game turns on in portrait takes its pedal and paddle touches at once", async (t) => {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  const inputs = new Map();
  host.on("input", (e) => inputs.set(e.playerId, e.input));
  t.after(async () => { await host.close(); server.closeAllConnections(); server.close(); });
  const chromePath = await findChrome();
  await withControllerTest({ chromePath }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Kaan", orientation: "portrait", width: 390, height: 844 });
    const seat = await phone.ready();
    host.setView(seat.playerId, { kind: "gamepad", title: "Lobby" });
    await waitFor(async () => (await phone.snapshot()).rotation === 90 || (await phone.snapshot()).rotation === -90, { timeoutMs: 5000, message: "the gamepad turns the portrait page" });
    host.setView(seat.playerId, { kind: "gamepad", title: "Bumper Circuit", modes: ["wheel", "gamepad"] });
    await waitFor(async () => (await phone.snapshot()).mode === "wheel", { timeoutMs: 5000, message: "wheel on for Bumper Circuit" });
    await waitFor(async () => (await phone.controls()).some((c) => c.id === "trigger.right"), { timeoutMs: 5000, message: "the gas pedal is drawn" });
    await phone.press("trigger.right");
    await waitFor(() => inputs.get(seat.playerId)?.buttons[7] > 0.5, { timeoutMs: 5000, message: "gas reaches the game in portrait" });
    await phone.release();
    await phone.press("shoulder.right");
    await waitFor(() => inputs.get(seat.playerId)?.buttons[5] > 0.5, { timeoutMs: 5000, message: "the gear-up paddle reaches the game in portrait" });
    await phone.release();
  });
});
