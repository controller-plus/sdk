#!/usr/bin/env node
// Unity Editor smoke test: a real Unity Editor in Play mode (batchmode) runs the Controller+ package and
// the Phone Dots sample against a real local Node ControllerHost, driven by two Node phone sessions.
//
//   node scripts/unity-smoke.mjs --unity "<path to Unity.app>/Contents/MacOS/Unity" [options]
//
// Options (or environment): --work DIR (CONTROLLER_PLUS_SMOKE_WORK, default: temp folder), --port N
// (CONTROLLER_PLUS_SMOKE_PORT, default 49090; N and N+1 are used on 127.0.0.1), --inputsystem-tgz FILE
// (an offline copy of com.unity.inputsystem), or
// --inputsystem-version V to pin one. Default: no pin, the package's own minimum applies and Unity picks the version
// (6000.7 uses the Input System inside the Editor; a pin to 1.7.0 does not compile there). Needs a licensed Editor. It does not touch any other Unity project.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { parseJoinURL } from "../src/protocol.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-smoke"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49090);
const tgz = option("--inputsystem-tgz", "CONTROLLER_PLUS_INPUT_SYSTEM_TGZ");
const inputSystemVersion = option("--inputsystem-version", "CONTROLLER_PLUS_INPUT_SYSTEM_VERSION"); // default: no pin, so the Editor resolves it
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }
if (!Number.isInteger(port) || port < 1024 || port > 65534) { console.error("Choose a port from 1024 to 65534."); process.exit(2); }

const project = path.join(work, "project"), logs = path.join(work, "logs");
const smokeLog = path.join(logs, "smoke.jsonl"), editorLog = path.join(logs, "editor.log"), sessionFile = path.join(work, "session.json");
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };

function events() {
  try { return fs.readFileSync(smokeLog, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line)); } catch { return []; }
}
async function until(check, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    const value = check();
    if (value) return value;
    if (Date.now() > end) throw new Error("Timed out waiting for " + what);
    await sleep(40);
  }
}
const after = (since, pred) => events().slice(since).find(pred);
const mark = () => events().length;
const lastPad = (id, since = 0) => events().slice(since).filter(e => e.ev === "pad" && e.id === id).pop();
const latestPad = id => events().filter(e => e.ev === "pad" && e.id === id).pop();
async function check(name, fn) {
  try { const detail = await fn(); record(name, true, detail || ""); } catch (error) { record(name, false, error.message); }
}

function run(cmd, cmdArgs, timeoutMs) {
  const r = spawnSync(cmd, cmdArgs, { encoding: "utf8", timeout: timeoutMs, stdio: ["ignore", "pipe", "pipe"] });
  return r.status;
}

// A TCP pass-through in front of the host. Unity connects here so the test can cut only Unity's link.
function startProxy(listenPort, targetPort) {
  const sockets = new Set(); let blocked = false;
  const server = net.createServer(client => {
    if (blocked) return client.destroy();
    const upstream = net.connect(targetPort, "127.0.0.1");
    for (const s of [client, upstream]) { sockets.add(s); s.on("close", () => { sockets.delete(s); client.destroy(); upstream.destroy(); }); s.on("error", () => {}); }
    client.pipe(upstream); upstream.pipe(client);
  });
  return new Promise(resolve => server.listen(listenPort, "127.0.0.1", () => resolve({
    server, cut(block) { blocked = block; for (const s of sockets) s.destroy(); }, unblock() { blocked = false; },
    close() { blocked = true; for (const s of sockets) s.destroy(); return new Promise(r => server.close(r)); },
  })));
}

const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
const held = (...indexes) => { const input = NEUTRAL(); for (const i of indexes) input.buttons[i] = 1; return input; };

let host, server, proxy, editor, exited = false;
const phones = [];
async function cleanup() {
  for (const p of phones) { try { p.close(); } catch {} }
  try { fs.writeFileSync(smokeLog + ".quit", ""); } catch {}
  if (editor && !exited) {
    for (let i = 0; i < 150 && !exited; i++) await sleep(100);
    if (!exited) { editor.kill("SIGTERM"); for (let i = 0; i < 100 && !exited; i++) await sleep(100); }
    if (!exited) editor.kill("SIGKILL");
  }
  try { await proxy?.close(); } catch {}
  try { await host?.close(); } catch {}
  if (server) { server.closeAllConnections?.(); await new Promise(r => server.close(r)); }
}

try {
  fs.mkdirSync(logs, { recursive: true });
  for (const f of [smokeLog, smokeLog + ".quit", smokeLog + ".connect"]) fs.rmSync(f, { force: true });

  // 1. A fresh project, made by the Editor itself, then the fixture and the package copied in.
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
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "SmokeFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
  fs.mkdirSync(path.join(project, "Assets", "Samples", "PhoneDots"), { recursive: true });
  fs.copyFileSync(path.join(root, "integrations", "unity", "Samples~", "PhoneDots", "PhoneDots.cs"), path.join(project, "Assets", "Samples", "PhoneDots", "PhoneDots.cs"));
  const manifestFile = path.join(project, "Packages", "manifest.json");
  const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
  manifest.dependencies["plus.controller.input"] = "file:" + pkg;
  if (tgz || inputSystemVersion) manifest.dependencies["com.unity.inputsystem"] = tgz ? "file:" + path.resolve(tgz) : inputSystemVersion;
  else delete manifest.dependencies["com.unity.inputsystem"];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));

  // 2. The real Node host, and the proxy Unity connects through.
  server = http.createServer(async (req, res) => { try { if (await serveControllerAssets(req, res)) return; res.writeHead(404); res.end(); } catch { res.writeHead(500); res.end(); } });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); });
  host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, game: { id: "unity-smoke", name: "Unity smoke", controls: { primary: "jump", move: ["stick.left", "dpad"] } }, maxPlayers: 4 });
  proxy = await startProxy(port + 1, port);
  const credentials = host.credentials();
  const unityEndpoint = credentials.endpoint.replace(`:${port}/`, `:${port + 1}/`);
  fs.writeFileSync(sessionFile, JSON.stringify({ ...credentials, endpoint: unityEndpoint }), { mode: 0o600 });
  const hostEvents = [];
  for (const type of ["join", "leave", "removed"]) host.on(type, e => hostEvents.push({ type, playerId: e.playerId, resumed: e.resumed }));

  // 3. Unity Editor, batchmode, Play mode.
  editor = spawn(unity, ["-batchmode", "-nographics", "-projectPath", project, "-executeMethod", "ControllerPlusSmokeEntry.Run", "-logFile", editorLog],
    { env: { ...process.env, CONTROLLER_PLUS_SESSION_FILE: sessionFile, CONTROLLER_PLUS_SMOKE_LOG: smokeLog }, stdio: "ignore" });
  editor.on("exit", () => { exited = true; });
  console.log("Unity started; compiling the package and entering Play mode...");

  await check("Unity compiles the package and sample, enters Play mode, and connects to the host", async () => {
    const start = await until(() => events().find(e => e.ev === "start") || (exited && { exited: true }), 900000, "Play mode");
    if (start.exited) throw new Error("Unity exited before Play mode; see " + editorLog);
    await until(() => events().find(e => e.ev === "connection" && e.connected), 30000, "the host connection");
    const snap = await until(() => events().find(e => e.ev === "snapshot"), 10000, "the first roster");
    return `Unity ${start.unity}; first roster has ${snap.players} players`;
  });
  if (!events().find(e => e.ev === "connection" && e.connected)) throw new Error("Unity never connected; cannot continue. Editor log: " + editorLog);

  // Two phones.
  const A = Session.fromQR(credentials.joinURL, { ...phoneOptions, name: "Ann" });
  const B = Session.fromQR(credentials.joinURL, { ...phoneOptions, name: "Ben" });
  phones.push(A, B);
  await A.connect(); await B.connect();
  const idA = A.playerId, idB = B.playerId;

  await check("two phones get two stable, distinct Gamepads", async () => {
    await until(() => events().filter(e => e.ev === "joined").length >= 2, 10000, "two joins");
    const joined = events().filter(e => e.ev === "joined");
    const ids = new Set(joined.map(e => e.id)), devices = new Set(joined.map(e => e.device));
    if (ids.size !== 2 || !ids.has(idA) || !ids.has(idB)) throw new Error("ids " + [...ids]);
    if (devices.size !== 2) throw new Error("devices not distinct");
    if (joined.at(-1).phonePads !== 2 || joined.at(-1).allGamepads < 2) throw new Error("PhoneGamepads/Gamepad.all counts " + joined.at(-1).phonePads + "/" + joined.at(-1).allGamepads);
    return `${idA} and ${idB}, Gamepad.all has ${joined.at(-1).allGamepads}`;
  });

  await check("left stick moves only the phone that moved it", async () => {
    const m = mark();
    const input = NEUTRAL(); input.axes[0] = 1; A.input(input, true);
    await until(() => lastPad(idA, m)?.x > 0.9, 5000, "A's stick");
    if ((lastPad(idB, m)?.x || 0) !== 0) throw new Error("B moved");
    A.input(NEUTRAL(), true);
    await until(() => latestPad(idA).x === 0, 5000, "A's stick to centre");
    const sample = latestPad(idA).sample;
    return `A.x reached ${lastPad(idA, m)?.x}; sample bound=${sample?.bound}`;
  });

  async function tap(phone, index = 0) {
    phone.input(held(index), true); await sleep(120); phone.input(NEUTRAL(), true); await sleep(120);
  }
  await check("a press counts for its own player only, in Input System and in the Phone Dots sample", async () => {
    const a0 = latestPad(idA).edges, b0 = latestPad(idB).edges, sa0 = latestPad(idA).sample.presses, sb0 = latestPad(idB).sample.presses;
    await tap(A);
    await until(() => latestPad(idA).edges === a0 + 1 && latestPad(idA).sample.presses === sa0 + 1, 5000, "A's press");
    if (latestPad(idB).edges !== b0 || latestPad(idB).sample.presses !== sb0) throw new Error("B changed");
    await tap(B); await tap(B);
    await until(() => latestPad(idB).edges === b0 + 2 && latestPad(idB).sample.presses === sb0 + 2, 5000, "B's two presses");
    if (latestPad(idA).edges !== a0 + 1) throw new Error("A changed");
    return `A ${a0}->${latestPad(idA).edges}, B ${b0}->${latestPad(idB).edges}`;
  });

  await check("a held button that goes quiet is released, and its return is not a new press", async () => {
    const before = latestPad(idA).edges;
    A.input(held(0), true);
    await until(() => latestPad(idA).south && latestPad(idA).edges === before + 1, 5000, "A's held press");
    // Network stall: the phone's frames stop arriving while the finger stays down.
    const socket = A.socket; socket.send = () => {};
    await until(() => latestPad(idA).south === false, 5000, "the neutral after silence");
    delete socket.send;
    await sleep(1500); // the phone's held-state refresh (every 400 ms) resumes
    const after = latestPad(idA);
    if (after.edges !== before + 1) throw new Error(`a recovered held button produced ${after.edges - before - 1} extra press(es)`);
    A.input(NEUTRAL(), true);
    await until(() => latestPad(idA).south === false, 5000, "release");
    await tap(A);
    await until(() => latestPad(idA).edges === before + 2, 5000, "a real press after recovery");
    return `edges ${before} -> ${latestPad(idA).edges}`;
  });

  await check("a phone that drops while holding is neutral, keeps its seat and counter, and resumes on a new Gamepad", async () => {
    const before = latestPad(idA).edges, sample0 = latestPad(idA).sample.presses, m = mark();
    A.input(held(0), true);
    await until(() => latestPad(idA).south && latestPad(idA).edges === before + 1, 5000, "A's held press");
    A.socket.terminate(); // the connection dies; no release is sent
    const left = await until(() => after(m, e => e.ev === "left" && e.id === idA), 8000, "left");
    const device = events().slice(0, m).filter(e => e.ev === "joined" && e.id === idA).pop().device;
    await until(() => after(m, e => e.ev === "action" && e.phase === "canceled" && e.device === device), 3000, "an action bound to <Gamepad> hearing the release");
    const resume = new Session({ ...parseJoinURL(credentials.joinURL), ...phoneOptions, name: "Ann", resume: A.resume });
    phones.push(resume);
    await resume.connect();
    if (resume.playerId !== idA) throw new Error("resumed as " + resume.playerId);
    resume.input(held(0), true); // finger still down
    const m2 = mark();
    const joined = await until(() => after(m, e => e.ev === "joined" && e.id === idA), 8000, "the resumed Gamepad");
    await until(() => after(m, e => e.ev === "resumed" && e.id === idA), 8000, "ControllerResumed");
    await sleep(1200);
    const pad = latestPad(idA);
    // The host released the seat when the socket dropped, so a phone that returns still holding the button
    // presses on its new Gamepad, exactly as a Node game sees it (docs/input-api.md). One press, not a stream.
    if (pad.edges !== before + 2) throw new Error(`resume with the button held gave ${pad.edges - before - 1} press(es), expected 1`);
    if (pad.sample.presses !== sample0 + 2 || !pad.sample.bound) throw new Error("sample counter/bind " + JSON.stringify(pad.sample));
    resume.input(NEUTRAL(), true); await sleep(200); await tap(resume);
    await until(() => latestPad(idA).edges === before + 3, 5000, "a real press after resume");
    const index = phones.indexOf(A); phones[index] = resume; A.closed = true;
    globalThis.phoneA = resume;
    return `device ${joined.device}; edges ${before} -> ${latestPad(idA).edges}`;
  });
  const phoneA = globalThis.phoneA || A;

  await check("losing Unity's host connection neutralizes and removes the Gamepads; they return without phantom presses", async () => {
    const before = { a: latestPad(idA).edges, b: latestPad(idB).edges }, m = mark();
    B.input(held(0), true);
    await until(() => latestPad(idB).south && latestPad(idB).edges === before.b + 1, 5000, "B's held press");
    proxy.cut(true);
    await until(() => after(m, e => e.ev === "connection" && !e.connected), 8000, "connection lost");
    const lefts = events().slice(m).filter(e => e.ev === "left");
    if (lefts.length !== 2 || lefts.some(e => e.phonePads > 1)) throw new Error("left events " + JSON.stringify(lefts));
    await sleep(1500);
    proxy.unblock();
    await until(() => after(m, e => e.ev === "connection" && e.connected), 20000, "reconnect");
    await until(() => events().slice(m).filter(e => e.ev === "joined").length >= 2, 10000, "both Gamepads back");
    await sleep(1200);
    if (latestPad(idB).edges !== before.b + 1) throw new Error(`B's held button produced ${latestPad(idB).edges - before.b - 1} extra press(es) on return`);
    if (latestPad(idA).edges !== before.a) throw new Error("A got a press on return");
    B.input(NEUTRAL(), true);
    await until(() => latestPad(idB).south === false, 5000, "B release");
    return "neutral on loss, both Gamepads recreated for the same IDs";
  });

  await check("removing a seat reaches Unity as removed with a rotated invitation", async () => {
    const m = mark();
    host.remove(idB);
    await until(() => after(m, e => e.ev === "removed" && e.id === idB), 8000, "removed");
    await until(() => after(m, e => e.ev === "invitation" && e.hasToken), 8000, "invitation change");
    if (!after(m, e => e.ev === "left" && e.id === idB)) throw new Error("no left before removed");
    return idB + " removed";
  });

  await check("a refused host session reports a player-readable error once and stops retrying", async () => {
    const m = mark();
    fs.writeFileSync(smokeLog + ".connect", `${unityEndpoint} ${credentials.room} not-the-host-token`);
    const error = await until(() => after(m, e => e.ev === "error"), 10000, "ConnectionError");
    await sleep(2500);
    const more = events().slice(m).filter(e => e.ev === "connection" && e.connected);
    if (more.length) throw new Error("it kept retrying");
    return JSON.stringify(error.message);
  });
  await check("Connect with the right credentials afterwards seats the remaining phone again", async () => {
    const m = mark();
    fs.writeFileSync(smokeLog + ".connect", `${unityEndpoint} ${credentials.room} ${credentials.hostToken}`);
    await until(() => after(m, e => e.ev === "connection" && e.connected), 10000, "connected");
    await until(() => after(m, e => e.ev === "joined" && e.id === idA), 10000, "A's Gamepad");
    return "A seated again";
  });
  void phoneA;
  record("host saw joins/leave/removal", hostEvents.some(e => e.type === "join" && e.resumed) && hostEvents.some(e => e.type === "removed"), JSON.stringify(hostEvents.map(e => e.type + ":" + e.playerId + (e.resumed ? "(resumed)" : ""))));
} catch (error) {
  record("harness", false, error.message);
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "smoke-result.json"), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed, failed, results }, null, 2));
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
