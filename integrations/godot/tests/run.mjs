import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cp, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { ControllerHost } from "../../../adapters/node-host.mjs";
import { Session } from "../../../src/client.mjs";
import { parseJoinURL } from "../../../src/protocol.mjs";
import { NEUTRAL } from "../../../src/controls.mjs";
import { checkNearestRelay } from "./relays.mjs";

// All project copies, logs and user data live under the caller's scratch directory.
const scratch = process.argv[2];
if (!scratch || !path.isAbsolute(scratch)) throw new Error("Pass an absolute scratch directory: node integrations/godot/tests/run.mjs /path/to/scratch");
await mkdir(scratch, { recursive: true });
const project = await mkdtemp(path.join(scratch, "godot-"));
const source = fileURLToPath(new URL("../", import.meta.url));
const sdk = JSON.parse(await readFile(new URL("../../../package.json", import.meta.url), "utf8"));
const plugin = await readFile(path.join(source, "addons/controller_plus/plugin.cfg"), "utf8");
assert.equal(plugin.match(/^version="([^"]+)"$/m)?.[1], sdk.version, "Godot plugin.cfg must match the SDK version");
const data = path.join(project, "userdata");
await mkdir(data);
await cp(path.join(source, "addons"), path.join(project, "addons"), { recursive: true });
await cp(path.join(source, "tests"), path.join(project, "tests"), { recursive: true });
const environment = { ...process.env };
environment.XDG_DATA_HOME = data;
environment.XDG_CACHE_HOME = data;
// macOS ignores XDG_DATA_HOME. These memory-only checks use its existing base
// directory and a write sandbox, as the runnable example does. No outside link.
const customDir = process.platform === "darwin" ? "/" : "userdata";
const settings = (await readFile(path.join(source, "project.godot"), "utf8")).replace("[application]", "[application]\nconfig/use_custom_user_dir=true\nconfig/custom_user_dir_name=" + JSON.stringify(customDir));
await writeFile(path.join(project, "project.godot"), settings);
const binary = process.env.GODOT_BIN || (process.platform === "darwin" ? "/opt/homebrew/bin/godot" : "godot");
let task, host, server, hanging;
const phones = [];
let interrupted = false;
const interrupt = () => { interrupted = true; task?.child.kill("SIGTERM"); };
process.once("SIGINT", interrupt);
process.once("SIGTERM", interrupt);

function godot(script, extra = {}, root = project) {
  assert.ok(!task || task.exited, "Only one Godot process may run");
  const args = ["--headless", "--path", root, "--max-fps", "60", "--log-file", path.join(root, script + ".log"), "--script", "tests/" + script + ".gd"];
  const profile = `(version 1)(allow default)(deny file-write* (require-not (subpath ${JSON.stringify(project)})))`;
  const child = spawn(process.platform === "darwin" ? "/usr/bin/sandbox-exec" : binary,
    process.platform === "darwin" ? ["-p", profile, binary, ...args] : args,
    { env: { ...environment, ...extra }, stdio: ["ignore", "pipe", "pipe"] });
  const run = { child, output: "", exited: false };
  child.stdout.on("data", chunk => { run.output += chunk; process.stdout.write(chunk); });
  child.stderr.on("data", chunk => { run.output += chunk; process.stderr.write(chunk); });
  run.done = new Promise(resolve => {
    child.once("error", error => { run.exited = true; resolve({ error }); });
    child.once("close", (code, signal) => { run.exited = true; resolve({ code, signal }); });
  });
  task = run;
  return run;
}
async function finished(run) {
  let timer;
  try {
    const result = await Promise.race([run.done, new Promise(resolve => { timer = setTimeout(() => resolve({ error: new Error("Godot process timed out") }), 35000); })]);
    if (result.error) throw result.error;
    assert.equal(result.code, 0, JSON.stringify(result) + "\n" + run.output);
    assert.doesNotMatch(run.output, /SCRIPT ERROR|Parse Error|ERROR:/);
  } finally {
    clearTimeout(timer);
  }
}
async function waitFor(predicate, message, timeout = 6000) {
  const deadline = Date.now() + timeout;
  while (!predicate()) {
    if (interrupted) throw new Error("Interrupted");
    if (task?.exited) throw new Error("Godot exited while waiting for " + message + "\n" + task.output);
    if (Date.now() > deadline) throw new Error("Timed out waiting for " + message);
    await delay(15);
  }
}
async function listen() {
  const requested = process.env.CONTROLLER_PLUS_TEST_PORT;
  const first = requested === undefined ? 49400 : Number(requested), last = requested === undefined ? 49499 : first;
  assert.ok(Number.isInteger(first) && first >= 1024 && first <= 65535, "Invalid CONTROLLER_PLUS_TEST_PORT");
  for (let port = first; port <= last; port++) {
    const candidate = http.createServer();
    try {
      await new Promise((resolve, reject) => { candidate.once("error", reject); candidate.listen(port, "127.0.0.1", resolve); });
      return candidate;
    } catch (error) {
      candidate.close();
      if (error.code !== "EADDRINUSE") throw error;
    }
  }
  throw new Error(`No free port in ${first}–${last}`);
}
async function phone(name, resume) {
  const session = new Session({ ...parseJoinURL(host.credentials().joinURL), name, resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
  phones.push(session);
  await session.connect();
  return session;
}
try {
  // Register a game's global Player exactly as an editor import would, without
  // opening the editor or writing outside the temporary project.
  const strict = path.join(project, "strict");
  await mkdir(path.join(strict, "tests"), { recursive: true });
  await cp(path.join(source, "addons"), path.join(strict, "addons"), { recursive: true });
  await cp(path.join(source, "tests/roster_types.gd"), path.join(strict, "tests/roster_types.gd"));
  await writeFile(path.join(strict, "player.gd"), "extends Node\nclass_name Player\n");
  await writeFile(path.join(strict, "project.godot"), settings + "\n[debug]\ngdscript/warnings/untyped_declaration=2\ngdscript/warnings/shadowed_variable=2\n");
  await mkdir(path.join(strict, ".godot"));
  await writeFile(path.join(strict, ".godot/global_script_class_cache.cfg"),
    'list=[{"base": &"Node", "class": &"Player", "icon": "", "is_abstract": false, "is_tool": false, "language": &"GDScript", "path": "res://player.gd"}]\n');
  await finished(godot("roster_types", {}, strict));
  await finished(godot("surface"));
  await finished(godot("surface_patches"));
  await finished(godot("actions"));
  server = await listen();
  const port = server.address().port;
  host = new ControllerHost({ server, origin: "http://127.0.0.1:" + port });
  const stages = new Map();
  host.on("command", ({ command, payload }) => { if (command === "qa") stages.set(payload.phase, payload); });
  const stage = name => waitFor(() => stages.has(name), name);
  const first = await phone("Ada");
  const views = [], feedback = [];
  first.on("view", frame => views.push(frame.view));
  first.on("feedback", frame => {
    feedback.push(frame);
    if (frame.id) first.event("feedback-result", { id: frame.id, status: { "cue-check": "fallback", "rumble-check": "played", "stop-check": "unavailable" }[frame.id] });
  });
  first.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true);
  const second = await phone("Bo");
  second.close();
  // There is no running Godot while the initial reserved seat is prepared.
  task = null;
  await waitFor(() => host.players.get("p2")?.socket === null, "initial reserved phone");
  const network = godot("network", {
    CONTROLLER_PLUS_QA_ENDPOINT: host.credentials().endpoint,
    CONTROLLER_PLUS_QA_ROOM: host.room,
    CONTROLLER_PLUS_QA_HOST_TOKEN: host.credentials().hostToken,
  });
  await stage("initial");
  await waitFor(() => feedback.length === 3 && views.some(view => JSON.stringify(view).includes('"Engine test"')), "view and feedback requests");
  assert.deepEqual(feedback.map(f => [f.mode, f.id]), [["cue", "cue-check"], ["rumble", "rumble-check"], ["stop", "stop-check"]]);
  assert.equal(feedback[0].volume, 0.7);
  assert.equal(feedback[1].durationMs, 90);
  assert.equal(feedback[2].channel, "vibration");
  first.event("vote", { choice: "ready" });
  const returning = await phone("Bo", second.resume);
  assert.equal(returning.playerId, second.playerId);
  await stage("phone-resumed");
  returning.close();
  await stage("reserved-removed");
  await phone("Cy");
  await stage("connected-removed");
  const expiring = await phone("Dee");
  await stage("expiry-ready");
  expiring.close();
  await stage("expire-reserved");
  host.players.get("p4").reserveUntil = 0;
  host.sweep();
  await stage("expired");
  for (const socket of host.hosts) socket.terminate();
  await stage("host-rejoined");
  await phone("Eli");
  await stage("second-drop-ready");
  for (const socket of host.hosts) socket.terminate();
  host.remove("p5");
  first.close();
  await phone("Flo");
  await stage("done");
  await finished(network);
  assert.equal(host.publicState.qa, "complete");

  for (const session of phones) session.close();
  for (const id of [...host.players.keys()]) host.remove(id);
  host.setDefaultView({ kind: "gamepad", title: "Readouts", completeControls: true, instruments: { stall: true, shift: true } });
  const readouts = await phone("Readouts");
  const readoutViews = [];
  readouts.on("view", frame => readoutViews.push(frame.view));
  const commands = [];
  host.wss.on("connection", socket => socket.on("message", (raw, isBinary) => {
    if (isBinary) return;
    const frame = JSON.parse(raw.toString());
    if (frame.command === "instruments") commands.push({ at: performance.now(), patch: frame.payload.patch });
  }));
  const instrumentRun = godot("instruments", {
    CONTROLLER_PLUS_QA_ENDPOINT: host.credentials().endpoint,
    CONTROLLER_PLUS_QA_ROOM: host.room,
    CONTROLLER_PLUS_QA_HOST_TOKEN: host.credentials().hostToken,
    CONTROLLER_PLUS_QA_PLAYER: readouts.playerId,
  });
  const advance = () => host.hostFrame({ type: "player-event", playerId: readouts.playerId, event: "qa-next", payload: {} });
  await stage("instruments-final");
  const saved = () => host.players.get(readouts.playerId).view;
  assert.deepEqual(saved().instruments, { stall: true, rpm: 1, lcd: ["FINAL"], attitude: { roll: -180, pitch: 90 }, charge: { "face.south": 0.65 } });
  assert.equal(saved().title, "Readouts"); assert.equal(saved().completeControls, true);
  assert.equal(commands.length, 2, "A 200-update burst must produce an immediate patch and a trailing patch");
  assert.ok(commands[1].at - commands[0].at >= 45, "Instrument commands must be spaced by 50 ms (allowing arrival jitter)");
  assert.ok(readoutViews.some(view => view.instruments?.lcd?.[0] === "FINAL"), "Final phone view must arrive without another update");
  advance();
  await stage("instruments-view-replaced");
  // viewFor may convert waiting to a surface for the connected phone.
  assert.match(JSON.stringify(saved()), /Replaced/); assert.equal(saved().instruments, undefined);
  advance();
  await stage("instruments-pending-drop");
  for (const socket of host.hosts) socket.terminate();
  await stage("instruments-host-rejoined");
  assert.deepEqual(saved().instruments, { stall: false, rpm: 0.9 });
  readouts.close();
  await waitFor(() => host.players.get(readouts.playerId).socket === null, "readout phone reservation");
  advance();
  await stage("instruments-offline");
  assert.deepEqual(saved().instruments, { stall: false, rpm: 0.9, lcd: ["OFFLINE"] });
  const restoredViews = [];
  const restored = new Session({ ...parseJoinURL(host.credentials().joinURL), name: "Readouts", resume: readouts.resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
  phones.push(restored); restored.on("view", frame => restoredViews.push(frame.view));
  await restored.connect();
  await waitFor(() => restoredViews.some(view => view.instruments?.lcd?.[0] === "OFFLINE"), "saved readouts on phone resume");
  advance();
  await stage("instruments-done");
  await finished(instrumentRun);
  for (const session of phones) session.close();
  for (const id of [...host.players.keys()]) host.remove(id);
  const featurePhone = await phone("Features");
  featurePhone.reportMotion({ tilt: "needs-permission", receiving: false });
  featurePhone.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true, { at: performance.now() });
  const patches = [], featureViews = [], surfaceCommands = [];
  featurePhone.on("surface-patch", patch => patches.push(patch));
  featurePhone.on("view", ({ view }) => { featureViews.push(view); if (view.id) featurePhone.viewResult(view.id, "shown"); });
  host.wss.on("connection", socket => socket.on("message", (raw, isBinary) => {
    if (isBinary) return;
    const frame = JSON.parse(raw.toString());
    if (frame.command === "surface-patch") surfaceCommands.push({ at: performance.now(), patch: frame.payload.patch });
  }));
  await delay(30);
  const featureEnv = { CONTROLLER_PLUS_QA_ENDPOINT: host.credentials().endpoint, CONTROLLER_PLUS_QA_ROOM: host.room,
    CONTROLLER_PLUS_QA_HOST_TOKEN: host.credentials().hostToken, CONTROLLER_PLUS_QA_PLAYER: featurePhone.playerId };
  const featureRun = godot("features", featureEnv);
  await stage("features-final");
  await waitFor(() => patches.some(p => p.parts?.score?.text === "199"), "trailing surface patch");
  const featureSaved = () => host.players.get(featurePhone.playerId).view;
  assert.equal(featureSaved().surface.root.children[0].text, "199");
  assert.equal(featureSaved().surface.root.children[0].title, undefined);
  assert.equal(featureSaved().surface.root.children[1].keys[0].badge, "199");
  const display = featureSaved().surface.root.children[0];
  assert.equal(display.sub, "s".repeat(256));
  assert.deepEqual(display.meter, { label: "m".repeat(24), value: 199, max: 200 });
  assert.deepEqual(display.flash, { text: "f".repeat(120), tone: "good", id: "199" });
  assert.equal(featureSaved().surface.root.children[1].keys[0].label, "a".repeat(96));
  const initialDisplay = featureViews.find(view => view.id === "surface-1").surface.root.children[0];
  for (const [field, length] of [["title", 80], ["text", 512], ["sub", 256], ["cover", 80]]) assert.equal(initialDisplay[field].length, length);
  assert.equal(initialDisplay.tips[0].length, 256);
  const sent = stages.get("features-final").patchTimes;
  assert.equal(surfaceCommands.length, sent.length, "each send observed by Godot reached the host");
  assert.ok(sent.length >= 2 && sent.length <= 200);
  for (let i = 1; i < sent.length; ++i)
    assert.ok(sent[i] - sent[i - 1] >= 50, "at most one patch per 50 ms on the sending clock");
  assert.equal(host.players.get(featurePhone.playerId).input.buttons[0], 1);
  const nextFeature = () => host.hostFrame({ type: "player-event", playerId: featurePhone.playerId, event: "qa-next", payload: {} });
  nextFeature();
  await stage("features-partial");
  await waitFor(() => patches.some(p => p.parts?.score?.meter?.value === 7), "partial LCD replacement");
  assert.deepEqual(featureSaved().surface.root.children[0].meter, { value: 7 });
  assert.deepEqual(featureSaved().surface.root.children[0].flash, { text: "Partial" });
  nextFeature();
  await stage("features-cleared");
  await waitFor(() => patches.some(p => p.parts?.score?.sub === null && p.parts?.score?.meter === null && p.parts?.score?.flash === null), "LCD clears");
  for (const field of ["sub", "meter", "flash"]) assert.equal(featureSaved().surface.root.children[0][field], undefined);
  assert.equal(host.players.get(featurePhone.playerId).input.buttons[0], 1);
  host.hostFrame({ type: "player-event", playerId: featurePhone.playerId, event: "qa-next", payload: {} });
  await stage("features-drop-ready");
  assert.equal(featureSaved().layout, "compact");
  assert.equal(featureSaved().move, "dpad");
  assert.deepEqual(featureSaved().buttons, [{ id: "face.south", label: "Jump" }]);
  assert.deepEqual(featureSaved().captions, { "stick.left": "Move", "face.south": "Jump" });
  assert.equal(featureSaved().id, "compact-1");
  for (const socket of host.hosts) socket.terminate();
  await stage("features-done");
  await finished(featureRun);
  host.features.clear();
  const legacyRun = godot("features", { ...featureEnv, CONTROLLER_PLUS_QA_LEGACY: "1" });
  await stage("features-legacy");
  await finished(legacyRun);
  // open_relay_room: a stand-in for the relay's Room API answers with this host's credentials (the
  // relay's answer has the same fields), so the hub's request, parsing, connection and end are real.
  const relayCommands = [];
  host.on("command", ({ command }) => relayCommands.push(command));
  server.on("request", (req, res) => {
    if (req.method !== "POST" || req.url !== "/relay/api/rooms") return;
    let body = "";
    req.on("data", chunk => { body += chunk; });
    req.on("end", () => {
      const { game, maxPlayers } = JSON.parse(body);
      if (game.id === "busy-game") return res.writeHead(429, { "Content-Type": "application/json", "Retry-After": "60" }).end(JSON.stringify({ error: "room_limit", message: "Your network has many relay rooms open already." }));
      assert.deepEqual([game, maxPlayers], [{ id: "godot-relay", name: "Godot relay" }, 4]);
      res.writeHead(201, { "Content-Type": "application/json" }).end(JSON.stringify({ ...host.credentials(), endpoint: host.credentials().endpoint.replace(":" + port, ":" + hanging.address().port), joinCode: "ABC234", qrSVG: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 8 8\"><rect width=\"8\" height=\"8\"/></svg>", tier: "standard", expires: new Date(Date.now() + 6 * 3600000).toISOString() }));
    });
  });
  // The first connection to the room hangs: it is accepted and never answered. The add-on gives it up and the next one works.
  let connections = 0; const open = new Set();
  hanging = net.createServer(socket => {
    open.add(socket); socket.on("error", () => {}).on("close", () => open.delete(socket));
    if (++connections === 1) return;
    const up = net.connect(port, "127.0.0.1"); open.add(up); up.on("error", () => {}).on("close", () => open.delete(up)); socket.pipe(up).pipe(socket);
  });
  hanging.drop = () => { for (const socket of open) socket.destroy(); };
  await new Promise(resolve => hanging.listen(0, "127.0.0.1", resolve));
  const relayStarted = Date.now();
  const relayRun = godot("relay", { CONTROLLER_PLUS_QA_RELAY: "http://127.0.0.1:" + port });
  await waitFor(() => stages.has("relay-connected"), "relay-connected", 25000);
  assert.equal(connections, 2);
  assert.ok(Date.now() - relayStarted > 8000, "The hanging connection was given up too early");
  const relayPhone = await phone("Cy");
  relayPhone.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true);
  await stage("relay-input");
  await finished(relayRun);
  await waitFor(() => relayCommands.includes("end"), "close() ending the room");
  await checkNearestRelay(async cases => { const run = godot("relays", { CONTROLLER_PLUS_QA_CASES: JSON.stringify(cases) }); await finished(run); return run.output; });
  console.log("Godot and Session phone checks passed on port " + port + ". Logs: " + project);
  console.log("Godot writes restricted to scratch: " + project);
} finally {
  if (task && !task.exited) {
    task.child.kill("SIGTERM");
    await Promise.race([task.done, delay(2000)]);
    if (!task.exited) { task.child.kill("SIGKILL"); await task.done; }
  }
  for (const session of phones) session.close();
  if (hanging) { hanging.drop(); await new Promise(resolve => hanging.close(resolve)); }
  if (host) await host.close();
  if (server) await new Promise(resolve => server.close(resolve));
  process.removeListener("SIGINT", interrupt);
  process.removeListener("SIGTERM", interrupt);
}
