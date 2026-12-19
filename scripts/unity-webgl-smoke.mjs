#!/usr/bin/env node
// Unity WebGL player smoke test. Builds a WebGL player from the Controller+ package and the Phone Dots sample
// with a real Unity Editor that has the WebGL Build Support module, serves it from a local static server,
// opens it in a fresh headless Chrome profile, and drives it with a real local Node ControllerHost and two
// Node phone Sessions. Unity's side is observed through "CPSMOKE {json}" console lines read over the
// Chrome DevTools protocol.
//
//   node scripts/unity-webgl-smoke.mjs --unity "<Unity.app>/Contents/MacOS/Unity" --work DIR [options]
//
// Options (or environment): --port N (CONTROLLER_PLUS_SMOKE_PORT, default 49090; N host, N+1 page server,
// N+2 browser pass-through, N+3 Chrome DevTools, all on 127.0.0.1), --chrome PATH (CONTROLLER_PLUS_CHROME,
// default: Google Chrome from /Applications), --inputsystem-version V (default: the Editor's bundled one is
// not guessed, so pass it, for example 6.7.0 on Unity 6000.7), --stripping minimal|low|medium|high (managed stripping level; default: Unity's), --skip-build (reuse the build in WORK/webgl),
// --build-only. The host token travels only in memory and in the page address fragment, which is never sent
// to a web server, and it is removed from everything this script writes. Needs a licensed Editor.
import http from "node:http";
import net from "node:net";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-webgl"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49090);
const chromePath = option("--chrome", "CONTROLLER_PLUS_CHROME") || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const inputSystemVersion = option("--inputsystem-version", "CONTROLLER_PLUS_INPUT_SYSTEM_VERSION");
const stripping = option("--stripping", "CONTROLLER_PLUS_WEBGL_STRIPPING");
const skipBuild = args.includes("--skip-build"), buildOnly = args.includes("--build-only");
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }
if (!inputSystemVersion) { console.error("Pass --inputsystem-version (the version your Editor bundles, for example 6.7.0 on Unity 6000.7)."); process.exit(2); }
if (!Number.isInteger(port) || port < 1024 || port > 65530) { console.error("Choose a port from 1024 to 65530."); process.exit(2); }

const project = path.join(work, "project"), logs = path.join(work, "logs"), buildDir = path.join(work, "webgl"), profile = path.join(work, "chrome-profile");
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
let secret = "";
const scrub = text => (secret ? String(text).split(secret).join("<token>") : String(text));

const log = []; // CPSMOKE events
const browserNotes = []; // page errors, DevTools network facts
const events = () => log;
async function until(check, ms, what) {
  const end = Date.now() + ms;
  for (;;) { const v = check(); if (v) return v; if (Date.now() > end) throw new Error("Timed out waiting for " + what); await sleep(40); }
}
const mark = () => log.length;
const after = (since, pred) => log.slice(since).find(pred);
const latestPad = id => log.filter(e => e.ev === "pad" && e.id === id).pop();
async function check(name, fn) { try { record(name, true, (await fn()) || ""); } catch (error) { record(name, false, scrub(error.message)); } }

function startProxy(listenPort, targetPort) {
  const sockets = new Set(); let blocked = false;
  const server = net.createServer(client => {
    if (blocked) return client.destroy();
    const upstream = net.connect(targetPort, "127.0.0.1");
    for (const s of [client, upstream]) { sockets.add(s); s.on("close", () => { sockets.delete(s); client.destroy(); upstream.destroy(); }); s.on("error", () => {}); }
    client.pipe(upstream); upstream.pipe(client);
  });
  return new Promise(resolve => server.listen(listenPort, "127.0.0.1", () => resolve({
    cut(block) { blocked = block; for (const s of sockets) s.destroy(); }, unblock() { blocked = false; },
    close() { blocked = true; for (const s of sockets) s.destroy(); return new Promise(r => server.close(r)); },
  })));
}

const mime = { ".html": "text/html", ".js": "text/javascript", ".wasm": "application/wasm", ".data": "application/octet-stream", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".ico": "image/x-icon", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };
const served = [];
function pageServer() {
  return http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const file = path.join(buildDir, path.normalize(decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)));
    if (!file.startsWith(buildDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { served.push("404 " + url.pathname); res.writeHead(404); res.end(); return; }
    served.push("200 " + url.pathname);
    res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size, "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
}

// A minimal Chrome DevTools protocol client over the ws package.
async function cdpConnect(debugPort) {
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    try { const list = await (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).json(); target = list.find(t => t.type === "page"); } catch {}
    if (!target) await sleep(100);
  }
  if (!target) throw new Error("Chrome did not open a page target");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.once("open", resolve); ws.once("error", reject); });
  let next = 1; const pending = new Map(), listeners = [];
  ws.on("message", data => {
    const m = JSON.parse(data);
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result); }
    else for (const l of listeners) l(m);
  });
  return { on: l => listeners.push(l), close: () => ws.close(), send: (method, params = {}) => new Promise((resolve, reject) => { const id = next++; pending.set(id, { resolve, reject }); ws.send(JSON.stringify({ id, method, params })); }) };
}

let host, hostServer, pages, proxy, editor, chrome, cdp, exitedEditor = false;
const phones = [];
async function cleanup() {
  for (const p of phones) { try { p.close(); } catch {} }
  try { cdp?.close(); } catch {}
  if (chrome && chrome.exitCode === null) { chrome.kill("SIGTERM"); for (let i = 0; i < 50 && chrome.exitCode === null; i++) await sleep(100); if (chrome.exitCode === null) chrome.kill("SIGKILL"); }
  if (editor && !exitedEditor) editor.kill("SIGTERM");
  try { await proxy?.close(); } catch {}
  try { await host?.close(); } catch {}
  for (const s of [hostServer, pages]) if (s) { s.closeAllConnections?.(); await new Promise(r => s.close(r)); }
  fs.rmSync(profile, { recursive: true, force: true });
}

const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
const held = (...indexes) => { const input = NEUTRAL(); for (const i of indexes) input.buttons[i] = 1; return input; };

try {
  fs.mkdirSync(logs, { recursive: true });
  // 1. Build the player (one build at a time, two Unity job workers).
  if (!skipBuild) {
    if (!fs.existsSync(path.join(project, "ProjectSettings", "ProjectSettings.asset"))) {
      fs.rmSync(project, { recursive: true, force: true });
      console.log("Creating the Unity project...");
      const r = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-job-worker-count", "2", "-createProject", project, "-logFile", path.join(logs, "create.log")], { stdio: "ignore", timeout: 600000 });
      if (r.status !== 0) throw new Error(`Unity could not create a project (exit ${r.status}); see ${path.join(logs, "create.log")}`);
    }
    const settingsFile = path.join(project, "ProjectSettings", "ProjectSettings.asset");
    fs.writeFileSync(settingsFile, fs.readFileSync(settingsFile, "utf8").replace(/activeInputHandler: \d/, "activeInputHandler: 1"));
    const pkg = path.join(work, "packages", "plus.controller.input");
    fs.rmSync(pkg, { recursive: true, force: true });
    fs.cpSync(path.join(root, "integrations", "unity"), pkg, { recursive: true, filter: s => !s.includes("Tests~") });
    fs.rmSync(path.join(project, "Assets", "Scripts"), { recursive: true, force: true });
    fs.rmSync(path.join(project, "Assets", "Editor"), { recursive: true, force: true });
    fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "WebGLFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
    fs.mkdirSync(path.join(project, "Assets", "Samples", "PhoneDots"), { recursive: true });
    fs.copyFileSync(path.join(root, "integrations", "unity", "Samples~", "PhoneDots", "PhoneDots.cs"), path.join(project, "Assets", "Samples", "PhoneDots", "PhoneDots.cs"));
    const manifestFile = path.join(project, "Packages", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.dependencies["plus.controller.input"] = "file:" + pkg;
    manifest.dependencies["com.unity.inputsystem"] = inputSystemVersion;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    fs.rmSync(buildDir, { recursive: true, force: true });
    console.log("Building the WebGL player (this takes a while)...");
    const started = Date.now();
    const build = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-job-worker-count", "2", "-projectPath", project, "-buildTarget", "WebGL", "-executeMethod", "ControllerPlusWebGLBuild.Build", "-logFile", path.join(logs, "build.log")],
      { stdio: "ignore", timeout: 3000000, env: { ...process.env, CONTROLLER_PLUS_WEBGL_OUT: buildDir, ...(stripping ? { CONTROLLER_PLUS_WEBGL_STRIPPING: stripping } : {}) } });
    const ok = build.status === 0 && fs.existsSync(path.join(buildDir, "index.html"));
    record("Unity builds the WebGL player (package, Phone Dots, Input System " + inputSystemVersion + ", stripping " + (stripping || "default") + ")", ok, ok ? `${Math.round((Date.now() - started) / 1000)} s` : `exit ${build.status}; see ${path.join(logs, "build.log")}`);
    if (!ok) throw new Error("build failed");
  }
  if (buildOnly) throw Object.assign(new Error("build-only"), { quiet: true });

  // 2. The real Node host, its pass-through, and the page server.
  hostServer = http.createServer(async (req, res) => { try { if (await serveControllerAssets(req, res)) return; res.writeHead(404); res.end(); } catch { res.writeHead(500); res.end(); } });
  await new Promise((resolve, reject) => { hostServer.once("error", reject); hostServer.listen(port, "127.0.0.1", resolve); });
  host = new ControllerHost({ server: hostServer, origin: `http://127.0.0.1:${port}`, allowedOrigins: [`http://127.0.0.1:${port + 1}`], game: { id: "unity-webgl-smoke", name: "Unity WebGL smoke", controls: { primary: "jump", move: ["stick.left", "dpad"] } }, maxPlayers: 4 });
  proxy = await startProxy(port + 2, port);
  const credentials = host.credentials();
  secret = credentials.hostToken;
  const browserEndpoint = credentials.endpoint.replace(`:${port}/`, `:${port + 2}/`);
  const hostEvents = [];
  for (const type of ["join", "leave", "removed"]) host.on(type, e => hostEvents.push({ type, playerId: e.playerId, resumed: e.resumed }));
  pages = pageServer();
  await new Promise((resolve, reject) => { pages.once("error", reject); pages.listen(port + 1, "127.0.0.1", resolve); });

  // 3. Chrome: a fresh profile, headless, only local addresses.
  fs.rmSync(profile, { recursive: true, force: true });
  chrome = spawn(chromePath, ["--headless=new", "--use-mock-keychain", "--password-store=basic", `--user-data-dir=${profile}`, `--remote-debugging-port=${port + 3}`, "--remote-debugging-address=127.0.0.1",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
  cdp = await cdpConnect(port + 3);
  let sockets = 0, socketsClosed = 0;
  cdp.on(m => {
    if (m.method === "Runtime.consoleAPICalled") {
      const text = scrub((m.params.args || []).map(a => a.value ?? a.description ?? "").join(" "));
      if (text.startsWith("CPSMOKE ")) { try { log.push(JSON.parse(text.slice(8))); } catch { browserNotes.push("bad CPSMOKE line"); } }
      else if (m.params.type === "error" || m.params.type === "warning" || m.params.type === "assert") browserNotes.push(m.params.type + ": " + text.slice(0, 300));
    } else if (m.method === "Runtime.exceptionThrown") browserNotes.push("exception: " + scrub(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
    else if (m.method === "Network.webSocketCreated") sockets++;
    else if (m.method === "Network.webSocketClosed") socketsClosed++;
  });
  await cdp.send("Runtime.enable"); await cdp.send("Network.enable"); await cdp.send("Page.enable");
  const fragment = `endpoint=${encodeURIComponent(browserEndpoint)}&room=${encodeURIComponent(credentials.room)}&token=${encodeURIComponent(credentials.hostToken)}`;
  await cdp.send("Page.navigate", { url: `http://127.0.0.1:${port + 1}/index.html#${fragment}` });

  await check("the WebGL player starts in Chrome from WebAssembly, and connects to the host", async () => {
    const start = await until(() => log.find(e => e.ev === "start"), 240000, "the player to start");
    if (start.platform !== "WebGLPlayer" || start.editor) throw new Error("not a WebGL player: " + JSON.stringify(start));
    if (!served.some(s => /^200 .*\.wasm$/.test(s))) throw new Error("the browser never fetched a .wasm file");
    await until(() => log.find(e => e.ev === "connection" && e.connected), 30000, "the host connection");
    const snap = await until(() => log.find(e => e.ev === "snapshot"), 10000, "the first roster");
    if (sockets < 1) throw new Error("Chrome DevTools saw no WebSocket created by the page");
    return `Unity ${start.unity} ${start.platform}; wasm fetched; ${sockets} browser WebSocket(s); first roster ${snap.players} players`;
  });
  if (!log.find(e => e.ev === "connection" && e.connected)) throw new Error("the player never connected; cannot continue");

  const A = Session.fromQR(credentials.joinURL, { ...phoneOptions, name: "Ann" });
  const B = Session.fromQR(credentials.joinURL, { ...phoneOptions, name: "Ben" });
  phones.push(A, B);
  await A.connect(); await B.connect();
  const idA = A.playerId, idB = B.playerId;

  await check("two phones get two stable, distinct Gamepads", async () => {
    await until(() => log.filter(e => e.ev === "joined").length >= 2, 10000, "two joins");
    const joined = log.filter(e => e.ev === "joined");
    const ids = new Set(joined.map(e => e.id)), devices = new Set(joined.map(e => e.device));
    if (ids.size !== 2 || !ids.has(idA) || !ids.has(idB) || devices.size !== 2) throw new Error("ids " + [...ids] + " devices " + [...devices]);
    if (joined.at(-1).phonePads !== 2 || joined.at(-1).allGamepads < 2) throw new Error("counts " + joined.at(-1).phonePads + "/" + joined.at(-1).allGamepads);
    return `${idA} and ${idB}; Gamepad.all ${joined.at(-1).allGamepads}`;
  });

  await check("left stick moves only the phone that moved it", async () => {
    const m = mark();
    const input = NEUTRAL(); input.axes[0] = 1; A.input(input, true);
    await until(() => latestPad(idA)?.x > 0.9, 5000, "A's stick");
    if ((latestPad(idB)?.x || 0) !== 0) throw new Error("B moved");
    A.input(NEUTRAL(), true);
    await until(() => latestPad(idA).x === 0, 5000, "A's stick to centre");
    return `A.x reached ${Math.max(...log.slice(m).filter(e => e.ev === "pad" && e.id === idA).map(e => e.x))}`;
  });

  async function tap(phone, index = 0) { phone.input(held(index), true); await sleep(120); phone.input(NEUTRAL(), true); await sleep(120); }
  await check("a press counts for its own player only, in Input System and in Phone Dots", async () => {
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
    const socket = A.socket; socket.send = () => {};
    await until(() => latestPad(idA).south === false, 5000, "the neutral after silence");
    delete socket.send;
    await sleep(1500);
    if (latestPad(idA).edges !== before + 1) throw new Error(`a recovered held button produced ${latestPad(idA).edges - before - 1} extra press(es)`);
    A.input(NEUTRAL(), true);
    await until(() => latestPad(idA).south === false, 5000, "release");
    await tap(A);
    await until(() => latestPad(idA).edges === before + 2, 5000, "a real press after recovery");
    return `edges ${before} -> ${latestPad(idA).edges}`;
  });

  let phoneA = A;
  await check("a phone that drops while holding is neutral, keeps its seat and counter, and resumes on a new Gamepad", async () => {
    const before = latestPad(idA).edges, sample0 = latestPad(idA).sample.presses, m = mark();
    A.input(held(0), true);
    await until(() => latestPad(idA).south && latestPad(idA).edges === before + 1, 5000, "A's held press");
    const device = log.filter(e => e.ev === "joined" && e.id === idA).pop().device;
    A.socket.terminate();
    await until(() => after(m, e => e.ev === "left" && e.id === idA), 8000, "left");
    await until(() => after(m, e => e.ev === "action" && e.phase === "canceled" && e.device === device), 3000, "an action bound to <Gamepad> hearing the release");
    const resume = new Session({ ...parseJoinURL(credentials.joinURL), ...phoneOptions, name: "Ann", resume: A.resume });
    phones.push(resume);
    await resume.connect();
    if (resume.playerId !== idA) throw new Error("resumed as " + resume.playerId);
    resume.input(held(0), true);
    const joined = await until(() => after(m, e => e.ev === "joined" && e.id === idA), 8000, "the resumed Gamepad");
    await until(() => after(m, e => e.ev === "resumed" && e.id === idA), 8000, "ControllerResumed");
    await sleep(1200);
    const pad = latestPad(idA);
    if (pad.edges !== before + 2) throw new Error(`resume with the button held gave ${pad.edges - before - 1} press(es), expected 1`);
    if (pad.sample.presses !== sample0 + 2 || !pad.sample.bound) throw new Error("sample counter/bind " + JSON.stringify(pad.sample));
    resume.input(NEUTRAL(), true); await sleep(200); await tap(resume);
    await until(() => latestPad(idA).edges === before + 3, 5000, "a real press after resume");
    phoneA = resume;
    return `device ${device} -> ${joined.device}; edges ${before} -> ${latestPad(idA).edges}`;
  });

  await check("losing the browser's host connection neutralizes and removes the Gamepads; they return without phantom presses", async () => {
    const before = { a: latestPad(idA).edges, b: latestPad(idB).edges }, m = mark(), closedBefore = socketsClosed;
    B.input(held(0), true);
    await until(() => latestPad(idB).south && latestPad(idB).edges === before.b + 1, 5000, "B's held press");
    proxy.cut(true);
    await until(() => after(m, e => e.ev === "connection" && !e.connected), 8000, "connection lost");
    const lefts = log.slice(m).filter(e => e.ev === "left");
    if (lefts.length !== 2) throw new Error("left events " + JSON.stringify(lefts));
    await sleep(1500);
    proxy.unblock();
    await until(() => after(m, e => e.ev === "connection" && e.connected), 20000, "reconnect");
    await until(() => log.slice(m).filter(e => e.ev === "joined").length >= 2, 10000, "both Gamepads back");
    await sleep(1200);
    if (latestPad(idB).edges !== before.b + 1) throw new Error(`B's held button produced ${latestPad(idB).edges - before.b - 1} extra press(es) on return`);
    if (latestPad(idA).edges !== before.a) throw new Error("A got a press on return");
    B.input(NEUTRAL(), true);
    await until(() => latestPad(idB).south === false, 5000, "B release");
    return `neutral on loss; Chrome saw ${socketsClosed - closedBefore} socket close(s) and ${sockets} created in total`;
  });

  await check("removing a seat reaches the player as removed", async () => {
    const m = mark();
    host.remove(idB);
    await until(() => after(m, e => e.ev === "removed" && e.id === idB), 8000, "removed");
    return idB + " removed";
  });
  void phoneA;
  record("host saw joins, a resumed join, and the removal", hostEvents.some(e => e.type === "join" && e.resumed) && hostEvents.some(e => e.type === "removed"), JSON.stringify(hostEvents.map(e => e.type + ":" + e.playerId + (e.resumed ? "(resumed)" : ""))));
  const bad = browserNotes.filter(n => !/^warning: .*(WebGL|swiftshader|GPU|GL Driver)/i.test(n));
  record("the page logged no uncaught exceptions or console errors", !bad.some(n => !n.startsWith("warning")), bad.length ? bad.slice(0, 5).join(" | ") : "clean");
} catch (error) {
  if (!error.quiet) record("harness", false, scrub(error.message));
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "webgl-smoke-result.json"), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed, failed, results, served: served.slice(0, 40), browserNotes: browserNotes.slice(0, 40) }, null, 2));
  fs.writeFileSync(path.join(work, "webgl-smoke-events.jsonl"), log.map(e => JSON.stringify(e)).join("\n") + "\n");
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
