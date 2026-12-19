#!/usr/bin/env node
// Cold-install check for the Unity package. A real Unity Editor (batchmode) installs the packed .tgz through
// Package Manager into a blank project whose path has spaces, imports both samples through Package Manager's own
// sample API, then plays the imported Phone Dots scene against a local room relay and two Node phone sessions.
//
//   node scripts/unity-install-check.mjs --unity "<Unity.app>/Contents/MacOS/Unity" [--work DIR] [--port 49230]
//        [--relay-module FILE]   (default: scripts/unity-lobby-relay.mjs, the in-memory relay used by the lobby tests)
//        [--keep]                (reuse the blank project from an earlier run)
//
// It makes its own project under --work, opens no other project, and uses ports N and N+1 on 127.0.0.1.
// Needs a licensed Editor and network access for the first project creation only. Active Input Handling is set to
// Both in the test project before Play, which is what a developer does after the warning (the check does not
// exercise the confirmation dialog of the Editor menu item).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocket } from "ws";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { joinURL } from "../src/protocol.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const option = (name, env) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : env ? process.env[env] : undefined; };
const unity = option("--unity", "UNITY_EDITOR_BINARY");
const work = path.resolve(option("--work", "CONTROLLER_PLUS_INSTALL_WORK") || path.join(os.tmpdir(), "controller-plus-unity-install"));
const port = Number(option("--port", "CONTROLLER_PLUS_INSTALL_PORT") || 49230);
const relayModule = path.resolve(option("--relay-module") || path.join(root, "scripts", "unity-lobby-relay.mjs"));
if (!unity || !fs.existsSync(unity)) { console.error("Pass --unity with the Unity executable (Unity.app/Contents/MacOS/Unity)."); process.exit(2); }
if (!fs.existsSync(relayModule)) { console.error("The room relay module is missing: " + relayModule); process.exit(2); }

const projectRoot = path.join(work, "my project"); // a space on purpose
const project = path.join(projectRoot, "Blank Game");
const logs = path.join(work, "logs"), dist = path.join(work, "dist");
const eventLog = path.join(logs, "install.jsonl");
const pkgJson = JSON.parse(fs.readFileSync(path.join(root, "integrations", "unity", "package.json"), "utf8"));
const tarball = path.join(dist, `controller-plus-unity-${pkgJson.version}.tgz`);
const results = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
async function check(name, fn) { try { record(name, true, (await fn()) || ""); } catch (e) { record(name, false, e.message); } }
const events = () => { try { return fs.readFileSync(eventLog, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const mark = () => events().length;
async function until(fn, ms, what) { const end = Date.now() + ms; for (;;) { const v = fn(); if (v) return v; if (Date.now() > end) throw new Error("Timed out waiting for " + what); await sleep(40); } }
const latestPad = id => events().filter(e => e.ev === "pad" && e.id === id).pop();
const held = i => { const c = NEUTRAL(); c.buttons[i] = 1; return c; };
async function tap(phone) { phone.input(held(0), true); await sleep(120); phone.input(NEUTRAL(), true); await sleep(120); }

function editor(extraArgs, env, logName) {
  return spawn(unity, ["-batchmode", "-nographics", ...extraArgs, "-projectPath", project, "-logFile", path.join(logs, logName)], { env: { ...process.env, ...env }, stdio: "ignore" });
}
function editorSync(extraArgs, env, logName, timeout = 900000) {
  return spawnSync(unity, ["-batchmode", "-nographics", "-quit", ...extraArgs, "-projectPath", project, "-logFile", path.join(logs, logName)], { env: { ...process.env, ...env }, stdio: "ignore", timeout }).status;
}
const logText = name => { try { return fs.readFileSync(path.join(logs, name), "utf8"); } catch { return ""; } };
function exited(proc) { return new Promise(r => { if (proc.exitCode !== null) return r(proc.exitCode); proc.once("exit", c => r(c)); }); }
function walk(dir, out = []) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) walk(p, out); else out.push(p); } return out; }

let relay, host, server, proc;
try {
  fs.mkdirSync(logs, { recursive: true }); fs.mkdirSync(dist, { recursive: true });

  // 1. A blank project made by the Editor.
  if (!fs.existsSync(path.join(project, "ProjectSettings", "ProjectVersion.txt")) || !args.includes("--keep")) {
    fs.rmSync(projectRoot, { recursive: true, force: true }); fs.mkdirSync(projectRoot, { recursive: true });
    console.log("Creating a blank Unity project (the first run takes a while)...");
    const s = spawnSync(unity, ["-batchmode", "-nographics", "-quit", "-createProject", project, "-logFile", path.join(logs, "create.log")], { stdio: "ignore", timeout: 600000 }).status;
    if (s !== 0) throw new Error(`Unity could not create a project (exit ${s}); see ${path.join(logs, "create.log")}`);
  }
  const blank = JSON.parse(fs.readFileSync(path.join(project, "Packages", "manifest.json"), "utf8"));
  const version = /m_EditorVersion: (\S+)/.exec(fs.readFileSync(path.join(project, "ProjectSettings", "ProjectVersion.txt"), "utf8"))[1];
  console.log(`Editor ${version}; blank manifest has com.unity.inputsystem: ${"com.unity.inputsystem" in blank.dependencies ? blank.dependencies["com.unity.inputsystem"] : "no"}`);

  // 2. The tarball, as a developer receives it: package folder at the archive root, no test fixtures.
  await check("packs the .tgz with the package at its root and the samples inside", async () => {
    const staging = fs.mkdtempSync(path.join(os.tmpdir(), "cp-unity-pack-"));
    try {
      fs.cpSync(path.join(root, "integrations", "unity"), path.join(staging, "package"), { recursive: true, filter: s => !s.includes("Tests~") && !s.endsWith(".DS_Store") });
      const t = spawnSync("tar", ["-czf", tarball, "-C", staging, "package"], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
      if (t.status !== 0) throw new Error("tar failed");
    } finally { fs.rmSync(staging, { recursive: true, force: true }); }
    const list = spawnSync("tar", ["-tzf", tarball], { encoding: "utf8" }).stdout.split("\n");
    for (const need of ["package/package.json", "package/Runtime/ControllerPlusInput.cs", "package/Samples~/PhoneDots/PhoneDotsScene.unity", "package/Samples~/ExistingGame/PhoneSeats.cs"]) if (!list.includes(need)) throw new Error("missing " + need);
    return `${path.basename(tarball)} (${fs.statSync(tarball).size} bytes)`;
  });

  // 3. The opt-in installer, run twice.
  await check("the installer adds one relative file: line, and a second run changes nothing", async () => {
    const before = fs.readFileSync(path.join(project, "Packages", "manifest.json"), "utf8");
    const r1 = spawnSync(process.execPath, [path.join(root, "scripts", "unity-install.mjs"), "--project", project, "--tarball", tarball], { encoding: "utf8" });
    if (r1.status !== 0) throw new Error(r1.stderr + r1.stdout);
    const after = fs.readFileSync(path.join(project, "Packages", "manifest.json"), "utf8");
    const r2 = spawnSync(process.execPath, [path.join(root, "scripts", "unity-install.mjs"), "--project", project, "--tarball", tarball], { encoding: "utf8" });
    if (!/Nothing to change/.test(r2.stdout) || fs.readFileSync(path.join(project, "Packages", "manifest.json"), "utf8") !== after) throw new Error("second run changed the manifest");
    const b = JSON.parse(before), a = JSON.parse(after);
    const added = Object.keys(a.dependencies).filter(k => !(k in b.dependencies));
    if (added.join() !== "plus.controller.input") throw new Error("added " + added);
    return a.dependencies["plus.controller.input"];
  });

  // 4. Unity resolves it. The fixture's Editor script is copied first; it does not reference the samples yet.
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "InstallFixture", "Assets", "Editor"), path.join(project, "Assets", "Editor"), { recursive: true });
  fs.rmSync(path.join(project, "Assets", "Samples"), { recursive: true, force: true });
  const importExit = editorSync(["-executeMethod", "ControllerPlusInstallEntry.ImportSamples"], {}, "import.log");
  const importLog = logText("import.log");
  await check("Package Manager installs the tarball and the Editor compiles with no errors", async () => {
    if (importExit !== 0) throw new Error(`Unity exit ${importExit}; see ${path.join(logs, "import.log")}`);
    if (/error CS\d+/.test(importLog)) throw new Error(importLog.split("\n").find(l => /error CS\d+/.test(l)));
    const lock = JSON.parse(fs.readFileSync(path.join(project, "Packages", "packages-lock.json"), "utf8")).dependencies;
    const entry = lock["plus.controller.input"], input = lock["com.unity.inputsystem"];
    if (!entry || entry.source !== "local-tarball") throw new Error("lock entry " + JSON.stringify(entry));
    if (!input) throw new Error("the Input System was not resolved");
    if (!fs.readdirSync(path.join(project, "Library", "PackageCache")).some(d => d.startsWith("plus.controller.input@"))) throw new Error("package is not in PackageCache");
    return `plus.controller.input source ${entry.source}; Input System ${input.version} (${input.source})`;
  });
  await check("both samples import through Package Manager and the scene file lands in Assets", async () => {
    if (!/samples found: .*Phone Dots.*Add phones to an existing game/.test(importLog)) throw new Error("sample list: " + (/samples found:.*/.exec(importLog) || [""])[0]);
    if ((importLog.match(/-> ok at/g) || []).length !== 2) throw new Error("not both imports ok");
    const files = walk(path.join(project, "Assets", "Samples")).map(f => path.relative(project, f));
    for (const need of ["PhoneDotsScene.unity", "PhoneDotsScene.unity.meta", "PhoneDots.cs", "PhoneSeats.cs", "SeatsExample.cs", "PhoneDotsSetup.cs"]) if (!files.some(f => f.endsWith("/" + need))) throw new Error("missing " + need);
    return files.length + " files under Assets/Samples";
  });
  const scene = walk(path.join(project, "Assets", "Samples")).find(f => f.endsWith("PhoneDotsScene.unity"));

  // 5. Compile the imported samples with the reporter (needs the imported sample types).
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "InstallFixture", "Assets", "Scripts"), path.join(project, "Assets", "Scripts"), { recursive: true });
  const settingsFile = path.join(project, "ProjectSettings", "ProjectSettings.asset");
  fs.writeFileSync(settingsFile, fs.readFileSync(settingsFile, "utf8").replace(/activeInputHandler: \d/, "activeInputHandler: 2"));

  // 6. Play the imported scene against the local room relay.
  const { startRoomRelay } = await import(pathToFileURL(relayModule).href);
  relay = await startRoomRelay({ port });
  fs.rmSync(eventLog, { force: true });
  const env = { CONTROLLER_PLUS_INSTALL_LOG: eventLog, CONTROLLER_PLUS_SCENE: scene, CONTROLLER_PLUS_RELAY_ORIGIN: relay.origin };
  proc = editor(["-executeMethod", "ControllerPlusInstallEntry.PlayImportedScene"], env, "play-room.log");
  console.log("Unity started; compiling the samples and entering Play mode...");
  const phones = [];
  const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
  await check("Play in the imported scene opens a room with no wiring, a code and a QR", async () => {
    await until(() => events().find(e => e.ev === "start"), 420000, "Play mode (see " + path.join(logs, "play-room.log") + ")");
    const start = events().find(e => e.ev === "start");
    if (!start.hasHub || !start.hasDots || !start.inputSystem) throw new Error("scene state " + JSON.stringify(start));
    const lobby = await until(() => events().find(e => e.ev === "lobby" && e.ready), 30000, "a ready lobby");
    if (!/^[A-Z0-9]{4,10}$/.test(lobby.code) || !lobby.hasUrl || lobby.qr < 21) throw new Error("lobby " + JSON.stringify(lobby));
    if (relay.creates.length !== 1 || relay.creates[0].game.id !== "phone-dots" || relay.creates[0].maxPlayers !== 4) throw new Error("create request " + JSON.stringify(relay.creates));
    return `code ${lobby.code}, QR ${lobby.qr}px, ${relay.creates[0].game.name} for ${relay.creates[0].maxPlayers}`;
  });
  const room = [...relay.rooms.values()][0];
  const url = room && joinURL(relay.origin, room.id, room.joinToken, { path: "/relay/ws" });
  let A, B;
  if (url) {
    A = Session.fromQR(url, { ...phoneOptions, name: "Ann" }); B = Session.fromQR(url, { ...phoneOptions, name: "Ben" });
    phones.push(A, B); await A.connect(); await B.connect();
    await check("two phones get two Gamepads; each stick and press reaches only its own box", async () => {
      await until(() => events().filter(e => e.ev === "joined").length >= 2, 15000, "two joins");
      const ids = new Set(events().filter(e => e.ev === "joined").map(e => e.id));
      if (!ids.has(A.playerId) || !ids.has(B.playerId) || ids.size !== 2) throw new Error("ids " + [...ids]);
      const m = mark();
      const c = NEUTRAL(); c.axes[0] = 1; A.input(c, true);
      await until(() => latestPad(A.playerId)?.x > 0.9, 5000, "A's stick");
      if ((latestPad(B.playerId)?.x || 0) !== 0) throw new Error("B moved");
      A.input(NEUTRAL(), true);
      const a0 = latestPad(A.playerId).sample.presses, b0 = latestPad(B.playerId).sample.presses;
      await tap(A); await tap(B); await tap(B);
      await until(() => latestPad(A.playerId).sample.presses === a0 + 1 && latestPad(B.playerId).sample.presses === b0 + 2, 5000, "the sample's counters");
      return `A ${a0}->${latestPad(A.playerId).sample.presses}, B ${b0}->${latestPad(B.playerId).sample.presses}`;
    });
  }
  fs.writeFileSync(eventLog + ".quit", "");
  await Promise.race([exited(proc), sleep(60000)]); if (proc.exitCode === null) proc.kill("SIGTERM");
  for (const p of phones) try { p.close(); } catch {}
  const secrets = [room?.hostToken, room?.joinToken].filter(Boolean);
  await check("no host or join token is in the Assets, ProjectSettings, Packages manifest or the test log", async () => {
    const files = [...walk(path.join(project, "Assets")), ...walk(path.join(project, "ProjectSettings")), path.join(project, "Packages", "manifest.json"), eventLog].filter(f => fs.statSync(f).isFile());
    for (const f of files) { const text = fs.readFileSync(f, "latin1"); for (const s of secrets) if (text.includes(s)) throw new Error("token found in " + path.relative(project, f)); }
    return `${files.length} files, ${secrets.length} tokens searched`;
  });
  await relay.close(); relay = null;

  // 7. The developer-owned path still works: a session file makes Phone Dots connect there and open no room.
  fs.rmSync(eventLog, { force: true });
  const hostPort = port + 1;
  server = http.createServer(async (req, res) => { try { if (await serveControllerAssets(req, res)) return; res.writeHead(404); res.end(); } catch { res.writeHead(500); res.end(); } });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(hostPort, "127.0.0.1", resolve); });
  host = new ControllerHost({ server, origin: `http://127.0.0.1:${hostPort}`, game: { id: "install-check", name: "Install check", controls: { primary: "jump", move: ["stick.left", "dpad"] } }, maxPlayers: 4 });
  const sessionFile = path.join(work, "session.json");
  fs.writeFileSync(sessionFile, JSON.stringify(host.credentials()), { mode: 0o600 });
  relay = await startRoomRelay({ port });
  proc = editor(["-executeMethod", "ControllerPlusInstallEntry.PlayImportedScene"], { ...env, CONTROLLER_PLUS_RELAY_ORIGIN: relay.origin, CONTROLLER_PLUS_SESSION_FILE: sessionFile }, "play-session.log");
  await check("with a session file, Phone Dots connects to that host and opens no room", async () => {
    await until(() => events().find(e => e.ev === "connection" && e.connected), 420000, "a connection to the Node host");
    const C = Session.fromQR(host.credentials().joinURL, { ...phoneOptions, name: "Cy" }); phones.push(C); await C.connect();
    await until(() => events().find(e => e.ev === "joined"), 15000, "the phone joining");
    await tap(C);
    await until(() => latestPad(C.playerId)?.sample?.presses === 1, 5000, "the sample's counter");
    if (relay.creates.length !== 0) throw new Error("a room was opened anyway");
    if (events().some(e => e.ev === "lobby")) throw new Error("a lobby component appeared");
    return "direct Connect, 1 press counted, 0 rooms created";
  });
  fs.writeFileSync(eventLog + ".quit", "");
  await Promise.race([exited(proc), sleep(60000)]); if (proc.exitCode === null) proc.kill("SIGTERM");

  // 8. The recipe from docs/unity.md (PhoneSeats and SeatsExample on one new GameObject, no scene saved).
  try { await relay.close(); } catch {} 
  relay = await startRoomRelay({ port });
  fs.rmSync(eventLog, { force: true });
  proc = editor(["-executeMethod", "ControllerPlusInstallEntry.PlayRecipe"], { CONTROLLER_PLUS_INSTALL_LOG: eventLog, CONTROLLER_PLUS_RELAY_ORIGIN: relay.origin }, "play-recipe.log");
  await check("the docs recipe opens a room, seats two phones, and Buzz reaches only the phone it names", async () => {
    await until(() => events().find(e => e.ev === "lobby" && e.ready), 420000, "the recipe's lobby (see " + path.join(logs, "play-recipe.log") + ")");
    if (relay.creates.length !== 1 || relay.creates[0].game.id !== "my-game" || relay.creates[0].maxPlayers !== 4) throw new Error("create request " + JSON.stringify(relay.creates));
    const r = [...relay.rooms.values()][0];
    const link = joinURL(relay.origin, r.id, r.joinToken, { path: "/relay/ws" });
    const D = Session.fromQR(link, { ...phoneOptions, name: "Dee" }), E = Session.fromQR(link, { ...phoneOptions, name: "Eli" });
    phones.push(D, E); await D.connect(); await E.connect();
    await until(() => events().filter(e => e.ev === "joined").length >= 2, 15000, "two seats");
    await until(() => events().filter(e => e.ev === "cubes").pop()?.count === 2, 5000, "two cubes (one per seat)");
    await tap(D);
    await until(() => relay.commands.some(c => c.command === "feedback"), 5000, "feedback commands");
    const fb = relay.commands.filter(c => c.command === "feedback");
    if (fb.some(c => c.payload.playerId !== D.playerId)) throw new Error("feedback reached " + fb.map(c => c.payload.playerId));
    return `${fb.length} feedback commands, all for ${D.playerId}; 2 cubes`;
  });
  fs.writeFileSync(eventLog + ".quit", "");
  await Promise.race([exited(proc), sleep(60000)]); if (proc.exitCode === null) proc.kill("SIGTERM");
} catch (e) {
  record("the check ran to completion", false, e.message);
} finally {
  if (proc && proc.exitCode === null) proc.kill("SIGTERM");
  try { host?.close?.(); } catch {}
  try { server?.close(); } catch {}
  try { await relay?.close(); } catch {}
}
const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed. Logs: ${logs}`);
process.exit(failed.length ? 1 : 0);
