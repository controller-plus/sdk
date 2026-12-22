import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { access, readFile, rm } from "node:fs/promises";
import { spawn } from "node:child_process";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";
import { startGame } from "../examples/testing/game.mjs";
import { surface, column, row, lcd, canvas, keyboard } from "../src/surface.mjs";

test("real Chrome touches, isolated seats, feedback, rotation, resume and cleanup", { timeout: 90000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is absent; install it or set CHROME_PATH");
  const game = await startGame();
  t.after(() => game.close());
  let profile, pid;
  await assert.rejects(withControllerTest({}, async driver => {
    profile = driver.profilePath; pid = driver.processId;
    const first = await driver.openPhone(game.joinURL, { name: "Player" });
    const second = await driver.openPhone(game.joinURL, { name: "Player", turn: -90 });
    const [a, b] = await Promise.all([first.ready(), second.ready()]);
    assert.notEqual(a.playerId, b.playerId, "contexts allocate separate seats");
    assert.notEqual(first.contextId, second.contextId);
    assert.equal((await first.snapshot()).rotation, 90);
    assert.equal((await second.snapshot()).rotation, -90);
    for (const phone of [first, second]) {
      const controls = await phone.controls();
      const target = controls.find(c => c.id === "forest");
      assert.equal(target.kind, "key");
      assert.ok(target.rect.every(Number.isFinite));
      assert.ok(target.center[0] > 0 && target.center[0] < 390);
      assert.ok(target.center[1] > 0 && target.center[1] < 844);
      const legacy = await phone.evaluate("window.__drawnForTest.targets().find(t => t.id === 'forest')");
      assert.deepEqual(legacy.center, target.center, "legacy capture hook uses the corrected viewport coordinates");
    }
    await first.tap("forest");
    await waitFor(() => game.answers.get(a.playerId) === "forest");
    const receipt = await waitFor(async () => (await first.feedback()).find(f => f.id === `choice-${a.playerId}` && f.result));
    assert.equal(receipt.result.id, receipt.id);
    assert.ok(["played", "fallback", "unavailable"].includes(receipt.result.status));
    assert.equal(receipt.output.physicalSound, false);
    assert.equal(receipt.output.physicalVibration, false);
    await waitFor(() => game.receipts.some(r => r.id === receipt.id && r.status === receipt.result.status));
    assert.equal((await second.feedback()).length, 0, "feedback stays private");
    game.host.rumble(a.playerId, { id: "test-rumble", low: .3, high: .1, durationMs: 80 });
    await waitFor(async () => (await first.feedback()).some(f => f.id === "test-rumble" && f.result));
    game.host.stopFeedback(a.playerId);
    await waitFor(async () => (await first.feedback()).some(f => f.frame.mode === "stop" && f.result === null));
    assert.equal(JSON.stringify((await second.snapshot()).view).includes("You chose forest"), false);
    assert.equal((await first.controls()).find(c => c.id === "forest").disabled, true);
    await assert.rejects(first.tap("forest"), /disabled/);
    await second.tap("river");
    await waitFor(() => game.answers.get(b.playerId) === "river");
    await waitFor(async () => (await first.snapshot()).state?.answered === 2);
    await waitFor(async () => (await second.snapshot()).state?.answered === 2);
    assert.deepEqual((await second.snapshot()).state, { answered: 2 });
    assert.equal((await first.reload()).playerId, a.playerId);
    assert.equal((await second.reload()).playerId, b.playerId, "each context resumes its own ticket");
    await waitFor(async () => JSON.stringify((await first.snapshot()).view).includes("You chose forest"));
    assert.equal(game.host.players.size, 2);

    game.host.setDefaultView({ kind: "gamepad", completeControls: true });
    for (const phone of [first, second]) await waitFor(async () => (await phone.controls()).some(c => c.id === "stick.left"));
    const buttons = ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "menu.select", "menu.start", "stick.left.press", "stick.right.press", "dpad.up", "dpad.down", "dpad.left", "dpad.right"];
    for (const [phone, seat] of [[first, a], [second, b]]) {
      for (const orientation of ["portrait", "landscape"]) {
        await phone.rotate(orientation);
        for (const [index, id] of buttons.entries()) {
          await phone.press(id);
          await waitFor(() => game.inputs.get(seat.playerId)?.buttons[index] > .9, { message: `${id} pressed in ${orientation}` });
          await phone.release(id);
          await waitFor(() => game.inputs.get(seat.playerId)?.buttons.every(v => v === 0));
        }
        await phone.stick(.8, -.6);
        await waitFor(() => game.inputs.get(seat.playerId)?.axes[0] > .7 && game.inputs.get(seat.playerId)?.axes[1] < -.5);
        await phone.stick(-.6, .8, "stick.right");
        await waitFor(() => game.inputs.get(seat.playerId)?.axes[2] < -.5 && game.inputs.get(seat.playerId)?.axes[3] > .7);
        await phone.release();
        await waitFor(() => game.inputs.get(seat.playerId)?.axes.every(v => v === 0));
      }
    }
    // A resting thumb is neutral. Only a deliberate tap followed by another
    // press holds L3 while the stick moves.
    const input = () => game.inputs.get(a.playerId);
    await first.press("stick.left");
    await new Promise(resolve=>setTimeout(resolve,300));
    assert.equal(input().buttons[10],0);
    await first.release();
    await first.setSetting("stick-origin","relative");
    await first.setSetting("trigger-drag","on");
    await first.setSetting("stick-tick","on");
    await first.press("stick.left.press");
    await waitFor(()=>input().buttons[10]===1);
    await first.release();
    await waitFor(()=>input().buttons[10]===0);
    await first.press("trigger.right");
    const hold=first.touches.get("trigger.right");
    hold.point[1]+=40;await first.touch("touchMove");
    await waitFor(()=>input().buttons[7]>.05 && input().buttons[7]<.95);
    await first.release();
    await waitFor(()=>input().buttons[7]===0);
    await first.hold("face.south", 1100);
    await waitFor(() => game.inputs.get(a.playerId)?.buttons[0] === 0);
    const screenshot = path.join(profile, "phone.png");
    await first.screenshot(screenshot);
    assert.equal((await readFile(screenshot)).subarray(1, 4).toString(), "PNG");
    await rm(screenshot);

    const events = [];
    game.host.on("event", frame => events.push(frame));
    for (const [phone, seat] of [[first, a], [second, b]]) {
      game.host.setView(seat.playerId, surface({ id: "custom-input-test", root: column([
        lcd({ id: "secret", size: 90, title: "Private card", text: "Only this phone", secret: true }),
        row([canvas({ id: "paper" }), keyboard({ id: "digits", charset: "digits" })]),
      ]) }));
      await phone.rotate("portrait");
      await waitFor(async () => (await phone.controls()).some(c => c.id === "char:1"));
      assert.ok((await phone.controls()).some(c => c.id === "secret" && c.kind === "reveal"));
      await phone.tap("paper");
      await waitFor(() => events.some(e => e.playerId === seat.playerId && e.event === "stroke" && e.payload.points.length));
      await phone.tap("char:1");
      await phone.tap("enter:");
      await waitFor(() => events.some(e => e.playerId === seat.playerId && e.event === "submit" && e.payload.text === "1"));
    }

    for (const mode of ["wheel", "flight"]) for (const turn of [90, -90]) {
      const phone = await driver.openPhone(game.joinURL, { name: "Player", mode, turn, deviceScaleFactor: turn === -90 ? 2 : 1 });
      const seat = await phone.ready();
      assert.equal((await phone.snapshot()).mode, mode);
      for (const orientation of ["portrait", "landscape"]) {
        await phone.rotate(orientation);
        if (mode === "wheel") {
          for (const value of [1,.75,.5,.25,.1,0]) {
            await phone.slide("trigger.right",value);
            await waitFor(() => Math.abs(game.inputs.get(seat.playerId)?.buttons[7]-value)<.015, {message: "pedal at "+value});
          }
        } else {
          await phone.press("face.south");
          await waitFor(() => game.inputs.get(seat.playerId)?.buttons[0] > .5);
        }
        await phone.release();
        if(mode === "flight"){
          await phone.setSetting("flight-trigger","on");
          await phone.slide("throttle",.75);
          await waitFor(()=>Math.abs(game.inputs.get(seat.playerId)?.buttons[7]-.75)<.015);
          await phone.release();
          await phone.setSetting("flight-trigger","off");
          await waitFor(()=>game.inputs.get(seat.playerId)?.buttons[7]===0);
          assert.ok(Math.abs(game.inputs.get(seat.playerId)?.axes[3]+.75)<.015);
        }
        await phone.stick(.75, mode === "wheel" ? 0 : -.5);
        await waitFor(() => game.inputs.get(seat.playerId)?.axes[0] > .65);
        await phone.release();
        await waitFor(() => game.inputs.get(seat.playerId)?.axes[0] === 0);
      }
      assert.deepEqual(phone.errors(), []);
      await phone.close();
    }
    const badURL = new URL(game.joinURL);
    const params = new URLSearchParams(badURL.hash.slice(1));
    params.set("token", "x".repeat(48)); badURL.hash = params.toString();
    const bad = await driver.openPhone(badURL, { name: "Player" });
    let readyError;
    try { await bad.ready(); } catch (error) { readyError = error; }
    assert.ok(readyError, "readiness rejects an invalid invitation");
    const displayed = await bad.evaluate("document.getElementById('join-message').textContent");
    assert.equal(readyError.message, displayed, "readiness keeps the error shown by the page");
    await bad.close();
    assert.deepEqual(first.errors(), []);
    assert.deepEqual(second.errors(), []);

    // A different query forces navigation; a fragment-only join keeps the existing test page.
    const normalURL = new URL(game.joinURL); normalURL.searchParams.set("normal", "1");
    await first.send("Page.navigate", { url: normalURL.href });
    await waitFor(() => first.evaluate("document.getElementById('entry')?.hidden && typeof window.controllerPlusTest === 'undefined' && typeof window.__drawnForTest === 'undefined'"), { message: "Normal controller page must expose no test hooks" });
    throw new Error("intentional assertion failure to prove cleanup");
  }), /intentional assertion failure to prove cleanup/);
  await assert.rejects(access(profile), { code: "ENOENT" }, "the thrown test removed its profile and captures");
  assert.throws(() => process.kill(pid, 0), { code: "ESRCH" }, "the thrown test killed Chrome");

  // Run these after the first driver closes: never launch two headless Chromes at once.
  for (const mode of ["exit", "throw", "signal"]) {
    const moduleURL = new URL("../testing/index.mjs", import.meta.url).href;
    const source = `
      import { launchControllerTest } from ${JSON.stringify(moduleURL)};
      const driver = await launchControllerTest();
      process.stdout.write(JSON.stringify({ profile: driver.profilePath, pid: driver.processId }) + '\\n', () => {
        ${mode === "exit" ? "process.exit(0);" : mode === "throw" ? "setImmediate(() => { throw new Error('intentional uncaught test failure'); });" : "process.kill(process.pid, 'SIGTERM');"}
      });`;
    const child = spawn(process.execPath, ["--input-type=module", "-e", source], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "", stderr = "";
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    const result = await new Promise((resolve, reject) => { child.once("error", reject); child.once("close", (code, signal) => resolve({ code, signal })); });
    assert.equal(result.code, mode === "exit" ? 0 : mode === "throw" ? 1 : 143, stderr);
    const record = JSON.parse(stdout.trim());
    await assert.rejects(access(record.profile), { code: "ENOENT" }, `${mode} removed the profile`);
    await waitFor(() => { try { process.kill(record.pid, 0); return false; } catch (error) { return error.code === "ESRCH"; } }, { message: `${mode} killed Chrome` });
  }
});
