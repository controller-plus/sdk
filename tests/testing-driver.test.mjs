import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";
import { surface, column, lcd, keys } from "../src/surface.mjs";

const chrome = await findChrome();
const browser = { skip: !chrome && "Chrome is not installed", timeout: 60000 };
async function fixture(t, run) {
  const inputs = new Map(), events = [];
  const server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    if (req.url === "/redirect") return res.writeHead(302, { Location: "/slow" }).end();
    // Navigation's command response arrives before this document commits.
    setTimeout(() => res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Loaded game</title><p>Ready</p>"), 200);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({ server, origin });
  host.setDefaultView({ kind: "gamepad", completeControls: true });
  host.on("input", ({ playerId, input }) => inputs.set(playerId, input));
  for (const type of ["join", "leave"]) host.on(type, event => events.push({ type, ...event }));
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  await withControllerTest({ chromePath: chrome }, driver => run({ driver, host, inputs, events, origin }));
}

test("release with no held fingers is a no-op, including repeated releases", browser, async t => {
  await fixture(t, async ({ driver, host, inputs }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    const seat = await phone.ready();
    await phone.release();
    await phone.release("face.south");
    await phone.press("face.south");
    await waitFor(() => inputs.get(seat.playerId)?.buttons[0] === 1);
    await phone.release();
    await phone.release();
    await waitFor(() => inputs.get(seat.playerId)?.buttons[0] === 0);
  });
});

test("selective release preserves every other finger in either press/release order", browser, async t => {
  await fixture(t, async ({ driver, host, inputs }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    const seat = await phone.ready();
    const a = ["trigger.right", 7], b = ["dpad.right", 15], c = ["face.south", 0];
    for (const order of [[a, b], [b, a]]) for (const released of [a, b]) {
      for (const [id] of order) await phone.press(id);
      await waitFor(() => inputs.get(seat.playerId)?.buttons[7] === 1 && inputs.get(seat.playerId)?.buttons[15] === 1);
      await phone.release(released[0]);
      const kept = released === a ? b : a;
      await waitFor(() => inputs.get(seat.playerId)?.buttons[released[1]] === 0 && inputs.get(seat.playerId)?.buttons[kept[1]] === 1,
        { timeoutMs: 800, message: `${order.map(x => x[0])}: release ${released[0]} must keep ${kept[0]}` });
      await phone.release();
      await waitFor(() => inputs.get(seat.playerId)?.buttons.every(v => v === 0));
    }
    await phone.press(a[0]); await phone.press(b[0]); await phone.press(c[0]);
    await phone.release(b[0]);
    await waitFor(() => inputs.get(seat.playerId)?.buttons[7] === 1 && inputs.get(seat.playerId)?.buttons[15] === 0 && inputs.get(seat.playerId)?.buttons[0] === 1);
    await phone.release(a[0]);
    await waitFor(() => inputs.get(seat.playerId)?.buttons[7] === 0 && inputs.get(seat.playerId)?.buttons[0] === 1);
    await phone.release(c[0]);
    await waitFor(() => inputs.get(seat.playerId)?.buttons.every(v => v === 0));
  });
});

test("openPage loads its document before returning, including redirects and immediate captures", browser, async t => {
  await fixture(t, async ({ driver, origin }) => {
    for (const url of ["/slow", "/redirect", "/slow#fragment"]) {
      const page = await driver.openPage(origin + url);
      const filename = path.join(driver.profilePath, "immediate.png");
      await page.screenshot(filename);
      assert.equal((await readFile(filename)).subarray(1, 4).toString(), "PNG");
      assert.equal(await page.evaluate("document.title"), "Loaded game");
      assert.equal(await page.evaluate("document.readyState"), "complete");
      await page.close();
    }
  });
});

test("value tracks and slide reach throttle and pedal values with other fingers held", browser, async t => {
  await fixture(t, async ({ driver, host, inputs }) => {
    for (const mode of ["flight", "wheel"]) for (const turn of [90, -90]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player", mode, turn, width: 874, height: 402, deviceScaleFactor: turn === 90 ? 1 : 2 });
      const seat = await phone.ready();
      for (const orientation of ["portrait", "landscape"]) {
        await phone.rotate(orientation);
        for (const id of mode === "flight" ? ["throttle", "trigger.left"] : ["trigger.left", "trigger.right"]) {
          const control = await phone.control(id);
          assert.ok(control.track, `${id} exposes its value track`);
          assert.ok([...control.track.start, ...control.track.end].every(Number.isFinite));
          await phone.press("face.south");
          if (mode === "flight") await phone.stick(.6, -.4);
          for (const value of mode === "flight" ? [0, .5, .82, 1, 0] : [.1, .35, .5, .82, 1]) {
            await phone.slide(id, value);
            await waitFor(() => {
              const input = inputs.get(seat.playerId);
              const actual = id === "throttle" ? -input?.axes[3] : input?.buttons[id === "trigger.left" ? 6 : 7];
              return Math.abs(actual - value) <= .012 && input.buttons[0] === 1 && (mode !== "flight" || input.axes[0] > .5 && input.axes[1] < -.3);
            }, { timeoutMs: 1500, message: `${mode} ${turn} ${orientation} ${id} value ${value} with FIRE/stick held` });
          }
          if (mode === "wheel") {
            // The current pedals reach zero without lifting the finger.
            assert.deepEqual([control.track.min, control.track.max], [0, 1]);
            await assert.rejects(phone.slide(id, -.01), /range|between/i);
            await assert.rejects(phone.slide(id, 1.01), /range|between/i);
            await phone.slide(id, 0);
            await waitFor(() => inputs.get(seat.playerId)?.buttons[id === "trigger.left" ? 6 : 7] === 0);
            assert.equal(inputs.get(seat.playerId).buttons[0], 1);
          }
          await phone.release();
          await waitFor(() => inputs.get(seat.playerId)?.buttons.every(v => v === 0));
        }
      }
      await assert.rejects(phone.slide("face.south", .5), /track/);
      await assert.rejects(phone.slide(mode === "flight" ? "throttle" : "trigger.right", NaN), /value|finite/i);
      assert.deepEqual(phone.errors(), []);
      await phone.close();
    }
  });
});

test("disconnect keeps storage and fingers, holds reconnect, and resumes the same input and seat", browser, async t => {
  await fixture(t, async ({ driver, host, inputs, events }) => {
    for (const mode of ["gamepad", "flight", "wheel", "surface"]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player", mode: mode === "surface" ? "gamepad" : mode });
      const seat = await phone.ready();
      let first = "face.south", second = "dpad.right";
      if (mode === "surface") {
        host.setView(seat.playerId, surface({ id: "held-network", root: column([
          lcd({ text: "Network test" }),
          keys([{ id: "gas", label: "Gas", button: 7 }, { id: "right", label: "Right", button: 15 }]),
        ]) }));
        await waitFor(async () => (await phone.controls()).some(c => c.id === "gas"));
        first = "gas"; second = "right";
      } else if (mode === "flight") second = "menu.start";
      else if (mode === "wheel") { first = "trigger.left"; second = "face.south"; } // the gas stays on when it is let go
      await phone.evaluate("(() => { sessionStorage.setItem('driver-check', 'session'); localStorage.setItem('driver-check', 'local'); return true; })()");
      const before = await phone.evaluate("performance.timeOrigin");
      await phone.press(first); await phone.press(second);
      if (mode === "flight") await phone.slide("throttle", .82);
      await waitFor(() => {
        const input = inputs.get(seat.playerId);
        const indices = mode === "surface" ? [7, 15] : mode === "wheel" ? [6, 0] : mode === "flight" ? [0, 9] : [0, 15];
        return input && indices.every(index => input.buttons[index] > .5) && (mode !== "flight" || input.axes[3] < -.8);
      });
      const held = structuredClone(inputs.get(seat.playerId));
      await phone.disconnect(); await phone.disconnect();
      await waitFor(() => events.some(e => e.type === "leave" && e.playerId === seat.playerId));
      await waitFor(() => inputs.get(seat.playerId)?.buttons.every(v => v === 0) && inputs.get(seat.playerId)?.axes.every(v => v === 0));
      assert.equal((await phone.snapshot()).connected, false);
      // Longer than the first automatic Session retry (400 ms).
      await new Promise(resolve => setTimeout(resolve, 650));
      assert.equal(events.filter(e => e.type === "join" && e.playerId === seat.playerId).length, 1);
      assert.equal((await phone.reconnect()).playerId, seat.playerId);
      await waitFor(() => events.some(e => e.type === "join" && e.playerId === seat.playerId && e.resumed));
      await waitFor(() => JSON.stringify(inputs.get(seat.playerId)?.buttons) === JSON.stringify(held.buttons) && JSON.stringify(inputs.get(seat.playerId)?.axes) === JSON.stringify(held.axes),
        { message: `${mode}: held state must be resent on resume` });
      assert.equal((await phone.reconnect()).playerId, seat.playerId, "reconnect is idempotent");
      assert.equal(await phone.evaluate("performance.timeOrigin"), before);
      assert.deepEqual(await phone.evaluate("[sessionStorage.getItem('driver-check'), localStorage.getItem('driver-check')]"), ["session", "local"]);
      await phone.release(second);
      await phone.disconnect();
      // Finger changes during the gap are retained too; no stale button comes back.
      await phone.release();
      await phone.reconnect();
      await waitFor(() => inputs.get(seat.playerId)?.buttons.every(v => v === 0));
      const lifecycle = events.filter(e => e.playerId === seat.playerId).map(e => [e.type, e.resumed]);
      assert.deepEqual(lifecycle.slice(0, 5), [["join", false], ["leave", undefined], ["join", true], ["leave", undefined], ["join", true]]);
      assert.deepEqual(phone.errors(), []);
      await phone.close();
      host.remove(seat.playerId);
    }
  });
});

test("phone names seed real preferences, remain isolated, and survive reload and reconnect", browser, async t => {
  await fixture(t, async ({ driver, host }) => {
    const first = await driver.openPhone(host.credentials().joinURL, { name: 'Ada "Ace"', width: 874, height: 402 });
    const second = await driver.openPhone(host.credentials().joinURL, { name: "Bora", orientation: "landscape", width: 874, height: 402 });
    const unnamed = await driver.openPhone(host.credentials().joinURL, { name: "" });
    await waitFor(() => unnamed.evaluate("document.getElementById('name-prompt').open"));
    await unnamed.evaluate("document.getElementById('name-skip').click()");
    const [a, b, c] = await Promise.all([first.ready(), second.ready(), unnamed.ready()]);
    assert.equal(host.players.get(a.playerId).name, 'Ada "Ace"');
    assert.equal(host.players.get(b.playerId).name, "Bora");
    assert.equal(host.players.get(c.playerId).name, "Player");
    assert.equal(await first.evaluate("localStorage.getItem('tap-player-name')"), 'Ada "Ace"');
    assert.deepEqual(await first.evaluate("[innerWidth, innerHeight]"), [402, 874], "default orientation is portrait regardless of width/height order");
    assert.deepEqual(await second.evaluate("[innerWidth, innerHeight]"), [874, 402]);
    assert.equal((await first.reload()).playerId, a.playerId);
    await first.disconnect();
    assert.equal((await first.reconnect()).playerId, a.playerId);
    assert.equal(host.players.get(a.playerId).name, 'Ada "Ace"');
    assert.equal(host.players.get(b.playerId).name, "Bora");
  });
});

test("MENU settings use real handlers and synthetic orientation reaches the host via sensor listeners", browser, async t => {
  await fixture(t, async ({ driver, host, inputs }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    const seat = await phone.ready();
    await phone.setSetting("game-sounds", false);
    assert.equal((await phone.snapshot()).output.soundEnabled, false);
    await phone.setSetting("game-rumble", false);
    assert.equal((await phone.snapshot()).output.vibrationEnabled, false);
    await phone.setSetting("effects", false);
    await phone.setSetting("labels", "standard");
    await phone.setSetting("layout", "stick");
    assert.ok((await phone.controls()).some(c => c.id === "stick.left"));
    assert.equal(await phone.evaluate("localStorage.getItem('controller-layout')"), "stick");
    await phone.setSetting("mode", "flight");
    assert.equal((await phone.snapshot()).mode, "flight");
    await phone.setSetting("tilt", true);
    await phone.setSetting("tilt", true);
    await phone.orientation({ beta: 0, gamma: -90 });
    await phone.tap("calibrate");
    await phone.orientation({ alpha: 0, beta: 20, gamma: -70 });
    await waitFor(() => inputs.get(seat.playerId)?.axes[0] > .3 && inputs.get(seat.playerId)?.axes[1] < -.3,
      { message: "Synthetic flight orientation must reach roll and pitch after LEVEL" });
    await phone.setSetting("tilt", false);
    await waitFor(() => inputs.get(seat.playerId)?.axes.slice(0, 2).every(v => v === 0));
    await phone.setSetting("mode", "gamepad");
    await phone.setSetting("tilt", true);
    await phone.orientation({ beta: 0, gamma: 0 });
    await phone.orientation({ beta: 0, gamma: 15 });
    await waitFor(() => inputs.get(seat.playerId)?.axes[0] > .4);
    await phone.setSetting("tilt", false);
    await assert.rejects(phone.setSetting("no-such-setting", true), /Unknown/);
    await assert.rejects(phone.setSetting("mode", "no-such-mode"), /Invalid/);
    await assert.rejects(phone.setSetting("effects", "on"), /boolean/);
    await assert.rejects(phone.orientation({ beta: 181, gamma: 0 }), /Orientation/);
    assert.deepEqual(phone.errors(), []);
  });
});
