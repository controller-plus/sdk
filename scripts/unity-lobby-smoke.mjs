#!/usr/bin/env node
// Unity Editor test for ControllerPlusLobby: a real Unity Editor in Play mode (batchmode) opens rooms through the Room API
// of a local relay, shows/encodes the join QR, seats two protocol phones and tears everything down.
//
//   node scripts/unity-lobby-smoke.mjs --unity "<Unity.app>/Contents/MacOS/Unity" [--work DIR] [--port 49210]
//        [--inputsystem-version V | --inputsystem-tgz FILE] [--relay fixture|private]
//
// --relay fixture (default): scripts/unity-lobby-relay.mjs, a public in-memory Room API relay. Ports N (relay) and N+1 (a sniffing proxy
// Unity connects through; it can refuse or delay room creation and records each hostToken so the run can prove it never leaks). N+2 and
// N+3 are two more ways to the same relay, for rooms that open on the nearest of several. N+4 leaves its first connection hanging.
// --relay private: the hosted relay's own code, loaded from CONTROLLER_PLUS_PRIVATE_RELAY (path to relay.mjs). Maintainer QA only.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { PNG } from "pngjs";
import jsQR from "jsqr";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { startRoomRelay } from "./unity-lobby-relay.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-lobby"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49210);
const tgz = option("--inputsystem-tgz", "CONTROLLER_PLUS_INPUT_SYSTEM_TGZ");
const inputSystemVersion = option("--inputsystem-version", "CONTROLLER_PLUS_INPUT_SYSTEM_VERSION") || "1.7.0";
const relayKind = option("--relay") || "fixture";
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }

const project = path.join(work, "project"), logs = path.join(work, "logs");
const smokeLog = path.join(logs, "lobby.jsonl"), editorLog = path.join(logs, "editor.log");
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
async function check(name, fn) { try { record(name, true, (await fn()) || ""); } catch (error) { record(name, false, error.message); } }
function run(cmd, cmdArgs, timeoutMs) { return spawnSync(cmd, cmdArgs, { encoding: "utf8", timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] }).status; }

// Commands for the reporter inside Unity. Returns the "result" event it writes.
async function unityCommand(command, timeout = 15000) {
  const m = mark();
  const file = smokeLog + ".cmd";
  fs.writeFileSync(file + ".tmp", JSON.stringify(command) + "\n"); fs.renameSync(file + ".tmp", file);
  return until(() => after(m, e => e.ev === "result" && e.cmd === command.cmd && (e.name === (command.name || "Lobby"))), timeout, "result of " + command.cmd);
}
const lastState = name => events().filter(e => (e.ev === "result" || e.ev === "opened" || e.ev === "invitation") && e.name === name && e.lobby).pop();

// An HTTP front for the relay that Unity uses as its relay origin. It records host tokens (to prove they stay out of logs and
// files) and can refuse, delay or drop room creation. With a list it stands in for controller.plus, and healthDelay makes it a far one.
function startProxy(listenPort, targetPort, { healthDelay = 0 } = {}) {
  const state = { tokens: new Set(), creates: 0, refuse: [], delay: 0, down: false, requests: [], origins: [], list: null, healthDelay, origin: `http://127.0.0.1:${listenPort}` };
  state.checks = () => state.requests.filter(r => r === "GET /relay/health").length;
  const server = http.createServer((req, res) => {
    const chunks = []; req.on("data", c => chunks.push(c));
    req.on("end", async () => {
      state.requests.push(req.method + " " + req.url); state.origins.push(req.headers.origin || null);
      if (state.down) return req.socket.destroy();
      if (req.url === "/api/relays") { res.writeHead(state.list ? 200 : 404, { "Content-Type": "application/json" }); return res.end(JSON.stringify(state.list || {})); }
      if (req.url === "/relay/health") await sleep(state.healthDelay);
      if (req.method === "POST" && req.url === "/relay/api/rooms") {
        state.creates++;
        if (state.delay) { const ms = state.delay; state.delay = 0; await sleep(ms); }
        const refusal = state.refuse.shift();
        if (refusal) { res.writeHead(refusal.status, { "Content-Type": "application/json", ...(refusal.headers || {}) }); return res.end(JSON.stringify(refusal.body || { error: "failed" })); }
      }
      const up = http.request({ host: "127.0.0.1", port: targetPort, method: req.method, path: req.url, headers: req.headers }, answer => {
        const parts = []; answer.on("data", c => parts.push(c));
        answer.on("end", () => {
          const body = Buffer.concat(parts);
          if (req.method === "POST" && answer.statusCode === 201) try { state.tokens.add(JSON.parse(body.toString()).hostToken); } catch {}
          res.writeHead(answer.statusCode, answer.headers); res.end(body);
        });
      });
      up.on("error", () => { res.writeHead(502); res.end(); });
      up.end(Buffer.concat(chunks));
    });
  });
  return new Promise(resolve => server.listen(listenPort, "127.0.0.1", () => resolve(Object.assign(state, { server, close: () => { server.closeAllConnections?.(); return new Promise(r => server.close(r)); } }))));
}

const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
const held = (...indexes) => { const input = NEUTRAL(); for (const i of indexes) input.buttons[i] = 1; return input; };
let relay, proxy, far, twin, editor, exited = false;
const phones = [];
async function health() { const r = await fetch(`http://127.0.0.1:${port}/relay/health`); return r.json(); }
const rooms = async () => (await health()).rooms;
// Is this room still open on the relay? A second game socket with its host token is welcomed only by a live room.
async function roomAlive(roomId, hostToken) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/relay/ws`);
  return new Promise(resolve => {
    const done = value => { try { ws.close(); } catch {} resolve(value); };
    const timer = setTimeout(() => done(false), 4000);
    ws.on("error", () => { clearTimeout(timer); done(false); });
    ws.on("open", () => ws.send(JSON.stringify({ v: 1, type: "hello", role: "host", room: roomId, token: hostToken })));
    ws.on("message", raw => { const f = JSON.parse(raw.toString()); if (f.type === "welcome") { clearTimeout(timer); done(true); } else if (f.type === "error") { clearTimeout(timer); done(false); } });
  });
}
function decodeQr(file) {
  const png = PNG.sync.read(fs.readFileSync(file));
  const found = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return found ? found.data : null;
}
async function cleanup() {
  for (const p of phones) { try { p.close(); } catch {} }
  try { fs.writeFileSync(smokeLog + ".quit", ""); } catch {}
  if (editor && !exited) {
    for (let i = 0; i < 150 && !exited; i++) await sleep(100);
    if (!exited) { editor.kill("SIGTERM"); for (let i = 0; i < 100 && !exited; i++) await sleep(100); }
    if (!exited) editor.kill("SIGKILL");
  }
  for (const front of [proxy, far, twin]) try { await front?.close(); } catch {}
  try { await relay?.close(); } catch {}
}

try {
  fs.mkdirSync(logs, { recursive: true });
  for (const f of [smokeLog, smokeLog + ".quit", smokeLog + ".cmd"]) fs.rmSync(f, { force: true });

  // 1. A fresh project made by the Editor, the package and the fixture copied in.
  if (!fs.existsSync(path.join(project, "ProjectSettings", "ProjectSettings.asset"))) {
    fs.rmSync(project, { recursive: true, force: true });
    console.log("Creating the Unity project (the first run takes a while)...");
    const status = run(unity, ["-batchmode", "-nographics", "-quit", "-createProject", project, "-logFile", path.join(logs, "create.log")], 600000);
    if (status !== 0) throw new Error(`Unity could not create a project (exit ${status}); see ${path.join(logs, "create.log")}`);
  }
  const settingsFile = path.join(project, "ProjectSettings", "ProjectSettings.asset");
  fs.writeFileSync(settingsFile, fs.readFileSync(settingsFile, "utf8").replace(/activeInputHandler: \d/, "activeInputHandler: 1"));
  const pkg = path.join(work, "packages", "plus.controller.input");
  fs.rmSync(pkg, { recursive: true, force: true });
  fs.cpSync(path.join(root, "integrations", "unity"), pkg, { recursive: true, filter: s => !s.includes("Tests~") });
  fs.rmSync(path.join(project, "Assets", "Scripts"), { recursive: true, force: true });
  fs.rmSync(path.join(project, "Assets", "Editor"), { recursive: true, force: true });
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "LobbyFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
  const manifestFile = path.join(project, "Packages", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.dependencies["plus.controller.input"] = "file:" + pkg;
  manifest.dependencies["com.unity.inputsystem"] = tgz ? "file:" + path.resolve(tgz) : inputSystemVersion;
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  // 2. The relay and the front.
  if (relayKind === "private") {
    const file = process.env.CONTROLLER_PLUS_PRIVATE_RELAY;
    if (!file) throw new Error("--relay private needs CONTROLLER_PLUS_PRIVATE_RELAY=<path to relay.mjs>.");
    const { createRelay } = await import(file);
    const hosted = await createRelay({ port, basePath: "/relay", openCreation: true });
    await hosted.listen(); relay = hosted;
  } else relay = await startRoomRelay({ port });
  proxy = await startProxy(port + 1, port);
  const relayForUnity = `http://127.0.0.1:${port + 1}`;

  // 3. Unity Editor, batchmode, Play mode.
  editor = spawn(unity, ["-batchmode", "-nographics", "-projectPath", project, "-executeMethod", "ControllerPlusLobbyEntry.Run", "-logFile", editorLog],
    { env: { ...process.env, CONTROLLER_PLUS_SMOKE_LOG: smokeLog }, stdio: "ignore" });
  editor.on("exit", () => { exited = true; });
  console.log("Unity started; compiling the package and entering Play mode...");
  await check("Unity compiles the package and enters Play mode", async () => {
    const start = await until(() => events().find(e => e.ev === "start") || (exited && { exited: true }), 900000, "Play mode");
    if (start.exited) throw new Error("Unity exited before Play mode; see " + editorLog);
    return `Unity ${start.unity}, relay ${relayKind}`;
  });
  if (!events().find(e => e.ev === "start")) throw new Error("Unity never reached Play mode: " + editorLog);

  // Arguments that are wrong create nothing.
  await unityCommand({ cmd: "make", name: "Lobby" });
  await check("invalid arguments return false and send nothing", async () => {
    const before = proxy.creates;
    const bad = [{ id: "Bad Id", gameName: "x" }, { id: "ok", gameName: "" }, { id: "ok", gameName: "x", max: 0 }, { id: "ok", gameName: "x", max: 17 }, { id: "ok", gameName: "x", relay: "ftp://x" }, { id: "ok", gameName: "x", relay: "http://u:p@127.0.0.1:1" }, { id: "ok", gameName: "x", relay: "http://127.0.0.1:1/path" }];
    for (const b of bad) { const r = await unityCommand({ cmd: "open", name: "Lobby", ...b }); if (r.ok || r.state !== "Idle") throw new Error("accepted " + JSON.stringify(b)); }
    if (proxy.creates !== before || await rooms() !== 0) throw new Error("a request or room was made");
    return `${bad.length} refused`;
  });

  // Duplicate and overlapping calls, then a normal open.
  let first;
  await check("OpenRoom opens one room; duplicate calls share it and a different call is refused", async () => {
    proxy.delay = 700;
    const m = mark();
    const a = await unityCommand({ cmd: "open", name: "Lobby", id: "lobby-test", gameName: "Lobby Test", max: 4, relay: relayForUnity });
    const b = await unityCommand({ cmd: "open", name: "Lobby", id: "lobby-test", gameName: "Lobby Test", max: 4, relay: relayForUnity });
    const c = await unityCommand({ cmd: "open", name: "Lobby", id: "other", gameName: "Other", max: 4, relay: relayForUnity });
    if (!a.ok || !b.ok || c.ok || a.state !== "Opening") throw new Error(JSON.stringify([a.ok, b.ok, c.ok, a.state]));
    first = await until(() => after(m, e => e.ev === "opened" && e.name === "Lobby"), 15000, "RoomOpened");
    await until(async () => (await unityCommand({ cmd: "state" })).ready, 15000, "the host connection");
    const s = (await unityCommand({ cmd: "state" }));
    if (!s.ready || s.state !== "Open") throw new Error("not ready " + JSON.stringify(s));
    if (proxy.creates !== 1 || await rooms() !== 1) throw new Error(`creates ${proxy.creates}, rooms ${await rooms()}`);
    if (!/^[A-Z0-9]{6}$/.test(s.joinCode) || !s.joinURL.includes("room=")) throw new Error("no code/link: " + s.joinCode);
    first = s;
    return `code ${s.joinCode}, QR ${s.qr}px, one room`;
  });

  await check("the QR texture decodes to the room's public join link", async () => {
    const file = path.join(work, "qr.png");
    fs.rmSync(file, { force: true });
    await unityCommand({ cmd: "qr", name: "Lobby", path: file });
    const text = decodeQr(file);
    if (text !== first.joinURL + "&via=qr") throw new Error("decoded " + text);
    for (const t of proxy.tokens) if (text.includes(t)) throw new Error("the QR holds a host token");
    return `${fs.statSync(file).size} byte PNG, ${text.length} characters`;
  });

  // Two phones join through the link Unity reports.
  const A = Session.fromQR(first.joinURL, { ...phoneOptions, name: "Ann" });
  const B = Session.fromQR(first.joinURL, { ...phoneOptions, name: "Ben" });
  phones.push(A, B);
  await A.connect(); await B.connect();
  const idA = A.playerId, idB = B.playerId;
  const pad = id => events().filter(e => e.ev === "input" && e.id === id).pop();

  await check("two phones get distinct Gamepads and independent input", async () => {
    await until(() => events().filter(e => e.ev === "joined").length >= 2, 10000, "two joins");
    const s = await unityCommand({ cmd: "state" });
    if (s.phonePads !== 2) throw new Error("phone pads " + s.phonePads);
    const m = mark(); const input = NEUTRAL(); input.axes[0] = 1; A.input(input, true);
    await until(() => after(m, e => e.ev === "input" && e.id === idA && e.x > 0.9), 5000, "A's stick");
    if (after(m, e => e.ev === "input" && e.id === idB && e.x > 0)) throw new Error("B moved");
    A.input(NEUTRAL(), true);
    return `${idA} and ${idB}`;
  });

  await check("a private view and feedback reach only the phone they target", async () => {
    const seen = { A: [], B: [] };
    A.on("view", f => seen.A.push(f)); B.on("view", f => seen.B.push(f));
    const fb = { A: [], B: [] }; A.on("feedback", f => fb.A.push(f)); B.on("feedback", f => fb.B.push(f));
    const r = await unityCommand({ cmd: "view", name: "Lobby", playerId: idA, title: "ANN ONLY" });
    if (!r.ok) throw new Error("SetPrivateView returned false");
    await unityCommand({ cmd: "rumble", name: "Lobby", playerId: idB });
    await until(() => seen.A.some(f => f.view?.title === "ANN ONLY") && fb.B.length > 0, 5000, "the view for A and feedback for B");
    await sleep(300);
    if (seen.B.some(f => f.view?.title === "ANN ONLY") || fb.A.length) throw new Error("a frame reached the wrong phone");
    return "view -> A only, rumble -> B only";
  });

  // Rotation.
  await check("rotating the invitation replaces link and QR, clears the typed code, keeps seated phones, refuses the old link", async () => {
    const m = mark();
    const r = await unityCommand({ cmd: "rotate", name: "Lobby" });
    if (!r.ok) throw new Error("RotateInvitation false");
    const inv = await until(() => after(m, e => e.ev === "invitation" && e.name === "Lobby" && e.joinURL !== first.joinURL), 8000, "InvitationChanged");
    if (inv.joinCode !== "") throw new Error("code kept: " + inv.joinCode);
    const file = path.join(work, "qr2.png"); await unityCommand({ cmd: "qr", name: "Lobby", path: file });
    if (decodeQr(file) !== inv.joinURL + "&via=qr") throw new Error("QR did not follow the rotation");
    if (inv.qr !== first.qr) throw new Error("texture size changed");
    const old = Session.fromQR(first.joinURL, { ...phoneOptions, name: "Old" }); phones.push(old);
    const refused = await old.connect().then(() => false, () => true);
    const fresh = Session.fromQR(inv.joinURL, { ...phoneOptions, name: "Cy" }); phones.push(fresh);
    await fresh.connect();
    await until(() => events().filter(e => e.ev === "joined").length >= 3, 8000, "the new phone");
    if (!refused) throw new Error("the old link was accepted");
    if (!A.ready && A.socket?.readyState !== 1) throw new Error("A lost its seat");
    first = { ...first, joinURL: inv.joinURL, joinCode: "" };
    return "old link refused, new link joined, seated phones kept";
  });
  for (const t of [...proxy.tokens]) void t;

  // End of an owned room: real end command.
  await check("CloseRoom ends the room on the relay, removes Gamepads, texture and QR, and keeps the developer's own Gamepad", async () => {
    await unityCommand({ cmd: "addpad", name: "Lobby" });
    const m = mark();
    const r = await unityCommand({ cmd: "close", name: "Lobby" });
    const closed = await until(() => after(m, e => e.ev === "closed" && e.name === "Lobby"), 8000, "RoomClosed");
    await until(async () => (await rooms()) === 0, 5000, "the relay to end the room").catch(() => {});
    if (await rooms() !== 0) throw new Error("the relay still holds the room");
    const s = await unityCommand({ cmd: "state" });
    if (s.state !== "Idle" || s.qr !== 0 || s.joinURL !== "" || s.joinCode !== "" || s.ready) throw new Error("state " + JSON.stringify(s));
    if (s.phonePads !== 0 || !s.devPad) throw new Error(`phone pads ${s.phonePads}, developer pad ${s.devPad}`);
    return `reason ${closed.reason}; the developer's Gamepad is still added`;
  });
  await check("phones of the ended room are refused when they return", async () => {
    const back = Session.fromQR(first.joinURL, { ...phoneOptions, name: "Late" }); phones.push(back);
    const refused = await back.connect().then(() => false, () => true);
    if (!refused) throw new Error("joined an ended room");
    return "refused";
  });

  // Reopen, then destroy.
  let reopened;
  await check("OpenRoom works again after CloseRoom (a different room), and destroying the GameObject ends it", async () => {
    const m = mark();
    await unityCommand({ cmd: "open", name: "Lobby", id: "lobby-test", gameName: "Lobby Test", max: 2, relay: relayForUnity });
    reopened = await until(() => after(m, e => e.ev === "opened" && e.name === "Lobby"), 15000, "RoomOpened again");
    if (reopened.joinURL === first.joinURL) throw new Error("same link");
    await until(async () => (await unityCommand({ cmd: "state" })).ready, 10000, "ready");
    if (await rooms() !== 1) throw new Error("rooms " + await rooms());
    await unityCommand({ cmd: "destroy", name: "Lobby" });
    await until(async () => (await rooms()) === 0, 8000, "the room to end after destruction");
    return "room ended by OnDestroy";
  });

  // Failures, retry, cancellation.
  await unityCommand({ cmd: "make", name: "Second" });
  await check("a refused create reports a plain message once, and OpenRoom retries after it", async () => {
    proxy.refuse.push({ status: 400, body: { error: "invalid_game", message: "no" } });
    const m = mark();
    await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second", relay: relayForUnity });
    const failed = await until(() => after(m, e => e.ev === "failed"), 10000, "RoomFailed");
    if (proxy.creates < 1 || (await unityCommand({ cmd: "state", name: "Second" })).state !== "Failed") throw new Error("state");
    const m2 = mark();
    const again = await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second", relay: relayForUnity });
    await until(() => after(m2, e => e.ev === "opened" && e.name === "Second"), 10000, "RoomOpened after retry");
    if (!again.ok) throw new Error("retry refused");
    return failed.message;
  });
  await unityCommand({ cmd: "close", name: "Second" });
  await check("busy relay (503, 429) and a lost connection retry with backoff, then the room opens", async () => {
    proxy.refuse.push({ status: 503, body: { error: "service_unavailable" } }, { status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "1" } });
    const m = mark(), t0 = Date.now();
    await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second", relay: relayForUnity });
    await until(() => after(m, e => e.ev === "opened" && e.name === "Second"), 20000, "RoomOpened after retries");
    const statuses = events().slice(m).filter(e => e.ev === "status" && /Trying again/.test(e.text)).map(e => e.text);
    if (statuses.length !== 2) throw new Error("statuses " + JSON.stringify(statuses));
    return `${statuses.join(" | ")} (${Date.now() - t0} ms)`;
  });
  await unityCommand({ cmd: "close", name: "Second" });
  await until(async () => (await rooms()) === 0, 8000, "no rooms");
  await check("CloseRoom while the create request is in flight cancels it: no host connection, no state", async () => {
    proxy.delay = 1200;
    const m = mark();
    await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second", relay: relayForUnity });
    await sleep(250);
    await unityCommand({ cmd: "close", name: "Second" });
    await sleep(2200);
    const s = await unityCommand({ cmd: "state", name: "Second" });
    if (s.state !== "Idle" || s.qr !== 0 || s.connected || after(m, e => e.ev === "opened" && e.name === "Second")) throw new Error("state " + JSON.stringify(s));
    return "idle; the aborted request opened no host connection";
  });
  await check("the lobby stops cleanly while the relay is unreachable, then opens when it is back", async () => {
    proxy.down = true;
    const m = mark();
    await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second", relay: relayForUnity });
    await until(() => after(m, e => e.ev === "status" && /Could not reach/.test(e.text)), 8000, "the unreachable message");
    proxy.down = false;
    await until(() => after(m, e => e.ev === "opened" && e.name === "Second"), 20000, "RoomOpened once it is back");
    return "retried into a working relay";
  });
  await unityCommand({ cmd: "close", name: "Second" });

  // Rooms without a relay address. far lists the three and stands in for controller.plus.
  far = await startProxy(port + 2, port, { healthDelay: 1500 });
  twin = await startProxy(port + 3, port, { healthDelay: 800 });
  const listOf = (standard, ...fronts) => ({ v: 1, default: "r" + standard, maxAgeSeconds: 21600, relays: fronts.map((f, i) => ({ id: "r" + i, region: "eu", origin: f.origin })) });
  const openAnywhere = async () => {
    const m = mark(), before = [far, proxy, twin].map(f => f.creates);
    const r = await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second" });
    if (!r.ok) throw new Error("OpenRoom refused: " + r.status);
    const opened = await until(() => after(m, e => (e.ev === "opened" || e.ev === "failed") && e.name === "Second"), 30000, "a room");
    if (opened.ev === "failed") throw new Error(opened.message);
    const retries = events().slice(m).filter(e => e.ev === "status" && /Trying again/.test(e.text)).length;
    await unityCommand({ cmd: "close", name: "Second" });
    await until(async () => (await unityCommand({ cmd: "state", name: "Second" })).state === "Idle", 8000, "the room to close");
    return { asked: [far, proxy, twin].map((f, i) => f.creates - before[i]).join(" "), retries }; // rooms asked for: far, near, twin
  };
  const expectAsked = (room, asked, retries = 0) => { if (room.asked !== asked || room.retries !== retries) throw new Error(`asked ${room.asked} (expected ${asked}), ${room.retries} retries`); };
  await check("without a relay address the room opens on the nearest relay, and the next one there at once", async () => {
    far.list = listOf(0, far, proxy, twin);
    await unityCommand({ cmd: "home", relay: far.origin });
    const checks = proxy.checks();
    expectAsked(await openAnywhere(), "0 1 0");
    expectAsked(await openAnywhere(), "0 1 0");
    if (proxy.checks() - checks !== 3) throw new Error(`${proxy.checks() - checks} health checks`);
    return "three health checks, then two rooms";
  });
  await check("a near tie goes to the default relay", async () => {
    twin.healthDelay = 0;
    try {
      const tries = [];
      for (const [standard, asked] of [[1, "0 1 0"], [2, "0 0 1"]]) {
        far.list = listOf(standard, far, proxy, twin);
        for (let i = 1; ; i++) { // on a busy computer two equal relays can differ by more than a tie
          await unityCommand({ cmd: "home", relay: far.origin });
          const room = await openAnywhere();
          if (room.asked === asked) { tries.push(i); break; }
          if (i === 4) expectAsked(room, asked);
        }
      }
      return `either way round (tries: ${tries.join(" and ")})`;
    } finally { twin.healthDelay = 800; far.list = listOf(0, far, proxy, twin); }
  });
  await check("the next relay takes the room at once when the nearest is down, a refusal stays with it, and after two failures the relays are measured again", async () => {
    // Only the nearest answers in time. Among the others the default goes first: the twin.
    far.list = listOf(2, far, proxy, twin); far.healthDelay = twin.healthDelay = 5000;
    try {
      await unityCommand({ cmd: "home", relay: far.origin });
      proxy.refuse.push({ status: 503, body: { error: "service_unavailable" } });
      expectAsked(await openAnywhere(), "0 1 1");
      expectAsked(await openAnywhere(), "0 0 1");
      await unityCommand({ cmd: "home", relay: far.origin });
      proxy.refuse.push({ status: 429, body: { error: "rate_limited" }, headers: { "Retry-After": "1" } });
      expectAsked(await openAnywhere(), "0 2 0", 1);
      await unityCommand({ cmd: "home", relay: far.origin });
      proxy.refuse.push({ status: 503 }); twin.refuse.push({ status: 503 });
      const checks = proxy.checks();
      expectAsked(await openAnywhere(), "0 2 1", 1);
      if (proxy.checks() - checks !== 6) throw new Error(`${proxy.checks() - checks} health checks`);
      return "503 moves on, 429 waits, two 503 measure again";
    } finally { far.healthDelay = 1500; twin.healthDelay = 800; far.list = listOf(0, far, proxy, twin); }
  });
  await check("CloseRoom during the search stops it: no room is asked for", async () => {
    await unityCommand({ cmd: "home", relay: far.origin });
    const before = [far, proxy, twin].map(f => f.creates).join(" ");
    await unityCommand({ cmd: "open", name: "Second", id: "second", gameName: "Second" });
    const s = await unityCommand({ cmd: "close", name: "Second" });
    await sleep(1500);
    if (s.state !== "Idle" || [far, proxy, twin].map(f => f.creates).join(" ") !== before) throw new Error(`state ${s.state}, creates ${[far, proxy, twin].map(f => f.creates)} (before ${before})`);
    return "idle at once";
  });
  await check("controller.plus takes the room when there is no usable list", async () => {
    for (const list of [null, { v: 2, relays: [] }, { v: 1, relays: [{ id: "x", origin: "ftp://127.0.0.1" }, { id: "y", origin: "https://127.0.0.1" }] }]) {
      far.list = list; await unityCommand({ cmd: "home", relay: far.origin });
      expectAsked(await openAnywhere(), "1 0 0");
    }
    return "three times";
  });

  // Developer-owned connections.
  await check("a developer's own Connect keeps working: the lobby refuses to open on it, never ends a room it did not create, and a late Connect on a lobby room ends only the lobby's room", async () => {
    // A room made by the test (not by a lobby) and connected with the direct API on a plain Input.
    const created = await (await fetch(`http://127.0.0.1:${port}/relay/api/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: { id: "external", name: "External" } }) })).json();
    await unityCommand({ cmd: "make", name: "Hybrid" });
    await unityCommand({ cmd: "direct", name: "Hybrid", endpoint: created.endpoint, room: created.room, token: created.hostToken });
    await until(() => after(0, e => e.ev === "connection" && e.name === "Hybrid" && e.connected), 10000, "the direct connection");
    const refused = await unityCommand({ cmd: "open", name: "Hybrid", id: "x", gameName: "X", relayOrigin: undefined, relay: relayForUnity });
    if (refused.ok) throw new Error("OpenRoom took over a direct connection");
    await unityCommand({ cmd: "close", name: "Hybrid" });
    if (!await roomAlive(created.room, created.hostToken)) throw new Error("CloseRoom touched the external room");
    // A lobby room replaced by the developer's Connect: ours ends, theirs is the new connection.
    await unityCommand({ cmd: "direct-close", name: "Hybrid" });
    const m = mark();
    await unityCommand({ cmd: "make", name: "Owner" });
    await unityCommand({ cmd: "open", name: "Owner", id: "owner", gameName: "Owner", relay: relayForUnity });
    await until(() => after(m, e => e.ev === "connection" && e.name === "Owner" && e.connected), 15000, "Owner connected");
    const ownerToken = [...proxy.tokens].pop(), ownerRoom = new URLSearchParams(new URL(lastState("Owner").joinURL).hash.slice(1)).get("room");
    if (!await roomAlive(ownerRoom, ownerToken)) throw new Error("the lobby's room is not open");
    await unityCommand({ cmd: "direct", name: "Owner", endpoint: created.endpoint, room: created.room, token: created.hostToken });
    const closed = await until(() => after(m, e => e.ev === "closed" && e.name === "Owner"), 8000, "RoomClosed(replaced)");
    await until(async () => !(await roomAlive(ownerRoom, ownerToken)), 8000, "Owner's room to end");
    if (!await roomAlive(created.room, created.hostToken)) throw new Error("the external room ended");
    return `reason ${closed.reason}; the external room is still open`;
  });

  await check("a connection that hangs is given up after eight seconds and tried again", async () => {
    const created = await (await fetch(`http://127.0.0.1:${port}/relay/api/rooms`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ game: { id: "hang", name: "Hang" } }) })).json();
    // Accepts the first connection and never says a word; passes the next one on to the relay.
    const open = new Set(); let connections = 0;
    const mute = net.createServer(socket => {
      open.add(socket); socket.on("error", () => {}); socket.on("close", () => open.delete(socket));
      if (++connections === 1) return;
      const up = net.connect(port, "127.0.0.1"); open.add(up); up.on("error", () => {}); socket.pipe(up).pipe(socket);
    });
    await new Promise(resolve => mute.listen(port + 4, "127.0.0.1", resolve));
    try {
      const m = mark(), t0 = Date.now();
      await unityCommand({ cmd: "make", name: "Hang" });
      await unityCommand({ cmd: "direct", name: "Hang", endpoint: `ws://127.0.0.1:${port + 4}/relay/ws`, room: created.room, token: created.hostToken });
      await until(() => after(m, e => e.ev === "connection" && e.name === "Hang" && e.connected), 14000, "the second connection");
      const took = Date.now() - t0;
      if (connections !== 2 || took < 7000) throw new Error(`${connections} connections, ${took} ms`);
      return `connected after ${took} ms`;
    } finally { await unityCommand({ cmd: "direct-close", name: "Hang" }); for (const s of open) s.destroy(); await new Promise(resolve => mute.close(resolve)); }
  });

  // Disable and re-enable; the relay ending the room.
  await unityCommand({ cmd: "make", name: "Cycle" });
  await check("disable and re-enable keep an open room; a room the relay ends reports ended and is not reopened", async () => {
    const m = mark();
    await unityCommand({ cmd: "open", name: "Cycle", id: "cycle", gameName: "Cycle", relay: relayForUnity });
    const opened = await until(() => after(m, e => e.ev === "opened" && e.name === "Cycle"), 15000, "opened");
    await until(async () => (await unityCommand({ cmd: "state", name: "Cycle" })).ready, 10000, "ready");
    await unityCommand({ cmd: "disable", name: "Cycle" }); await sleep(500); await unityCommand({ cmd: "enable", name: "Cycle" });
    await until(async () => (await unityCommand({ cmd: "state", name: "Cycle" })).ready, 15000, "ready after re-enable");
    const s = await unityCommand({ cmd: "state", name: "Cycle" });
    if (s.joinURL !== opened.joinURL) throw new Error("link changed");
    const roomId = new URLSearchParams(new URL(s.joinURL).hash.slice(1)).get("room");
    const m2 = mark();
    if (relayKind === "fixture") relay.endRoom(roomId);
    else {
      // The hosted relay: a second host cannot end it, so lose the room by ending through the game's own socket path is not possible here.
      record("(private relay) relay-side end skipped", true, "covered by the fixture run");
      return "re-enable kept the room";
    }
    const ended = await until(() => after(m2, e => e.ev === "closed" && e.name === "Cycle"), 10000, "RoomClosed(ended)");
    const t = await unityCommand({ cmd: "state", name: "Cycle" });
    if (ended.reason !== "ended" || t.state !== "Idle" || t.qr !== 0) throw new Error(JSON.stringify([ended.reason, t.state]));
    await sleep(1500);
    if ((await unityCommand({ cmd: "state", name: "Cycle" })).state !== "Idle") throw new Error("it reopened by itself");
    return "re-enable kept the room; the relay's end became RoomClosed(ended)";
  });

  // Secrets.
  await check("no host token appears in the Editor log, the test log, the project files or the request URLs", async () => {
    const tokens = [...proxy.tokens].filter(Boolean);
    if (tokens.length < 3) throw new Error("only " + tokens.length + " tokens recorded");
    const files = [];
    const walk = dir => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.name === "Library" || e.name === "Temp") continue; const p = path.join(dir, e.name); e.isDirectory() ? walk(p) : files.push(p); } };
    walk(path.join(project, "Assets")); files.push(editorLog, smokeLog);
    for (const f of files) { const text = fs.readFileSync(f, "latin1"); for (const t of tokens) if (text.includes(t)) throw new Error("token found in " + f); }
    for (const r of proxy.requests) for (const t of tokens) if (r.includes(t)) throw new Error("token in a URL");
    return `${tokens.length} host tokens searched in ${files.length} files`;
  });
} catch (error) {
  record("harness", false, error.message);
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "lobby-result.json"), JSON.stringify({ at: new Date().toISOString(), relay: relayKind, passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
