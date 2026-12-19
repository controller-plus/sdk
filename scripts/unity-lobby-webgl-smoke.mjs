#!/usr/bin/env node
// Unity WebGL lobby test. Builds a WebGL player with ControllerPlusLobby (the lobby fixture) using a real Unity Editor with the
// WebGL Build Support module, serves it from a local static server, opens it in a fresh headless Chrome profile, and lets the
// player open a room through the Room API of a local in-memory relay (scripts/unity-lobby-relay.mjs). Two Node phone Sessions join
// from the link the player reports. Unity's side is read as "CPSMOKE {json}" console lines over the Chrome DevTools protocol.
//
//   node scripts/unity-lobby-webgl-smoke.mjs --unity "<Unity.app>/Contents/MacOS/Unity" --work DIR --inputsystem-version V [options]
//
// Options (or environment): --port N (default 49220; N relay, N+1 page server, N+2 Chrome DevTools, all on 127.0.0.1), --chrome PATH,
// --skip-build, --build-only, --stripping Low|Medium|High. The page's origin differs from the relay's, so the room request is a real cross-origin browser request.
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
import { startRoomRelay } from "./unity-lobby-relay.mjs";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-webgl"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49220);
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

let relay, pages, editor, chrome, cdp, exitedEditor = false;
const phones = [];
async function cleanup() {
  for (const p of phones) { try { p.close(); } catch {} }
  try { cdp?.close(); } catch {}
  if (chrome && chrome.exitCode === null) { chrome.kill("SIGTERM"); for (let i = 0; i < 50 && chrome.exitCode === null; i++) await sleep(100); if (chrome.exitCode === null) chrome.kill("SIGKILL"); }
  if (editor && !exitedEditor) editor.kill("SIGTERM");
  try { await relay?.close(); } catch {}
  if (pages) { pages.closeAllConnections?.(); await new Promise(r => pages.close(r)); }
  fs.rmSync(profile, { recursive: true, force: true });
}


const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
function decodePng(base64) {
  const png = PNG.sync.read(Buffer.from(base64, "base64"));
  const found = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
  return found ? found.data : null;
}

try {
  fs.mkdirSync(logs, { recursive: true });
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
    fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "LobbyFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
    // The WebGL build does not use the Editor-only Play mode entry or the file-driven reporter.
    fs.rmSync(path.join(project, "Assets", "Editor", "ControllerPlusLobbyEntry.cs"), { force: true });
    fs.rmSync(path.join(project, "Assets", "Scripts", "LobbyReporter.cs"), { force: true });
    const manifestFile = path.join(project, "Packages", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.dependencies["plus.controller.input"] = "file:" + pkg;
    manifest.dependencies["com.unity.inputsystem"] = inputSystemVersion;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    fs.rmSync(buildDir, { recursive: true, force: true });
    console.log("Building the WebGL player (this takes a while)...");
    const started = Date.now();
    const build = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-job-worker-count", "2", "-projectPath", project, "-buildTarget", "WebGL", "-executeMethod", "ControllerPlusLobbyWebGLBuild.Build", "-logFile", path.join(logs, "build.log")],
      { stdio: "ignore", timeout: 3000000, env: { ...process.env, CONTROLLER_PLUS_WEBGL_OUT: buildDir, ...(stripping ? { CONTROLLER_PLUS_WEBGL_STRIPPING: stripping } : {}) } });
    const ok = build.status === 0 && fs.existsSync(path.join(buildDir, "index.html"));
    record("Unity builds the WebGL player with the lobby (Input System " + inputSystemVersion + ")", ok, ok ? `${Math.round((Date.now() - started) / 1000)} s` : `exit ${build.status}; see ${path.join(logs, "build.log")}`);
    if (!ok) throw new Error("build failed");
    if (stripping) {
      const log = fs.readFileSync(path.join(logs, "build.log"), "utf8");
      const applied = /WEBGL MANAGED STRIPPING: (\w+)/.exec(log)?.[1];
      if (applied?.toLowerCase() !== stripping.toLowerCase())
        throw new Error("Unity did not apply the requested managed stripping level: " + stripping);
    }
  }
  if (buildOnly) throw Object.assign(new Error("build-only"), { quiet: true });

  relay = await startRoomRelay({ port });
  pages = pageServer();
  await new Promise((resolve, reject) => { pages.once("error", reject); pages.listen(port + 1, "127.0.0.1", resolve); });
  const pageOrigin = `http://127.0.0.1:${port + 1}`;

  fs.rmSync(profile, { recursive: true, force: true });
  chrome = spawn(chromePath, ["--headless=new", "--use-mock-keychain", "--password-store=basic", `--user-data-dir=${profile}`, `--remote-debugging-port=${port + 2}`, "--remote-debugging-address=127.0.0.1",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
  cdp = await cdpConnect(port + 2);
  cdp.on(m => {
    if (m.method === "Runtime.consoleAPICalled") {
      const text = (m.params.args || []).map(a => a.value ?? a.description ?? "").join(" ");
      if (text.startsWith("CPSMOKE ")) {
        try {
          const e = JSON.parse(text.slice(8));
          if (e.ev === "qr-chunk") { const target = [...log].reverse().find(x => x.ev === e.for); if (target) { target.qr = (target.qr || "") + e.data; target.qrGot = (target.qrGot || 0) + 1; } }
          else log.push(e);
        } catch { browserNotes.push("bad CPSMOKE line"); }
      }
      else if (m.params.type === "error" || m.params.type === "warning" || m.params.type === "assert") browserNotes.push(m.params.type + ": " + text.slice(0, 300));
    } else if (m.method === "Runtime.exceptionThrown") browserNotes.push("exception: " + (m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
  });
  await cdp.send("Runtime.enable"); await cdp.send("Network.enable"); await cdp.send("Page.enable");
  await cdp.send("Page.navigate", { url: `${pageOrigin}/index.html#relay=${encodeURIComponent(relay.origin)}` });

  let opened;
  await check("the WebGL player (WebAssembly) opens a room across origins and the host connection is welcomed", async () => {
    const start = await until(() => log.find(e => e.ev === "start"), 240000, "the player to start");
    if (start.platform !== "WebGLPlayer" || start.editor) throw new Error("not a WebGL player: " + JSON.stringify(start));
    if (!served.some(s => /^200 .*\.wasm$/.test(s))) throw new Error("the browser never fetched a .wasm file");
    opened = await until(() => log.find(e => e.ev === "opened" && e.qrGot === e.qrChunks) || log.find(e => e.ev === "failed"), 30000, "RoomOpened");
    if (opened.ev === "failed") throw new Error("failed: " + opened.message);
    await until(() => log.find(e => e.ev === "connection" && e.connected), 20000, "the host connection");
    const create = relay.creates[0];
    if (!create || create.origin !== pageOrigin) throw new Error("the relay saw origin " + create?.origin);
    if (relay.hostSockets !== 1) throw new Error("host sockets " + relay.hostSockets);
    return `Unity ${start.unity}; cross-origin create from ${create.origin}; code ${opened.joinCode}`;
  });
  if (!opened || opened.ev !== "opened") throw new Error("no room; cannot continue");

  await check("the on-screen pairing panel is drawn (screenshot saved; its QR region decodes)", async () => {
    await sleep(1500);
    await cdp.send("Emulation.setDeviceMetricsOverride", { width: 960, height: 600, deviceScaleFactor: 1, mobile: false });
    await sleep(1500);
    const shot = await cdp.send("Page.captureScreenshot", { format: "png" });
    const file = path.join(work, "pairing-panel.png");
    fs.writeFileSync(file, Buffer.from(shot.data, "base64"));
    const png = PNG.sync.read(Buffer.from(shot.data, "base64"));
    const found = jsQR(new Uint8ClampedArray(png.data), png.width, png.height);
    if (!found) throw new Error("no QR code found in the screenshot " + file);
    if (found.data !== opened.joinURL + "&via=qr") throw new Error("the on-screen QR decodes to " + found.data);
    return `${file}; the QR on screen decodes to the join link`;
  });

  await check("the QR texture drawn by the player decodes to the join link", async () => {
    const text = decodePng(opened.qr);
    if (text !== opened.joinURL + "&via=qr") throw new Error("decoded " + text);
    return `${text.length} characters`;
  });

  const A = Session.fromQR(opened.joinURL, { ...phoneOptions, name: "Ann" });
  const B = Session.fromQR(opened.joinURL, { ...phoneOptions, name: "Ben" });
  phones.push(A, B);
  await A.connect(); await B.connect();
  const idA = A.playerId, idB = B.playerId;
  const latest = id => log.filter(e => e.ev === "pad" && e.id === id).pop();
  await check("two phones get distinct Gamepads and independent input", async () => {
    await until(() => log.filter(e => e.ev === "joined").length >= 2, 10000, "two joins");
    const input = NEUTRAL(); input.axes[0] = 1; A.input(input, true);
    await until(() => latest(idA)?.x > 0.9, 5000, "A's stick");
    if ((latest(idB)?.x || 0) !== 0) throw new Error("B moved");
    A.input(NEUTRAL(), true);
    return `${idA} and ${idB}`;
  });

  await check("rotating from the page replaces the link and QR, clears the typed code and refuses the old link", async () => {
    const m = mark();
    const input = NEUTRAL(); input.buttons[3] = 1; A.input(input, true); await sleep(150); A.input(NEUTRAL(), true);
    const next = await until(() => after(m, e => e.ev === "invitation" && e.qrGot === e.qrChunks), 8000, "InvitationChanged");
    if (next.joinURL === opened.joinURL || next.joinCode !== "") throw new Error("link or code did not change");
    if (decodePng(next.qr) !== next.joinURL + "&via=qr") throw new Error("the new QR does not decode to the new link");
    const old = Session.fromQR(opened.joinURL, { ...phoneOptions, name: "Old" }); phones.push(old);
    if (await old.connect().then(() => true, () => false)) throw new Error("the old link was accepted");
    const fresh = Session.fromQR(next.joinURL, { ...phoneOptions, name: "Cy" }); phones.push(fresh);
    await fresh.connect();
    opened = { ...opened, joinURL: next.joinURL };
    return "new link works, old link refused";
  });

  await check("CloseRoom from the page ends the room on the relay and removes the Gamepads", async () => {
    const m = mark();
    const input = NEUTRAL(); input.buttons[1] = 1; A.input(input, true); await sleep(150); A.input(NEUTRAL(), true);
    await until(() => after(m, e => e.ev === "closed"), 8000, "RoomClosed");
    await until(() => relay.rooms.size === 0, 8000, "the relay to end the room");
    const late = Session.fromQR(opened.joinURL, { ...phoneOptions, name: "Late" }); phones.push(late);
    if (await late.connect().then(() => true, () => false)) throw new Error("joined an ended room");
    return "ended; later joins refused";
  });

  const secret = relay.creates.length;
  const tokens = [...[]];
  const bad = browserNotes.filter(n => !/^warning: .*(WebGL|swiftshader|GPU|GL Driver)/i.test(n));
  record("the page logged no uncaught exceptions or console errors", !bad.some(n => !n.startsWith("warning")), bad.length ? bad.slice(0, 5).join(" | ") : "clean");
  void secret; void tokens;
} catch (error) {
  if (!error.quiet) record("harness", false, scrub(error.message));
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "lobby-webgl-result.json"), JSON.stringify({ at: new Date().toISOString(), passed: results.length - failed, failed, results, served: served.slice(0, 40), browserNotes: browserNotes.slice(0, 40) }, null, 2));
  fs.writeFileSync(path.join(work, "lobby-webgl-events.jsonl"), log.map(e => JSON.stringify({ ...e, qr: e.qr ? "<png>" : undefined })).join("\n") + "\n");
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
