import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { WebSocket } from "ws";
import { ControllerHost } from "../adapters/node-host.mjs";

// This runs the package's real WebGL bridge (ControllerPlus.jslib) in Node against a real ControllerHost.
// It is a harness for the JavaScript side only: it is not a Unity WebGL player, and the C# half that
// calls these functions is not exercised here (the Editor smoke test covers the native C# path).
async function loadBridge() {
  const source = await readFile(new URL("../integrations/unity/Plugins/WebGL/ControllerPlus.jslib", import.meta.url), "utf8");
  const library = {}, strings = new Map(), posted = [];
  const sandbox = {
    LibraryManager: { library }, mergeInto: (target, extra) => Object.assign(target, extra),
    UTF8ToString: pointer => strings.get(pointer), TextEncoder, WebSocket,
    SendMessage: (object, method, value) => posted.push({ object, method, value }),
  };
  vm.runInNewContext(source, sandbox);
  // Emscripten gives each $name its own scope; the harness provides the shared table.
  sandbox.ControllerPlusSockets = library.$ControllerPlusSockets;
  let next = 1;
  const pointer = text => { const p = next++; strings.set(p, text); return p; };
  return { library, posted, pointer };
}

test("the WebGL bridge connects to a real host, forwards frames to SendMessage, sends, and closes", async t => {
  const server = http.createServer();
  // Local test ports for this lane: 49092 to 49098. Override with CONTROLLER_PLUS_TEST_PORT.
  const first = Number(process.env.CONTROLLER_PLUS_TEST_PORT || 49092);
  let bound = false;
  for (let port = first; port < first + 7 && !bound; port++) {
    try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", () => { server.off("error", reject); resolve(); }); }); bound = true; }
    catch (error) { if (error.code !== "EADDRINUSE") throw error; }
  }
  assert(bound, "no free test port");
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, maxPlayers: 4 });
  t.after(async () => { await host.close(); await new Promise(r => server.close(r)); });
  const { library, posted, pointer } = await loadBridge();
  const credentials = host.credentials();
  const hello = JSON.stringify({ v: 1, type: "hello", role: "host", room: credentials.room, token: credentials.hostToken, features: [] });
  const id = library.ControllerPlusConnect(pointer(credentials.endpoint), pointer("Hub"), pointer(hello));
  assert(id > 0);
  const waitFor = async (check, what) => { for (let i = 0; i < 200; i++) { const v = check(); if (v) return v; await new Promise(r => setTimeout(r, 25)); } throw new Error("Timed out: " + what); };
  const welcome = await waitFor(() => posted.find(p => p.method === "WebGLMessage" && p.value.startsWith(id + "|") && p.value.includes('"welcome"')), "welcome");
  assert.equal(welcome.object, "Hub");
  assert.equal(JSON.parse(welcome.value.slice(welcome.value.indexOf("|") + 1)).v, 1);
  // A frame the bridge sends reaches the host as a command: removing an unknown seat is accepted silently.
  const command = '{"v":1,"type":"command","command":"remove","payload":{"playerId":"p9"}}';
  assert.equal(library.ControllerPlusSend(id, pointer(command), 1), 1);
  assert.equal(library.ControllerPlusSend(999, pointer(command), 0), 0, "an unknown socket id is refused");
  assert.equal(library.ControllerPlusSend(id, pointer("x".repeat(16385)), 0), 0, "an oversize frame is refused");
  library.ControllerPlusClose(id);
  const before = posted.length;
  await new Promise(r => setTimeout(r, 150));
  assert.equal(posted.length, before, "nothing is posted after Close");
  assert.equal(library.ControllerPlusSend(id, pointer(command), 0), 0, "a closed socket id is refused");
});

test("the WebGL bridge reports a refused host with WebGLClosed and returns 0 for an invalid endpoint", async () => {
  const { library, posted, pointer } = await loadBridge();
  assert.equal(library.ControllerPlusConnect(pointer("not a url"), pointer("Hub"), pointer("{}")), 0);
  const id = library.ControllerPlusConnect(pointer("ws://127.0.0.1:49099/ws"), pointer("Hub"), pointer("{}"));
  assert(id > 0);
  const closed = await new Promise(resolve => { const timer = setInterval(() => { const p = posted.find(m => m.method === "WebGLClosed"); if (p) { clearInterval(timer); resolve(p); } }, 25); setTimeout(() => { clearInterval(timer); resolve(null); }, 5000); });
  assert.equal(closed?.value, String(id));
});
