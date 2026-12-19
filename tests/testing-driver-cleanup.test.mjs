import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { ControllerTestDriver } from "../testing/index.mjs";

test("driver close releases browser pipes inherited by detached helpers", {
  timeout: 5000, skip: process.platform === "win32" && "Driver cleanup uses POSIX process groups",
}, async () => {
  // Crash reporters can outlive Chrome with its stderr still open. Reproduce that
  // process relationship without starting a browser or waiting for a real crash.
  const source = `
    const { spawn } = require("node:child_process");
    const helper = spawn(process.execPath, ["-e", "setTimeout(() => {}, 30000)"], {
      detached: true, stdio: ["ignore", "ignore", 2]
    });
    process.stdout.write(String(helper.pid));
    helper.unref();
  `;
  const child = spawn(process.execPath, ["-e", source], { detached: true, stdio: ["ignore", "pipe", "pipe"] });
  let output = "";
  child.stdout.on("data", chunk => { output += chunk; });
  const closed = once(child, "close");
  await once(child, "exit");
  const helper = Number(output);
  assert.ok(helper > 0);
  try {
    const driver = new ControllerTestDriver({});
    driver.child = child;
    await driver.close();
    assert.ok(child.stderr.destroyed, "the helper cannot keep the runner's pipe open");
    await closed;
  } finally {
    try { process.kill(-helper, "SIGKILL"); } catch (error) { if (error.code !== "ESRCH") throw error; }
    child.stderr.destroy();
    await closed;
  }
});
