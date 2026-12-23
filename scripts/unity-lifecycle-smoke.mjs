#!/usr/bin/env node
// Unity Editor lifecycle test: a real Unity Editor in Play mode (batchmode) against the hosted relay's own code (private/server/relay.mjs),
// with a TCP stall proxy in front of the game's WebSocket and an HTTP front in front of room creation. It proves that
//   1. tearing down a room never stalls a frame, even when the outbound socket cannot drain, and the end reaches the right room only;
//   2. a late create answer never takes over a connection the game made itself, and a room nobody owns is ended;
//   3. odd, oversized or unsafe relay answers fail the lobby cleanly without leaking the answer into logs or a QR code;
//   4. phones keep their seats and controls while the game reads nothing for seconds, as in a scene load.
//
//   node scripts/unity-lifecycle-smoke.mjs --unity "<Unity.app>/Contents/MacOS/Unity" --relay /path/to/relay.mjs [--work DIR] [--port 49250]
//        [--inputsystem-version V]
//
// Ports N (relay), N+1 (HTTP front) and N+2 (WebSocket stall proxy) on 127.0.0.1. Maintainer QA: it needs the private relay source.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { WebSocket } from "ws";
import { fileURLToPath } from "node:url";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const relayFile = option("--relay", "CONTROLLER_PLUS_PRIVATE_RELAY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-lifecycle"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49250);
const inputSystemVersion = option("--inputsystem-version", "CONTROLLER_PLUS_INPUT_SYSTEM_VERSION") || "1.7.0";
const rootOverride = option("--source");
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }
if (!relayFile || !fs.existsSync(relayFile)) { console.error("Pass --relay with the path to the hosted relay's relay.mjs (maintainer QA)."); process.exit(2); }
const source = rootOverride ? path.resolve(rootOverride) : root;

const project = path.join(work, "project"), logs = path.join(work, "logs");
const smokeLog = path.join(logs, "lifecycle.jsonl"), editorLog = path.join(logs, "editor.log");
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const events = () => { try { return fs.readFileSync(smokeLog, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const mark = () => events().length;
const after = (since, pred) => events().slice(since).find(pred);
async function until(check, ms, what) {
  const end = Date.now() + ms;
  for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error("Timed out waiting for " + what); await sleep(40); }
}
async function check(name, fn) { try { record(name, true, (await fn()) || ""); } catch (error) { record(name, false, error.message); } finally { proxy?.stall(false); front && (front.rewrite = null); } }

async function unityCommand(command, timeout = 15000) {
  const m = mark();
  const file = smokeLog + ".cmd";
  fs.writeFileSync(file + ".tmp", JSON.stringify(command) + "\n"); fs.renameSync(file + ".tmp", file);
  return until(() => after(m, e => e.ev === "result" && e.cmd === command.cmd && e.name === (command.name || "Lobby")), timeout, "result of " + command.cmd);
}

// Room creation goes through this front: it can delay, refuse, answer by hand or rewrite the relay's answer, and it records host tokens.
function startFront(listenPort, targetPort) {
  const state = { tokens: new Set(), creates: 0, queue: [], delay: 0, rewrite: null, requests: [], made: [], close() { server.closeAllConnections?.(); return new Promise(r => server.close(r)); } };
  const server = http.createServer((req, res) => {
    const chunks = []; req.on("data", c => chunks.push(c));
    req.on("end", async () => {
      state.requests.push(req.method + " " + req.url);
      if (req.method === "POST" && req.url === "/relay/api/rooms") {
        state.creates++;
        if (state.delay) { const ms = state.delay; state.delay = 0; await sleep(ms); }
        const manual = state.queue.shift();
        if (manual) { const body = manual.raw ?? JSON.stringify(manual.body ?? { error: "failed" }); res.writeHead(manual.status, { "Content-Type": "application/json", ...(manual.headers || {}) }); return res.end(body); }
      }
      const up = http.request({ host: "127.0.0.1", port: targetPort, method: req.method, path: req.url, headers: req.headers }, answer => {
        const parts = []; answer.on("data", c => parts.push(c));
        answer.on("end", () => {
          let body = Buffer.concat(parts);
          if (req.method === "POST" && answer.statusCode === 201) {
            try {
              const made = JSON.parse(body.toString()); state.tokens.add(made.hostToken); state.made.push({ endpoint: made.endpoint, room: made.room, hostToken: made.hostToken });
              if (state.rewrite) { const change = state.rewrite; state.rewrite = null; body = Buffer.from(JSON.stringify(change(made))); }
            } catch {}
          }
          const headers = { ...answer.headers, "content-length": body.length }; delete headers["transfer-encoding"];
          res.writeHead(answer.statusCode, headers); res.end(body);
        });
      });
      up.on("error", () => { res.writeHead(502); res.end(); });
      up.end(Buffer.concat(chunks));
    });
  });
  return new Promise(resolve => server.listen(listenPort, "127.0.0.1", () => resolve(state)));
}

// A TCP pass-through for the game's WebSocket. stall(true) stops reading what Unity sends, so its socket buffers fill and its writes stay outstanding.
function startStallProxy(listenPort, targetPort) {
  const sockets = new Set(); const state = { stalled: false, fromUnity: 0, opened: 0, closed: 0 };
  const server = net.createServer(client => {
    state.opened++;
    const upstream = net.connect(targetPort, "127.0.0.1");
    for (const s of [client, upstream]) { sockets.add(s); s.on("close", () => { sockets.delete(s); }); s.on("error", () => {}); }
    client.on("close", () => { state.closed++; upstream.destroy(); });
    upstream.on("close", () => client.destroy());
    client.on("data", d => { state.fromUnity += d.length; upstream.write(d); });
    upstream.pipe(client);
    if (state.stalled) client.pause();
    client.stallable = true; sockets.add(client);
  });
  state.stall = on => { state.stalled = on; for (const s of sockets) if (s.stallable) on ? s.pause() : s.resume(); };
  state.close = () => { for (const s of sockets) s.destroy(); return new Promise(r => server.close(r)); };
  return new Promise(resolve => server.listen(listenPort, "127.0.0.1", () => resolve(state)));
}

// Unity's own ESTABLISHED sockets to the proxy port (the Editor's process only).
function unitySockets(proxyPort, pid) {
  const r = spawnSync("lsof", ["-nP", "-a", "-p", String(pid), "-iTCP"], { encoding: "utf8" });
  return r.stdout.split("\n").filter(l => /ESTABLISHED/.test(l) && l.includes("->127.0.0.1:" + proxyPort)).length;
}

let relay, front, proxy, editor, exited = false;
const relayErrors = [];
const created = []; // every room made during the run: { endpoint, room, hostToken }
// Ends a room from Node as its game would (a host hello, then the end command), for rooms the test itself leaves behind on purpose.
function endRoomFromNode(c) {
  return new Promise(resolve => {
    const ws = new WebSocket(c.endpoint.replace(`:${port + 2}/`, `:${port}/`));
    const done = () => { try { ws.close(); } catch {} resolve(); };
    ws.on("open", () => ws.send(JSON.stringify({ v: 1, type: "hello", role: "host", room: c.room, token: c.hostToken, features: [] })));
    ws.on("message", raw => { const f = JSON.parse(raw); if (f.type === "welcome") { ws.send(JSON.stringify({ v: 1, type: "command", command: "end" })); setTimeout(done, 200); } else if (f.type === "error") done(); });
    ws.on("error", done); ws.on("close", done); setTimeout(done, 3000);
  });
}
const health = async () => (await fetch(`http://127.0.0.1:${port}/relay/health`)).json();
const rooms = async () => (await health()).rooms;
async function createExternal() {
  const r = await fetch(`http://127.0.0.1:${port}/relay/api/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: { id: "external", name: "External" } }) });
  const made = await r.json();
  const external = { ...made, endpoint: made.endpoint.replace(`:${port + 2}/`, `:${port}/`) };
  created.push(external); return external;
}
async function cleanup() {
  try { fs.writeFileSync(smokeLog + ".quit", ""); } catch {}
  if (editor && !exited) {
    for (let i = 0; i < 150 && !exited; i++) await sleep(100);
    if (!exited) { editor.kill("SIGTERM"); for (let i = 0; i < 100 && !exited; i++) await sleep(100); }
    if (!exited) editor.kill("SIGKILL");
  }
  try { await front?.close(); } catch {}
  try { await proxy?.close(); } catch {}
  try { await relay?.close?.(); } catch {}
}
const gaps = async () => unityCommand({ cmd: "gaps" });
const LIMIT_MS = 150;

try {
  fs.mkdirSync(logs, { recursive: true });
  for (const f of [smokeLog, smokeLog + ".quit", smokeLog + ".cmd"]) fs.rmSync(f, { force: true });
  if (!fs.existsSync(path.join(project, "ProjectSettings", "ProjectSettings.asset"))) {
    fs.rmSync(project, { recursive: true, force: true });
    console.log("Creating the Unity project (the first run takes a while)...");
    const r = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-createProject", project, "-logFile", path.join(logs, "create.log")], { timeout: 600000, stdio: "ignore" });
    if (r.status !== 0) throw new Error(`Unity could not create a project (exit ${r.status}); see ${path.join(logs, "create.log")}`);
  }
  const settingsFile = path.join(project, "ProjectSettings", "ProjectSettings.asset");
  fs.writeFileSync(settingsFile, fs.readFileSync(settingsFile, "utf8").replace(/activeInputHandler: \d/, "activeInputHandler: 1"));
  const pkg = path.join(work, "packages", "plus.controller.input");
  fs.rmSync(pkg, { recursive: true, force: true });
  fs.cpSync(path.join(source, "integrations", "unity"), pkg, { recursive: true, filter: s => !s.includes("Tests~") });
  fs.rmSync(path.join(project, "Assets", "Scripts"), { recursive: true, force: true });
  fs.rmSync(path.join(project, "Assets", "Editor"), { recursive: true, force: true });
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "LifecycleFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
  const manifestFile = path.join(project, "Packages", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.dependencies["plus.controller.input"] = "file:" + pkg;
  manifest.dependencies["com.unity.inputsystem"] = inputSystemVersion;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  const { createRelay } = await import(relayFile);
  relay = await createRelay({ port, basePath: "/relay", openCreation: true, origin: `http://127.0.0.1:${port + 2}`, onError: e => relayErrors.push(e.code + ": " + String(e.message).slice(0, 100)) });
  await relay.listen();
  front = await startFront(port + 1, port);
  proxy = await startStallProxy(port + 2, port);
  const relayForUnity = `http://127.0.0.1:${port + 1}`;

  editor = spawn(unity, ["-batchmode", "-nographics", "-projectPath", project, "-executeMethod", "ControllerPlusLifecycleEntry.Run", "-logFile", editorLog],
    { env: { ...process.env, CONTROLLER_PLUS_SMOKE_LOG: smokeLog }, stdio: "ignore" });
  editor.on("exit", () => { exited = true; });
  console.log("Unity started; compiling the package and entering Play mode...");
  await check("Unity compiles the package and enters Play mode", async () => {
    const start = await until(() => events().find(e => e.ev === "start") || (exited && { exited: true }), 900000, "Play mode");
    if (start.exited) throw new Error("Unity exited before Play mode; see " + editorLog);
    return `Unity ${start.unity}`;
  });
  if (!events().find(e => e.ev === "start")) throw new Error("Unity never reached Play mode: " + editorLog);
  const open = (name, id = "lifecycle", extra = {}) => unityCommand({ cmd: "open", name, id, gameName: "Lifecycle test", max: 4, relay: relayForUnity, ...extra });
  const ready = name => until(async () => (await unityCommand({ cmd: "state", name })).ready, 15000, name + " to be ready");
  const base = await rooms();
  // Ends every room this run made and checks the relay is back to where it started, so each check counts from a clean relay.
  const settle = async () => {
    for (const c of [...front.made, ...created]) await endRoomFromNode(c);
    await until(async () => (await rooms()) === base, 8000, `the relay to hold ${base} rooms (it holds ${await rooms()})`);
  };

  await check("Unity reaches the hosted relay's code over the front, opens a room and connects through the stall proxy", async () => {
    await unityCommand({ cmd: "make", name: "Warm" });
    await open("Warm");
    await ready("Warm");
    if (await rooms() !== base + 1) throw new Error("rooms " + await rooms());
    await unityCommand({ cmd: "close", name: "Warm" });
    await until(async () => (await rooms()) === base, 8000, "Warm's room to end");
    const g = await gaps();
    return `room opened and closed; relay rooms ${base}; largest frame gap so far ${g.maxGapMs} ms over ${g.frames} frames`;
  });

  await check("four phones keep their seats and controls while the game is busy for three seconds", async () => {
    await unityCommand({ cmd: "make", name: "Load" });
    await open("Load"); await ready("Load");
    const { joinURL } = await unityCommand({ cmd: "state", name: "Load" });
    const phones = [];
    let moving;
    try {
      for (let n = 1; n <= 4; n++) { const phone = Session.fromQR(joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false, name: "Phone " + n }); phones.push(phone); await phone.connect(); }
      await until(() => events().filter(e => e.ev === "joined" && e.name === "Load").length === 4, 10000, "four phones");
      const m = mark();
      let step = 0;
      moving = setInterval(() => { step++; for (const phone of phones) { const input = NEUTRAL(); input.axes[0] = Math.sin(step / 9) * 0.9; phone.input(input); } }, 16);
      await sleep(500);
      const sent = step;
      await unityCommand({ cmd: "block", name: "Load", frames: 3000 }, 30000);
      const during = step - sent;
      clearInterval(moving);
      const last = NEUTRAL(); last.axes[0] = 0.5;
      for (const phone of phones) phone.input(last, true);
      await sleep(600);
      const { sticks } = await unityCommand({ cmd: "sticks", name: "Load" });
      const dropped = events().slice(m).filter(e => e.name === "Load" && (e.ev === "left" || e.ev === "connection"));
      if (dropped.length) throw new Error(`the phones were thrown out: ${dropped.map(e => e.ev + (e.id ? " " + e.id : " " + e.connected)).join(", ")} (${during * 4} samples were sent meanwhile)`);
      if (sticks.split(" ").filter(s => s.endsWith("=0.5")).length !== 4) throw new Error("sticks read " + sticks);
      return `${during * 4} samples sent while the game was busy; sticks read ${sticks}`;
    } finally {
      clearInterval(moving); for (const phone of phones) phone.close();
      await unityCommand({ cmd: "destroy", name: "Load" }); await settle().catch(() => {});
    }
  });
  if (args.includes("--busy")) throw Object.assign(new Error("busy"), { quiet: true });

  // 1. Teardown under a stalled outbound drain.
  async function stalledLobby(name) {
    await unityCommand({ cmd: "make", name });
    await settle();
    await open(name); await ready(name);
    const startBytes = proxy.fromUnity;
    proxy.stall(true);
    await unityCommand({ cmd: "flood", name, count: 4, frames: 20000 });
    // The proxy stops reading: Unity's writes pile up in its socket buffers until one write stays outstanding.
    let last = -1, same = 0;
    await until(async () => { same = proxy.fromUnity === last ? same + 1 : 0; last = proxy.fromUnity; return same > 25 && (await unityCommand({ cmd: "state", name })).sending; }, 25000, "a write to stay outstanding");
    const s = await unityCommand({ cmd: "state", name });
    if (!s.sending) throw new Error("the test did not stall a write: no write is outstanding");
    return proxy.fromUnity - startBytes;
  }
  await check("destroying a lobby whose socket cannot drain does not stall a frame, and the room ends once the drain resumes", async () => {
    const sent = await stalledLobby("Stall1");
    await sleep(300); await gaps();
    await unityCommand({ cmd: "destroy", name: "Stall1" });
    await sleep(400);
    const g = await gaps();
    if (g.maxGapMs > LIMIT_MS) throw new Error(`a frame took ${g.maxGapMs} ms`);
    await sleep(300);
    const buffered0 = proxy.fromUnity, t0 = Date.now();
    proxy.stall(false);
    await until(async () => (await rooms()) === base, 15000, "the relay to end the room after the drain resumed").catch(async e => { throw new Error(`${e.message}: ${proxy.fromUnity - buffered0} bytes drained after resume in ${Date.now() - t0} ms; relay errors ${JSON.stringify(relayErrors)}`); });
    const endedAfter = Date.now() - t0, drained = proxy.fromUnity - buffered0;
    await until(() => unitySockets(port + 2, editor.pid) === 0, 5000, "Unity's socket to be released");
    return `a write was outstanding; ${drained} bytes were buffered in the sockets and drained after the resume; the room ended ${endedAfter} ms after the resume; largest frame gap ${g.maxGapMs} ms; socket released`;
  });
  await check("a socket that never drains is abandoned in the background within a few seconds, with no frame stall", async () => {
    const sent = await stalledLobby("Stall2");
    await sleep(300); await gaps();
    const t0 = Date.now();
    await unityCommand({ cmd: "destroy", name: "Stall2" });
    const open0 = unitySockets(port + 2, editor.pid);
    await until(() => unitySockets(port + 2, editor.pid) === 0, 6000, "Unity to release the stuck socket");
    const waited = Date.now() - t0;
    const g = await gaps();
    proxy.stall(false);
    if (g.maxGapMs > LIMIT_MS) throw new Error(`a frame took ${g.maxGapMs} ms`);
    // The hosted relay keeps a room whose game vanished until it expires; end it so the next check counts cleanly.
    const left = await rooms();
    return `a write was outstanding; ${open0} socket(s) open at destroy, released after ${waited} ms; largest frame gap ${g.maxGapMs} ms; ${left - base} room left to expire on the relay`;
  });
  const leftover = (await rooms()) - base;
  await settle().catch(() => {});
  await check("replacing a lobby room by the game's own Connect while its socket cannot drain does not stall, ends only the old room and keeps the new connection", async () => {
    await stalledLobby("Stall3");
    const external = await createExternal();
    const before = (await rooms()) - 1; // what remains once the lobby's room has ended
    await sleep(300); await gaps();
    const m = mark();
    await unityCommand({ cmd: "direct", name: "Stall3", endpoint: external.endpoint, room: external.room, token: external.hostToken });
    await sleep(400);
    const g = await gaps();
    if (g.maxGapMs > LIMIT_MS) throw new Error(`a frame took ${g.maxGapMs} ms`);
    const closed = await until(() => after(m, e => e.ev === "closed" && e.name === "Stall3"), 5000, "RoomClosed(replaced)");
    proxy.stall(false);
    await until(() => after(m, e => e.ev === "connection" && e.name === "Stall3" && e.connected), 8000, "the new connection");
    await until(async () => (await rooms()) === before, 15000, "the old room to end after the drain resumed").catch(async e => { throw new Error(e.message + `: the relay holds ${await rooms()}, wanted ${before}`); });
    await sleep(800);
    if (await rooms() !== before) throw new Error("the new room was ended too: " + await rooms());
    await unityCommand({ cmd: "direct-close", name: "Stall3" });
    await unityCommand({ cmd: "destroy", name: "Stall3" });
    return `reason ${closed.reason}; largest frame gap ${g.maxGapMs} ms; the external room is still open`;
  });

  if (args.includes("--quick")) throw Object.assign(new Error("quick"), { quiet: true });
  // 2. A late create answer.
  await settle();
  await check("a late create answer does not take over the connection the game opened meanwhile; the new room is ended", async () => {
    const external = await createExternal();
    const before = await rooms();
    await unityCommand({ cmd: "make", name: "Race" });
    front.delay = 1500;
    const m = mark();
    await open("Race", "race");
    await unityCommand({ cmd: "direct", name: "Race", endpoint: external.endpoint, room: external.room, token: external.hostToken });
    await until(() => after(m, e => e.ev === "connection" && e.name === "Race" && e.connected), 8000, "the game's own connection");
    const failed = await until(() => after(m, e => e.ev === "failed" && e.name === "Race"), 8000, "RoomFailed");
    const s = await unityCommand({ cmd: "state", name: "Race" });
    if (s.state !== "Failed" || s.qr !== 0 || s.joinURL !== "") throw new Error("lobby state " + JSON.stringify(s));
    await until(async () => (await rooms()) === before, 8000, "the unused room to end");
    await sleep(800);
    if (await rooms() !== before) throw new Error("rooms " + await rooms() + ", wanted " + before);
    if (after(m, e => e.ev === "connection" && e.name === "Race" && !e.connected)) throw new Error("the game's connection dropped");
    if (!s.connected) throw new Error("the game's connection is gone");
    await unityCommand({ cmd: "direct-close", name: "Race" });
    return failed.message;
  });
  await settle();
  await check("two lobbies on one GameObject: the second cannot open while the first has a request out", async () => {
    await unityCommand({ cmd: "make", name: "Twin" });
    await unityCommand({ cmd: "make-twin", name: "Twin" });
    front.delay = 1000; const c0 = front.creates;
    const a = await open("Twin", "twin");
    const b = await unityCommand({ cmd: "open", name: "Twin2", id: "twin", gameName: "Lifecycle test", max: 4, relay: relayForUnity });
    if (!a.ok || b.ok) throw new Error(`first ${a.ok}, second ${b.ok}`);
    await ready("Twin");
    if (front.creates - c0 !== 1) throw new Error("creates " + (front.creates - c0));
    await unityCommand({ cmd: "close", name: "Twin" });
    await until(async () => (await rooms()) === base, 8000, "Twin's room to end");
    return "one create, one room";
  });
  await settle();
  await check("CloseRoom while the create request is out stays Closing until the answer comes, then ends the room it made", async () => {
    await unityCommand({ cmd: "make", name: "Mid" });
    front.delay = 1500;
    const m = mark();
    await open("Mid", "mid");
    await sleep(300);
    const r = await unityCommand({ cmd: "close", name: "Mid" });
    if (r.state !== "Closing") throw new Error("state " + r.state);
    await sleep(700);
    if (after(m, e => e.ev === "closed" && e.name === "Mid")) throw new Error("reported closed before the relay answered");
    const closed = await until(() => after(m, e => e.ev === "closed" && e.name === "Mid"), 10000, "RoomClosed");
    await until(async () => (await rooms()) === base, 8000, "the room the relay made to end");
    const s = await unityCommand({ cmd: "state", name: "Mid" });
    if (s.state !== "Idle") throw new Error("state " + s.state);
    return `closed after ${Math.round((closed.t - r.t) * 1000)} ms, once the room was ended; relay rooms ${await rooms()}`;
  });
  await check("destroying a lobby while the create request is out still ends the room the relay makes", async () => {
    await unityCommand({ cmd: "make", name: "Gone" });
    front.delay = 1200;
    await open("Gone", "gone");
    await sleep(300);
    await unityCommand({ cmd: "destroy", name: "Gone" });
    await until(async () => { const n = await rooms(); return n === base && front.creates > 0; }, 1500, "nothing").catch(() => {});
    await sleep(1500);
    await until(async () => (await rooms()) === base, 10000, "the room to be ended by the releaser");
    return "the unowned room was ended";
  });

  await settle();
  // 3. Answers a relay should never send, and requests Unity refuses to send.
  const MARK = "SECRET-BODY-MARKER-9f3c";
  async function failsWith(name, entry, expectRooms) {
    await unityCommand({ cmd: "make", name });
    front.queue.push(entry);
    const m = mark(), c0 = front.creates;
    await open(name, "odd");
    const failed = await until(() => after(m, e => e.ev === "failed" && e.name === name), 12000, "RoomFailed");
    const s = await unityCommand({ cmd: "state", name });
    if (s.state !== "Failed" || s.qr !== 0 || s.joinURL !== "" || s.ready) throw new Error("state " + JSON.stringify(s));
    if (front.creates - c0 !== 1) throw new Error("it asked " + (front.creates - c0) + " times");
    if (failed.message.includes(MARK) || s.status.includes(MARK)) throw new Error("the answer reached the player text");
    await unityCommand({ cmd: "destroy", name });
    return failed.message;
  }
  await check("a 201 that is not JSON fails once, with a plain message", async () => failsWith("OddText", { status: 201, raw: MARK + " <html>" }));
  await check("a 201 without the room fields fails once", async () => failsWith("OddEmpty", { status: 201, body: { room: "R1", note: MARK } }));
  await check("an oversized answer is dropped and fails once", async () => failsWith("OddBig", { status: 201, raw: JSON.stringify({ room: "R1", pad: MARK.repeat(30000) }) }));
  await check("an error answer with a hostile body shows only a fixed message", async () => failsWith("OddError", { status: 400, body: { error: MARK, message: MARK } }));
  await check("an answer whose join link carries the host token is refused, shows no QR, and its room is ended", async () => {
    front.rewrite = made => ({ ...made, joinURL: made.joinURL + "&leak=" + made.hostToken });
    const before = await rooms();
    await unityCommand({ cmd: "make", name: "OddLeak" });
    const m = mark();
    await open("OddLeak", "leak");
    const failed = await until(() => after(m, e => e.ev === "failed" && e.name === "OddLeak"), 12000, "RoomFailed");
    const s = await unityCommand({ cmd: "state", name: "OddLeak" });
    if (s.qr !== 0 || s.joinURL !== "" || s.state !== "Failed") throw new Error("state " + JSON.stringify(s));
    await until(async () => (await rooms()) === before, 8000, "the room to end");
    await unityCommand({ cmd: "destroy", name: "OddLeak" });
    return failed.message;
  });
  await check("a plain ws endpoint on a local http relay is fine, but one that points at a public host is refused and nothing connects", async () => {
    front.rewrite = made => ({ ...made, endpoint: "ws://example.invalid/relay/ws" });
    const before = await rooms();
    await unityCommand({ cmd: "make", name: "OddHost" });
    const m = mark();
    await open("OddHost", "host");
    const failed = await until(() => after(m, e => e.ev === "failed" && e.name === "OddHost"), 12000, "RoomFailed");
    if (after(m, e => e.ev === "connection" && e.name === "OddHost")) throw new Error("it connected");
    await unityCommand({ cmd: "destroy", name: "OddHost" });
    return failed.message + " (the room it made expires on the relay: " + ((await rooms()) - before) + ")";
  });
  const afterOdd = await rooms();
  await check("a public http relay is refused before any request; a local one is not", async () => {
    await unityCommand({ cmd: "make", name: "Pub" });
    const c0 = front.creates;
    for (const relay of ["http://example.com", "http://203.0.113.9:8080", "http://relay.example.org"]) {
      const r = await unityCommand({ cmd: "open", name: "Pub", id: "pub", gameName: "x", relay });
      if (r.ok || r.state !== "Idle") throw new Error("accepted " + relay);
    }
    if (front.creates !== c0) throw new Error("a request was made");
    return "3 public http origins refused";
  });
  await settle().catch(() => {});
  await check("a request Unity refuses to send fails the lobby at once (not wedged), and the lobby opens normally afterwards", async () => {
    // Plain http can be forbidden in a player (Allow downloads over HTTP), where SendWebRequest throws. The Editor lets it through, so try
    // origins that Unity's URL handling may refuse. Whatever happens, the lobby must end in Failed or reach the front, never stay stuck.
    await unityCommand({ cmd: "make", name: "Block" });
    const seen = [];
    for (const odd of ["http://localhost:0", "http://127.0.0.1:0", "http://[::1]:1"]) {
      const r = await unityCommand({ cmd: "open", name: "Block", id: "block", gameName: "x", relay: odd });
      const s1 = await unityCommand({ cmd: "state", name: "Block" });
      seen.push(`${odd}: ${r.ok ? "accepted" : "refused"}, ${s1.state}`);
      await unityCommand({ cmd: "close", name: "Block" });
      await until(async () => (await unityCommand({ cmd: "state", name: "Block" })).state === "Idle" || (await unityCommand({ cmd: "state", name: "Block" })).state === "Failed", 25000, "Block to settle");
      const s2 = await unityCommand({ cmd: "state", name: "Block" });
      if (s2.state === "Failed") await unityCommand({ cmd: "close", name: "Block" });
    }
    // Unity itself refuses this origin when the request is sent (InvalidOperationException), which is the synchronous failure the lobby must survive.
    if (!seen.some(t => t.startsWith("http://[::1]:1: refused, Failed"))) throw new Error("the synchronous send failure was not exercised: " + seen.join("; "));
    await open("Block", "block"); await ready("Block");
    await unityCommand({ cmd: "close", name: "Block" });
    await until(async () => (await rooms()) === base, 8000, "Block's room to end").catch(async e => { throw new Error(e.message + `: the relay holds ${await rooms()}, wanted ${base}; ${seen.join("; ")}`); });
    return seen.join("; ");
  });
  await check("no host token appears in the Editor log or the test log", async () => {
    const tokens = [...front.tokens].filter(Boolean);
    if (tokens.length < 3) throw new Error("only " + tokens.length + " tokens recorded");
    for (const f of [editorLog, smokeLog]) { const text = fs.readFileSync(f, "latin1"); for (const t of tokens) if (text.includes(t)) throw new Error("token found in " + f); }
    for (const r of front.requests) for (const t of tokens) if (r.includes(t)) throw new Error("token in a URL");
    const text = fs.readFileSync(editorLog, "latin1");
    if (text.includes(MARK)) throw new Error("a relay answer body reached the Editor log");
    return `${tokens.length} host tokens and a hostile answer marker searched in 2 logs`;
  });
  void afterOdd;
} catch (error) {
  if (!error.quiet) record("harness", false, error.message);
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "lifecycle-result.json"), JSON.stringify({ at: new Date().toISOString(), source, passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
