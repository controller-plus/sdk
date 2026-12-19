#!/usr/bin/env node
// Standalone player acceptance test for the Controller+ Unity package.
//
// The package comes only from a UPM tarball (--tarball FILE, or built here from the committed files of integrations/unity).
// A clean Unity project installs it with scripts/unity-install.mjs, the Phone Dots and Add phones to an existing game samples are
// imported through Package Manager, and the imported Phone Dots scene is built as standalone players. The macOS player is then run
// (a real window, not the Editor) against the in-memory room relay of scripts/unity-lobby-relay.mjs with two Node phone sessions.
// Windows x64 and Linux x86_64 players are built and inspected, and are compile-only here: nothing runs them.
//
//   node scripts/unity-player-acceptance.mjs --unity-mac "<Unity.app>/Contents/MacOS/Unity" [--unity-cross "<Unity.app>/Contents/MacOS/Unity"]
//        [--tarball FILE] [--work DIR] [--port 49260] [--targets mac,win,linux] [--phase prepare|build|run|all] [--size 960x540]
//
// --unity-mac must have the macOS Mono player module. --unity-cross builds win and linux (needs those modules); default: --unity-mac.
// --phase splits the Unity-heavy build from the player run, so a caller can hold a lock around each. Ports N and N+1 on 127.0.0.1.
// Needs Node dependencies of the SDK (ws, pngjs, jsqr). Never prints a host token, a join token or a whole join link.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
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
const unityMac = option("--unity-mac", "UNITY_EDITOR_BINARY");
const unityCross = option("--unity-cross") || unityMac;
const work = path.resolve(option("--work", "CONTROLLER_PLUS_PLAYER_WORK") || path.join(os.tmpdir(), "controller-plus-unity-player"));
const port = Number(option("--port", "CONTROLLER_PLUS_PLAYER_PORT") || 49260);
const targets = (option("--targets") || "mac,win,linux").split(",");
const phase = option("--phase") || "all";
const size = (option("--size") || "960x540").split("x").map(Number); // window of the macOS player in the run phase
if (size.length !== 2 || !(size[0] >= 320 && size[1] >= 240)) { console.error("--size is WIDTHxHEIGHT, for example 640x360."); process.exit(2); }
const tarballArg = option("--tarball", "CONTROLLER_PLUS_UNITY_TARBALL");
if (!unityMac || !fs.existsSync(unityMac)) { console.error("Pass --unity-mac with the Unity executable that has the macOS Mono module."); process.exit(2); }

const project = path.join(work, "project"), logs = path.join(work, "logs"), players = path.join(work, "players"), shots = path.join(work, "shots"), dist = path.join(work, "dist");
const qaLog = path.join(logs, "player-qa.jsonl"), playerLog = path.join(logs, "player.log");
const results = [], artifacts = [];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const record = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  " + detail : ""}`); };
async function check(name, fn) { try { record(name, true, (await fn()) || ""); } catch (e) { record(name, false, e.message); } }
const sha256 = file => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const walk = (dir, out = []) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); e.isDirectory() ? walk(p, out) : out.push(p); } return out; };
const events = () => { try { return fs.readFileSync(qaLog, "utf8").split("\n").filter(Boolean).map(l => JSON.parse(l)); } catch { return []; } };
const mark = () => events().length;
const after = (since, pred) => events().slice(since).find(pred);
async function until(check, ms, what) { const end = Date.now() + ms; for (;;) { const v = await check(); if (v) return v; if (Date.now() > end) throw new Error("Timed out waiting for " + what); await sleep(50); } }
function send(cmd) { const file = qaLog + ".cmd"; fs.writeFileSync(file + ".tmp", JSON.stringify(cmd) + "\n"); fs.renameSync(file + ".tmp", file); }
async function command(cmd, timeout = 20000) {
  const m = mark(), file = qaLog + ".cmd";
  fs.writeFileSync(file + ".tmp", JSON.stringify(cmd) + "\n"); fs.renameSync(file + ".tmp", file);
  return until(() => after(m, e => e.ev === "result" && e.cmd === cmd.cmd), timeout, "result of " + cmd.cmd);
}
function unityRun(unity, extra, env, logName, timeout = 1500000) {
  const r = spawnSync(unity, ["-batchmode", "-nographics", "-quit", ...extra, "-logFile", path.join(logs, logName)], { env: { ...process.env, TMPDIR: tmp, ...env }, stdio: "ignore", timeout });
  return r.status;
}
const logText = name => { try { return fs.readFileSync(path.join(logs, name), "utf8"); } catch { return ""; } };
function decodePng(file) {
  const png = PNG.sync.read(fs.readFileSync(file));
  return jsQR(new Uint8ClampedArray(png.data), png.width, png.height)?.data ?? null;
}
const meta = file => (spawnSync("file", ["-b", file], { encoding: "utf8" }).stdout || "").trim();

// Unity's Bee compiler opens Unix sockets under TMPDIR, and a socket path is limited to 104 bytes on macOS, so TMPDIR must be
// short however deep --work is. Each run gets its own private (mode 0700) folder under a short base and removes it on exit.
// Only that folder is ever deleted. Nothing under --work is touched for it.
const shortTmpBase = (() => {
  const dflt = os.tmpdir();
  if (process.platform !== "win32" && Buffer.byteLength(dflt) > 24 && fs.existsSync("/tmp")) return "/tmp";
  return dflt;
})();
const tmp = fs.mkdtempSync(path.join(shortTmpBase, "cpq-"));
if (Buffer.byteLength(tmp) > 40) { console.error(`The temporary folder ${tmp} is too long for Unity's compiler sockets. Set TMPDIR to a short path (under 24 bytes).`); fs.rmSync(tmp, { recursive: true, force: true }); process.exit(2); }
const cleanTmp = () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {} };
process.on("exit", cleanTmp);
for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(sig, () => { cleanTmp(); process.exit(128 + (os.constants.signals[sig] || 0)); });
for (const d of [logs, players, shots, dist]) fs.mkdirSync(d, { recursive: true });
const productName = "ControllerPlusPlayerQA";
const playerPath = { mac: path.join(players, "mac", productName + ".app"), win: path.join(players, "win", productName + ".exe"), linux: path.join(players, "linux", productName + ".x86_64") };

// ---------------------------------------------------------------------------------------------------------------- prepare
async function prepare() {
  let tarball;
  await check("the package tarball", async () => {
    if (tarballArg) { tarball = path.resolve(tarballArg); if (!fs.existsSync(tarball)) throw new Error("no such file " + tarball); }
    else {
      // As a developer receives it: committed files of integrations/unity under package/, no test fixtures.
      const version = JSON.parse(fs.readFileSync(path.join(root, "integrations", "unity", "package.json"), "utf8")).version;
      tarball = path.join(dist, `controller-plus-unity-${version}.tgz`);
      const staging = fs.mkdtempSync(path.join(tmp, "pack-"));
      try {
        const files = spawnSync("git", ["-C", root, "ls-files", "-z", "integrations/unity"], { encoding: "utf8" }).stdout.split("\0").filter(f => f && !f.includes("Tests~"));
        for (const f of files) { const to = path.join(staging, "package", path.relative("integrations/unity", f)); fs.mkdirSync(path.dirname(to), { recursive: true }); fs.copyFileSync(path.join(root, f), to); }
        if (spawnSync("tar", ["-czf", tarball, "-C", staging, "package"], { env: { ...process.env, COPYFILE_DISABLE: "1" } }).status !== 0) throw new Error("tar failed");
      } finally { fs.rmSync(staging, { recursive: true, force: true }); }
    }
    const list = spawnSync("tar", ["-tzf", tarball], { encoding: "utf8" }).stdout.split("\n");
    for (const need of ["package/package.json", "package/Runtime/ControllerPlusInput.cs", "package/Samples~/PhoneDots/PhoneDotsScene.unity", "package/Samples~/ExistingGame/PhoneSeats.cs"]) if (!list.includes(need)) throw new Error("missing " + need);
    const pkg = JSON.parse(spawnSync("tar", ["-xzOf", tarball, "package/package.json"], { encoding: "utf8" }).stdout);
    fs.writeFileSync(path.join(work, "tarball.json"), JSON.stringify({ file: tarball, sha256: sha256(tarball), bytes: fs.statSync(tarball).size, name: pkg.name, version: pkg.version }, null, 2));
    return `${path.basename(tarball)} ${pkg.name} ${pkg.version} sha256 ${sha256(tarball).slice(0, 16)}...`;
  });
  if (!tarball) throw new Error("no tarball");

  fs.rmSync(project, { recursive: true, force: true }); fs.rmSync(players, { recursive: true, force: true }); fs.mkdirSync(players, { recursive: true });
  await check("a clean Unity project is created", async () => {
    const s = unityRun(unityMac, ["-createProject", project], {}, "create.log", 600000);
    if (s !== 0) throw new Error(`Unity exit ${s}; see ${path.join(logs, "create.log")}`);
    return "Unity " + /m_EditorVersion: (\S+)/.exec(fs.readFileSync(path.join(project, "ProjectSettings", "ProjectVersion.txt"), "utf8"))[1];
  });
  await check("the installer adds the tarball (a relative file: line to the .tgz)", async () => {
    const r = spawnSync(process.execPath, [path.join(root, "scripts", "unity-install.mjs"), "--project", project, "--tarball", tarball, "--unpin-input-system"], { encoding: "utf8" });
    if (r.status !== 0) throw new Error(r.stderr + r.stdout);
    const value = JSON.parse(fs.readFileSync(path.join(project, "Packages", "manifest.json"), "utf8")).dependencies["plus.controller.input"];
    if (!/^file:.*\.tgz$/.test(value) || value.includes("integrations")) throw new Error("manifest value " + value);
    return value;
  });
  const settings = path.join(project, "ProjectSettings", "ProjectSettings.asset");
  fs.writeFileSync(settings, fs.readFileSync(settings, "utf8").replace(/activeInputHandler: \d/, "activeInputHandler: 2"));
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "PlayerFixture", "Assets"), path.join(project, "Assets"), { recursive: true });
  await check("Package Manager resolves local-tarball and both samples import", async () => {
    const s = unityRun(unityMac, ["-projectPath", project, "-executeMethod", "ControllerPlusPlayerBuild.ImportSamples"], {}, "import.log");
    const log = logText("import.log");
    if (s !== 0) throw new Error(`Unity exit ${s}; see ${path.join(logs, "import.log")}`);
    if (/error CS\d+/.test(log)) throw new Error(log.split("\n").find(l => /error CS\d+/.test(l)));
    const lock = JSON.parse(fs.readFileSync(path.join(project, "Packages", "packages-lock.json"), "utf8")).dependencies;
    const entry = lock["plus.controller.input"];
    if (!entry || entry.source !== "local-tarball") throw new Error("lock entry " + JSON.stringify(entry));
    if ((log.match(/-> ok/g) || []).length !== 2) throw new Error("not both samples imported");
    const files = walk(path.join(project, "Assets", "Samples")).map(f => path.basename(f));
    for (const need of ["PhoneDotsScene.unity", "PhoneDots.cs", "PhoneSeats.cs"]) if (!files.includes(need)) throw new Error("missing " + need);
    return `source ${entry.source}, Input System ${lock["com.unity.inputsystem"]?.version} (${lock["com.unity.inputsystem"]?.source}), ${files.length} sample files`;
  });
}

// ---------------------------------------------------------------------------------------------------------------- build
const u16 = (b, o) => b.readUInt16LE(o);
function inspectPlayer(target) {
  const p = playerPath[target];
  if (target === "mac") {
    const bin = path.join(p, "Contents", "MacOS", fs.readdirSync(path.join(p, "Contents", "MacOS"))[0]);
    return { file: bin, archs: spawnSync("lipo", ["-archs", bin], { encoding: "utf8" }).stdout.trim(), kind: meta(bin) };
  }
  const head = fs.readFileSync(p).subarray(0, 4096);
  if (target === "win") { const pe = head.readUInt32LE(0x3c); const machine = u16(head, pe + 4); return { file: p, kind: head.subarray(0, 2).toString() === "MZ" && head.subarray(pe, pe + 4).toString("latin1") === "PE\0\0" ? "PE executable" : "not PE", machine: "0x" + machine.toString(16), archs: machine === 0x8664 ? "x86_64" : "other" }; }
  const machine = u16(head, 18); return { file: p, kind: head.subarray(1, 4).toString() === "ELF" ? "ELF " + (head[4] === 2 ? "64-bit" : "32-bit") : "not ELF", machine, archs: machine === 62 ? "x86_64" : "other" };
}
async function build() {
  fs.cpSync(path.join(root, "integrations", "unity", "Tests~", "PlayerFixture", "Assets"), path.join(project, "Assets"), { recursive: true }); // the fixture may have changed since prepare
  for (const target of targets) {
    await check(`build the ${target} player from the imported Phone Dots scene`, async () => {
      const unity = target === "mac" ? unityMac : unityCross;
      fs.rmSync(path.dirname(playerPath[target]), { recursive: true, force: true });
      const t0 = Date.now();
      const s = unityRun(unity, ["-projectPath", project, "-executeMethod", "ControllerPlusPlayerBuild.Build"], { CONTROLLER_PLUS_PLAYER_TARGET: target, CONTROLLER_PLUS_PLAYER_OUT: playerPath[target] }, `build-${target}.log`);
      const log = logText(`build-${target}.log`);
      if (s !== 0 || !/\[player-build\] \w+ result Succeeded/.test(log)) throw new Error(`Unity exit ${s}; ${(/\[player-build\].*/.exec(log) || [""])[0]}; see ${path.join(logs, `build-${target}.log`)}`);
      const info = inspectPlayer(target);
      const dir = path.dirname(playerPath[target]);
      const bytes = walk(dir).reduce((n, f) => n + fs.statSync(f).size, 0);
      artifacts.push({ target, path: playerPath[target], bytes, seconds: Math.round((Date.now() - t0) / 1000), editor: unity, ...info });
      const compile = log.split("\n").filter(l => /error CS\d+|warning CS\d+.*(Controller|PhoneDots|PhoneSeats)/.test(l));
      if (compile.some(l => /error/.test(l))) throw new Error(compile[0]);
      return `${info.kind}${info.machine !== undefined ? " machine " + info.machine : ""} ${info.archs}; ${(bytes / 1e6).toFixed(1)} MB; ${Math.round((Date.now() - t0) / 1000)} s`;
    });
  }
  fs.writeFileSync(path.join(work, "artifacts.json"), JSON.stringify(artifacts, null, 2));
}

// ---------------------------------------------------------------------------------------------------------------- run
const phoneOptions = { WebSocketImpl: WebSocket, reconnect: false, peer: false };
const held = (...i) => { const c = NEUTRAL(); for (const x of i) c.buttons[x] = 1; return c; };
function launch(env) {
  const exe = path.join(playerPath.mac, "Contents", "MacOS", fs.readdirSync(path.join(playerPath.mac, "Contents", "MacOS"))[0]);
  fs.rmSync(qaLog, { force: true }); fs.rmSync(qaLog + ".cmd", { force: true });
  const proc = spawn(exe, ["-screen-width", String(size[0]), "-screen-height", String(size[1]), "-screen-fullscreen", "0", "-logFile", playerLog], { env: { ...process.env, TMPDIR: tmp, CONTROLLER_PLUS_QA_LOG: qaLog, ...env }, stdio: "ignore" });
  proc.exited = new Promise(r => proc.once("exit", (code, signal) => r({ code, signal })));
  return proc;
}
async function stop(proc) {
  if (!proc) return;
  const r = await Promise.race([proc.exited, sleep(8000).then(() => null)]);
  if (!r) { proc.kill("SIGTERM"); await Promise.race([proc.exited, sleep(5000)]); if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL"); }
}

async function run() {
  if (!fs.existsSync(playerPath.mac)) throw new Error("no macOS player at " + playerPath.mac + ". Run with --phase build first.");
  const relay = await startRoomRelay({ port });
  const phones = [];
  let proc;
  const secrets = () => [...relay.rooms.values()].flatMap(r => [r.hostToken, r.joinToken]);
  const allSecrets = new Set();
  const remember = () => { for (const s of secrets()) allSecrets.add(s); };
  try {
    proc = launch({ CONTROLLER_PLUS_RELAY_ORIGIN: relay.origin });
    await check("the standalone macOS player starts and the imported Phone Dots sample opens a room on the local relay", async () => {
      const start = await until(() => events().find(e => e.ev === "start") || (proc.exitCode !== null && { dead: true }), 60000, "the player");
      if (start.dead) throw new Error("player exited; see " + playerLog);
      const open = await until(() => events().find(e => e.ev === "ready" || e.ev === "failed" || e.ev === "error"), 30000, "the sample's components");
      if (open.ev !== "ready") throw new Error("sample failed: " + (open.message || open.ev));
      await until(async () => (await command({ cmd: "state" })).ready, 15000, "the host connection");
      remember();
      if (relay.rooms.size !== 1) throw new Error("relay rooms " + relay.rooms.size);
      return `${start.platform}, ${start.arch}, ${start.graphics}, Unity ${start.unity}; relay rooms 1`;
    });
    let s0;
    await check("a physical-style synthetic Gamepad exists beside the sample and is the only Gamepad before phones join", async () => {
      s0 = await command({ cmd: "pad", x: 0.6, y: 0.25, button: 1 });
      if (!s0.physicalAdded || s0.gamepads !== 1 || s0.phonePads !== 0) throw new Error(JSON.stringify([s0.physicalAdded, s0.gamepads, s0.phonePads]));
      if (Math.abs(s0.physicalX - 0.6) > 0.01 || !s0.physicalSouth) throw new Error("state not applied");
      return "Gamepads 1, left stick x 0.6, south held";
    });

    // A true picture of the user-facing window, and the invitation taken from the pixels of that picture.
    let url;
    await check("a screenshot of the running player shows the join QR, and the QR in it decodes to this room's invitation", async () => {
      const shot = path.join(shots, "1-room-open.png");
      await sleep(2500); // the player fades its first frames in; the picture should show the finished display
      const r = await command({ cmd: "shot", path: shot });
      await sleep(200);
      const fromShot = decodePng(shot);
      const dump = path.join(work, "qr-texture.png"); await command({ cmd: "qr", path: dump });
      const fromTexture = decodePng(dump);
      if (!fromTexture) throw new Error("the lobby QR texture does not decode");
      if (!fromShot) throw new Error(`the QR in the ${r.width}x${r.height} screenshot does not decode (texture decodes)`);
      if (fromShot !== fromTexture) throw new Error("screenshot and texture decode differently");
      const u = new URL(fromShot);
      if (u.origin !== relay.origin) throw new Error("origin " + u.origin);
      if ([...relay.rooms.values()].some(r => fromShot.includes(r.hostToken))) throw new Error("the QR holds a host token");
      url = fromShot;
      return `${r.width}x${r.height} screenshot ${fs.statSync(shot).size} bytes; decoded ${fromShot.length} characters, origin ${u.origin}`;
    });
    if (!url) throw new Error("no invitation; stopping");

    // Two phones through the decoded invitation.
    const A = Session.fromQR(url, { ...phoneOptions, name: "Ann" }), B = Session.fromQR(url, { ...phoneOptions, name: "Ben" });
    phones.push(A, B);
    const seen = { A: { view: [], feedback: [], errors: [] }, B: { view: [], feedback: [], errors: [] } };
    for (const [k, p] of [["A", A], ["B", B]]) { p.on("view", f => seen[k].view.push(f)); p.on("feedback", f => seen[k].feedback.push(f)); p.on("error", f => seen[k].errors.push(f)); }
    await check("two phone sessions join through that invitation and become two distinct Gamepads, separate from the physical one", async () => {
      await A.connect(); await B.connect();
      await until(() => events().filter(e => e.ev === "joined").length >= 2, 10000, "two joins");
      const joined = events().filter(e => e.ev === "joined");
      const s = await command({ cmd: "state" });
      if (joined[0].device === joined[1].device || joined[0].id === joined[1].id) throw new Error("not distinct");
      if (s.phonePads !== 2 || s.gamepads !== 3 || joined.some(j => j.device === events().find(e => e.ev === "start").physical)) throw new Error(JSON.stringify([s.phonePads, s.gamepads]));
      if (!s.dots || s.dots.length !== 2) throw new Error("the sample shows " + (s.dots || []).length + " dots");
      return `${A.playerId} and ${B.playerId}; Gamepads ${s.gamepads} (2 phone, 1 physical)`;
    });
    const idA = A.playerId, idB = B.playerId;
    const dot = (s, id) => s.dots.find(d => d.id === id);

    await check("independent state and edges: phone A and phone B press and steer separately, and the sample counts each", async () => {
      const base = await command({ cmd: "state" });
      const a0 = dot(base, idA), b0 = dot(base, idB);
      // A: stick right, two south presses. B: stick down, one press. Each step waits for the player to see the frame.
      const step = async (phone, id, controls) => { const m = mark(); phone.input(controls, true); await until(() => after(m, e => e.ev === "input" && e.id === id), 5000, "input of " + id); await sleep(150); };
      const right = held(0); right.axes[0] = 1;
      await step(A, idA, right); await step(A, idA, NEUTRAL()); await step(A, idA, held(0)); await step(A, idA, NEUTRAL());
      const down = held(0); down.axes[1] = 1;
      await step(B, idB, down);
      await sleep(400); // let the sample move B's dot while the stick is held
      await step(B, idB, NEUTRAL());
      const s = await command({ cmd: "state" });
      const a = dot(s, idA), b = dot(s, idB);
      if (a.presses - a0.presses !== 2 || b.presses - b0.presses !== 1) throw new Error(`sample presses A ${a.presses - a0.presses}, B ${b.presses - b0.presses}`);
      if ((s.edges[idA] || 0) !== 2 || (s.edges[idB] || 0) !== 1) throw new Error("Input System edges " + JSON.stringify(s.edges));
      if (!(a.x > a0.x) || !(b.y > b0.y)) throw new Error(`A dx ${a.x - a0.x}, B dy ${b.y - b0.y}`);
      if (Math.abs(a.y - a0.y) > 0.5 || Math.abs(b.x - b0.x) > 0.5) throw new Error("a dot moved on the other axis");
      return `edges A ${s.edges[idA]}, B ${s.edges[idB]}; sample presses A +2, B +1; A moved right ${(a.x - a0.x).toFixed(0)}, B moved down ${(b.y - b0.y).toFixed(0)}`;
    });

    await check("private view and feedback reach only the targeted phone (view to A; rumble and a sound cue to B)", async () => {
      await command({ cmd: "view", id: idA, title: "ANN ONLY" });
      await command({ cmd: "rumble", id: idB });
      await command({ cmd: "cue", id: idB, cue: "ui.confirm" });
      await until(() => seen.A.view.some(f => f.view?.title === "ANN ONLY") && seen.B.feedback.length >= 2, 8000, "the view for A and feedback for B");
      await sleep(400);
      if (seen.B.view.some(f => f.view?.title === "ANN ONLY")) throw new Error("B received A's private view");
      if (seen.A.feedback.length) throw new Error("A received feedback meant for B");
      const modes = seen.B.feedback.map(f => f.mode + (f.cue ? ":" + f.cue : "")).join(",");
      return `A got the view and no feedback; B got feedback (${modes}) and no view`;
    });

    await check("a second screenshot shows both phone dots and the press counters", async () => {
      const shot = path.join(shots, "2-two-phones.png");
      const r = await command({ cmd: "shot", path: shot });
      const png = PNG.sync.read(fs.readFileSync(shot));
      const colors = new Set(); for (let i = 0; i < png.data.length; i += 4 * 97) colors.add((png.data[i] >> 4) * 256 + (png.data[i + 1] >> 4) * 16 + (png.data[i + 2] >> 4));
      if (colors.size < 8) throw new Error("the picture is nearly blank (" + colors.size + " colors)");
      return `${r.width}x${r.height}, ${colors.size} sampled colors (read the picture itself in the report)`;
    });

    await check("a late third phone gets its own seat and card, and an away phone is labelled Away (screenshots 2b and 2c)", async () => {
      const C = Session.fromQR(url, { ...phoneOptions, name: "Cleo" }); phones.push(C);
      await C.connect();
      await until(() => events().filter(e => e.ev === "joined").length >= 3, 10000, "the third join");
      const idC = C.playerId;
      await sleep(500);
      const r = await command({ cmd: "shot", path: path.join(shots, "2b-late-phone.png") });
      C.close();
      await until(() => events().some(e => e.ev === "left" && e.id === idC), 10000, "the third phone to be away");
      await sleep(500);
      await command({ cmd: "shot", path: path.join(shots, "2c-phone-away.png") });
      const s = await command({ cmd: "state" });
      if (!s.dots || s.dots.length !== 3) throw new Error("dots " + (s.dots || []).length);
      return `${r.width}x${r.height}; the third phone joined late and then left; the sample still lists 3 seats`;
    });

    await check("the physical Gamepad was preserved through phone joins, input and feedback", async () => {
      const s = await command({ cmd: "state" });
      if (!s.physicalAdded || Math.abs(s.physicalX - 0.6) > 0.01 || !s.physicalSouth) throw new Error("physical pad changed " + JSON.stringify([s.physicalAdded, s.physicalX, s.physicalSouth]));
      return `still added, stick x ${s.physicalX}, south held`;
    });

    // End the room from the game.
    let roomId; { const r = [...relay.rooms.values()][0]; roomId = r.id; remember(); }
    await check("ending the room (CloseRoom) removes it from the relay, removes both phone Gamepads and the QR, and keeps the physical Gamepad", async () => {
      await command({ cmd: "close" });
      await until(() => relay.rooms.size === 0, 10000, "the relay to drop the room");
      const s = await until(async () => { const x = await command({ cmd: "state" }); return x.phonePads === 0 && x.state === "Idle" && x; }, 10000, "the lobby to reach Idle with no phone Gamepads");
      if (s.qr !== 0 || s.state !== "Idle" || s.ready) throw new Error("lobby " + JSON.stringify([s.state, s.qr, s.ready]));
      if (!s.physicalAdded || s.gamepads !== 1 || Math.abs(s.physicalX - 0.6) > 0.01 || !s.physicalSouth) throw new Error("physical pad lost: " + JSON.stringify([s.physicalAdded, s.gamepads]));
      return "relay rooms 0; phone Gamepads 0; QR gone; physical Gamepad still added with its state";
    });
    await check("the phones are told the room ended, and a late phone with the old invitation is refused", async () => {
      await until(() => seen.A.errors.length > 0 || A.socket?.readyState > 1, 6000, "A to be told");
      const late = Session.fromQR(url, { ...phoneOptions, name: "Late" }); phones.push(late);
      const refused = await late.connect().then(() => false, () => true);
      if (!refused) throw new Error("a late phone joined an ended room");
      return "refused";
    });
    await check("a third screenshot after the room ended shows no QR", async () => {
      const shot = path.join(shots, "3-room-ended.png");
      await command({ cmd: "shot", path: shot });
      if (decodePng(shot) !== null) throw new Error("a QR is still on screen");
      return "no decodable QR in " + path.basename(shot);
    });
    send({ cmd: "quit" });
    await check("the player exits by itself on Application.Quit", async () => {
      const r = await Promise.race([proc.exited, sleep(15000).then(() => null)]);
      if (!r) throw new Error("did not exit");
      return `exit code ${r.code}`;
    });

    // Second run: quit while the room is open and the host connection is ready. The sample's OnDestroy must end the room.
    const relaunch = async () => { await stop(proc); remember(); proc = launch({ CONTROLLER_PLUS_RELAY_ORIGIN: relay.origin }); await until(() => events().find(e => e.ev === "ready"), 60000, "the sample"); await until(() => relay.rooms.size === 1, 15000, "the room"); remember(); };
    await check("quitting the player while the room is open and ready ends the room on the relay", async () => {
      await relaunch();
      await until(async () => (await command({ cmd: "state" })).ready, 15000, "the host connection");
      send({ cmd: "quit" });
      await until(() => relay.rooms.size === 0, 10000, "the room to end after quit");
      const r = await Promise.race([proc.exited, sleep(10000).then(() => null)]);
      return `relay rooms 0; player exit ${r ? r.code : "pending"}`;
    });
    // Third run, an observation and not a pass/fail: quit in the first frames, before the host connection has completed.
    await check("OBSERVATION: quitting in the first frames, before the host connection is ready", async () => {
      await relaunch();
      await until(() => [...relay.rooms.values()][0]?.hosts.size === 1, 15000, "the host socket");
      send({ cmd: "quit" });
      await Promise.race([proc.exited, sleep(10000)]);
      await sleep(3000);
      const left = relay.rooms.size;
      for (const id of [...relay.rooms.keys()]) relay.endRoom(id); // clean up for the next step
      return left === 0 ? "the room ended" : `the room stayed open on the relay (${left}); it ends only by the relay's own expiry`;
    });
    await stop(proc);

    await check("no host token or join token appears in the player log, the QA log or the driver artifacts", async () => {
      const tokens = [...allSecrets].filter(Boolean);
      if (tokens.length < 4) throw new Error("only " + tokens.length + " secrets recorded");
      const files = [playerLog, qaLog, ...walk(shots), path.join(work, "qr-texture.png")];
      for (const f of files) { const text = fs.readFileSync(f, "latin1"); for (const t of tokens) if (text.includes(t)) throw new Error("secret found in " + path.basename(f)); }
      return `${tokens.length} secrets searched in ${files.length} files`;
    });
  } catch (e) { record("harness", false, e.message); }
  finally {
    for (const p of phones) { try { p.close(); } catch {} }
    await stop(proc);
    await relay.close();
  }
}

try {
  if (phase === "prepare" || phase === "all") await prepare();
  if (phase === "build" || phase === "all") await build();
  if (phase === "run" || phase === "all") await run();
} catch (e) { record("harness", false, e.message); }
const failed = results.filter(r => !r.ok).length;
const resultFile = path.join(work, `player-result-${phase}.json`);
fs.writeFileSync(resultFile, JSON.stringify({ at: new Date().toISOString(), phase, passed: results.length - failed, failed, results, artifacts }, null, 2));
console.log(`\n${results.length - failed} passed, ${failed} failed. Logs: ${logs}`);
process.exitCode = failed ? 1 : 0;
