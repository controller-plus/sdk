#!/usr/bin/env node
// Unity WebGL routing test. Builds a WebGL player in which three ControllerPlusInput components live on three GameObjects (two share the
// name "Twin"), each connected to its own real local Node ControllerHost, and drives it in headless Chrome. It proves that the browser's
// frames reach exactly the component whose socket they came from, also after the game renames its objects, and that closing or destroying
// a component removes its private receiver. Builds with the managed stripping level you pass (use high to prove the callbacks survive).
//
//   node scripts/unity-webgl-routing-smoke.mjs --unity "<Unity.app>/Contents/MacOS/Unity" --work DIR --inputsystem-version 6.7.0 [--stripping high]
//        [--port 49253] [--chrome PATH] [--source DIR] [--skip-build]
//
// Ports N, N+1, N+2 (three hosts), N+3 (page server), N+4 (Chrome DevTools) on 127.0.0.1. Host tokens travel in memory and in the page fragment only.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_SMOKE_WORK") || path.join(os.tmpdir(), "controller-plus-unity-routing"));
const port = Number(option("--port", "CONTROLLER_PLUS_SMOKE_PORT") || 49253);
const chromePath = option("--chrome", "CONTROLLER_PLUS_CHROME") || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const inputSystemVersion = option("--inputsystem-version", "CONTROLLER_PLUS_INPUT_SYSTEM_VERSION");
const stripping = option("--stripping", "CONTROLLER_PLUS_WEBGL_STRIPPING");
const source = option("--source") ? path.resolve(option("--source")) : root;
const skipBuild = args.includes("--skip-build");
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }
if (!inputSystemVersion) { console.error("Pass --inputsystem-version (for example 6.7.0 on Unity 6000.7)."); process.exit(2); }

const project = path.join(work, "project"), logs = path.join(work, "logs"), buildDir = path.join(work, "webgl"), profile = path.join(work, "chrome-profile");
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
const secrets = [];
const scrub = text => secrets.reduce((t, s) => (s ? t.split(s).join("<token>") : t), String(text));
const log = [], browserNotes = [];
async function until(check, ms, what) {
  const end = Date.now() + ms;
  for (;;) { const v = check(); if (v) return v; if (Date.now() > end) throw new Error("Timed out waiting for " + what); await sleep(40); }
}
const mark = () => log.length;
const since = (m, pred) => log.slice(m).filter(pred);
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


const commands = [];
const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
let hosts = [], hostServers = [], pages, editor, chrome, cdp;
const phones = [];
async function cleanup() {
  for (const p of phones) { try { p.close(); } catch {} }
  try { cdp?.close(); } catch {}
  if (chrome && chrome.exitCode === null) { chrome.kill("SIGTERM"); for (let i = 0; i < 50 && chrome.exitCode === null; i++) await sleep(100); if (chrome.exitCode === null) chrome.kill("SIGKILL"); }
  for (const h of hosts) { try { await h.close(); } catch {} }
  for (const s of [...hostServers, pages]) if (s) { s.closeAllConnections?.(); await new Promise(r => s.close(r)); }
  fs.rmSync(profile, { recursive: true, force: true });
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
    fs.cpSync(path.join(source, "integrations", "unity"), pkg, { recursive: true, filter: s => !s.includes("Tests~") });
    fs.rmSync(path.join(project, "Assets", "Scripts"), { recursive: true, force: true });
    fs.rmSync(path.join(project, "Assets", "Editor"), { recursive: true, force: true });
    fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "RoutingFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
    const manifestFile = path.join(project, "Packages", "manifest.json");
    const manifest = JSON.parse(fs.readFileSync(manifestFile, "utf8"));
    manifest.dependencies["plus.controller.input"] = "file:" + pkg;
    manifest.dependencies["com.unity.inputsystem"] = inputSystemVersion;
    fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2));
    fs.rmSync(buildDir, { recursive: true, force: true });
    console.log("Building the WebGL player (this takes a while)...");
    const started = Date.now();
    const build = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-job-worker-count", "2", "-projectPath", project, "-buildTarget", "WebGL", "-executeMethod", "ControllerPlusRoutingBuild.Build", "-logFile", path.join(logs, "build.log")],
      { stdio: "ignore", timeout: 3000000, env: { ...process.env, CONTROLLER_PLUS_WEBGL_OUT: buildDir, ...(stripping ? { CONTROLLER_PLUS_WEBGL_STRIPPING: stripping } : {}) } });
    const ok = build.status === 0 && fs.existsSync(path.join(buildDir, "index.html"));
    const level = (fs.existsSync(path.join(logs, "build.log")) ? fs.readFileSync(path.join(logs, "build.log"), "utf8").match(/WEBGL MANAGED STRIPPING: (\w+)/) : null)?.[1];
    record(`Unity builds the WebGL routing player (managed stripping ${level || stripping || "default"})`, ok, ok ? `${Math.round((Date.now() - started) / 1000)} s` : `exit ${build.status}; see ${path.join(logs, "build.log")}`);
    if (!ok) throw new Error("build failed");
  }

  const pageOrigin = `http://127.0.0.1:${port + 3}`;
  const credentials = [];
  for (let i = 0; i < 3; i++) {
    const server = http.createServer(async (req, res) => { try { if (await serveControllerAssets(req, res)) return; res.writeHead(404); res.end(); } catch { res.writeHead(500); res.end(); } });
    await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port + i, "127.0.0.1", resolve); });
    hostServers.push(server);
    const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port + i}`, allowedOrigins: [pageOrigin], game: { id: "unity-routing-" + "abc"[i], name: "Routing " + "ABC"[i], controls: { primary: "jump", move: ["stick.left", "dpad"] } }, maxPlayers: 4 });
    hosts.push(host); credentials.push(host.credentials()); secrets.push(credentials[i].hostToken);
  }
  pages = http.createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    if (url.pathname === "/cmd") { res.writeHead(200, { "content-type": "text/plain", "cache-control": "no-store" }); return res.end(commands.shift() || ""); }
    const file = path.join(buildDir, path.normalize(decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname)));
    if (!file.startsWith(buildDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { served.push("404 " + url.pathname); res.writeHead(404); res.end(); return; }
    served.push("200 " + url.pathname);
    res.writeHead(200, { "content-type": mime[path.extname(file)] || "application/octet-stream", "content-length": fs.statSync(file).size, "cache-control": "no-store" });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve, reject) => { pages.once("error", reject); pages.listen(port + 3, "127.0.0.1", resolve); });

  fs.rmSync(profile, { recursive: true, force: true });
  chrome = spawn(chromePath, ["--headless=new", "--use-mock-keychain", "--password-store=basic", `--user-data-dir=${profile}`, `--remote-debugging-port=${port + 4}`, "--remote-debugging-address=127.0.0.1",
    "--no-first-run", "--no-default-browser-check", "--disable-extensions", "--disable-sync", "--mute-audio", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "about:blank"], { stdio: "ignore" });
  cdp = await cdpConnect(port + 4);
  cdp.on(m => {
    if (m.method === "Runtime.consoleAPICalled") {
      const text = scrub((m.params.args || []).map(a => a.value ?? a.description ?? "").join(" "));
      if (text.startsWith("CPSMOKE ")) { try { log.push(JSON.parse(text.slice(8))); } catch { browserNotes.push("bad CPSMOKE line"); } }
      else if (m.params.type === "error" || m.params.type === "warning" || m.params.type === "assert") browserNotes.push(m.params.type + ": " + text.slice(0, 300));
    } else if (m.method === "Runtime.exceptionThrown") browserNotes.push("exception: " + scrub(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text).slice(0, 300));
  });
  await cdp.send("Runtime.enable"); await cdp.send("Network.enable"); await cdp.send("Page.enable");
  const part = (c, i) => encodeURIComponent([c.endpoint, c.room, c.hostToken].map(encodeURIComponent).join("|"));
  const fragment = ["a", "b", "c"].map((k, i) => `${k}=${part(credentials[i], i)}`).join("&");
  await cdp.send("Page.navigate", { url: `${pageOrigin}/index.html#${fragment}` });

  const slotOf = { A: 0, B: 1, C: 2 };
  async function join(slot, name) {
    const phone = Session.fromQR(credentials[slotOf[slot]].joinURL, { ...phoneOptions, name }); phones.push(phone); await phone.connect(); return phone;
  }
  async function command(text) {
    const m = mark(); commands.push(text);
    return until(() => log.slice(m).find(e => e.ev === "cmd" && e.cmd === text), 10000, "the player to run " + text);
  }
  await check("the player starts in Chrome and its three components connect to their own hosts", async () => {
    const start = await until(() => log.find(e => e.ev === "start"), 240000, "the player to start");
    if (start.platform !== "WebGLPlayer") throw new Error("not a WebGL player: " + JSON.stringify(start));
    for (const s of ["A", "B", "C"]) await until(() => log.find(e => e.ev === "connection" && e.slot === s && e.connected), 30000, "slot " + s + " to connect");
    const c = await command("count");
    if (c.receivers !== 3) throw new Error("receivers " + c.receivers);
    return `Unity ${start.unity}; names ${c.names}; ${c.receivers} private receivers`;
  });

  const seats = {};
  await check("two components named Twin and one named Solo each get only their own host's phone", async () => {
    const pa = await join("A", "Ann"), pb = await join("B", "Ben"), pc = await join("C", "Cy");
    seats.A = pa.playerId; seats.B = pb.playerId; seats.C = pc.playerId;
    await until(() => ["A", "B", "C"].every(s => log.some(e => e.ev === "joined" && e.slot === s)), 15000, "a join in every component");
    for (const s of ["A", "B", "C"]) {
      const joins = log.filter(e => e.ev === "joined" && e.slot === s);
      if (joins.length !== 1 || joins[0].id !== seats[s]) throw new Error(`slot ${s} saw ${JSON.stringify(joins.map(j => j.id))}, wanted ${seats[s]}`);
    }
    return `A ${seats.A}, B ${seats.B}, C ${seats.C}; one join each`;
  });
  await check("input from one phone reaches only its own component", async () => {
    const m = mark();
    const pb = phones[1]; const input = NEUTRAL(); input.axes[0] = 1; pb.input(input, true);
    await until(() => log.slice(m).find(e => e.ev === "input" && e.slot === "B" && e.x > 0.9), 5000, "B's input");
    await sleep(300);
    if (since(m, e => e.ev === "input" && e.slot !== "B").length) throw new Error("another component saw it");
    pb.input(NEUTRAL(), true);
    return "slot B only";
  });
  await check("renaming every object to one name keeps routing working for new phones", async () => {
    const c = await command("rename Same");
    const pa = await join("A", "Ann2"), pb = await join("B", "Ben2"), pc = await join("C", "Cy2");
    await until(() => ["A", "B", "C"].every(s => log.filter(e => e.ev === "joined" && e.slot === s).length === 2), 15000, "a second join in every component");
    for (const [s, p] of [["A", pa], ["B", pb], ["C", pc]]) {
      const ids = log.filter(e => e.ev === "joined" && e.slot === s).map(e => e.id);
      if (ids[1] !== p.playerId) throw new Error(`slot ${s} saw ${ids}, wanted ${p.playerId} second`);
    }
    return `names after rename ${c.names}`;
  });
  await check("renaming one object while connected does not lose its frames", async () => {
    await command("rename-one A Renamed-While-Connected");
    const m = mark(); const input = NEUTRAL(); input.axes[0] = -1; phones[3].input(input, true);
    await until(() => log.slice(m).find(e => e.ev === "input" && e.slot === "A" && e.x < -0.9), 5000, "A's input after the rename");
    phones[3].input(NEUTRAL(), true);
    return "slot A still receives";
  });
  await check("closing one component and destroying another remove their receivers, and the third keeps working", async () => {
    await command("close A");
    const c = await command("destroy B");
    if (c.receivers !== 1) throw new Error("receivers " + c.receivers);
    const m = mark(); const pc = await join("C", "Cy3");
    await until(() => log.slice(m).find(e => e.ev === "joined" && e.slot === "C" && e.id === pc.playerId), 8000, "C's third join");
    await sleep(500);
    if (since(m, e => e.ev === "joined" && e.slot !== "C").length) throw new Error("a closed or destroyed component got a join");
    return "1 receiver left; slot C joined again";
  });
  await check("a closed component connects again through a new receiver", async () => {
    const c = await command("reconnect A a");
    if (c.receivers !== 2) throw new Error("receivers " + c.receivers);
    await until(() => log.filter(e => e.ev === "connection" && e.slot === "A" && e.connected).length >= 2, 15000, "A to connect again");
    const m = mark(); const p = await join("A", "Ann3");
    await until(() => log.slice(m).find(e => e.ev === "joined" && e.slot === "A" && e.id === p.playerId), 8000, "A's join after reconnecting");
    return "2 receivers (A and C); A routed again";
  });
  const bad = browserNotes.filter(n => !/^warning: .*(WebGL|swiftshader|GPU|GL Driver)/i.test(n));
  record("the page logged no uncaught exceptions or console errors (a SendMessage to a missing object would show here)", !bad.some(n => !n.startsWith("warning")), bad.length ? bad.slice(0, 5).join(" | ") : "clean");
} catch (error) {
  record("harness", false, scrub(error.message));
} finally {
  await cleanup();
  const failed = results.filter(r => !r.ok).length;
  fs.writeFileSync(path.join(work, "routing-result.json"), JSON.stringify({ at: new Date().toISOString(), source, stripping: stripping || "default", passed: results.length - failed, failed, results, browserNotes: browserNotes.slice(0, 40) }, null, 2));
  fs.writeFileSync(path.join(work, "routing-events.jsonl"), log.map(e => JSON.stringify(e)).join("\n") + "\n");
  console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
  process.exitCode = failed ? 1 : 0;
}
