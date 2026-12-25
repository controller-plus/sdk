#!/usr/bin/env node
// Writes the Controller+ "Phone Dots" Construct 3 sample project:
//
//   node integrations/construct/sample/build-project.mjs [--out DIR] [--origin http://127.0.0.1:49070]
//
// The output is DIR/controller-plus-phone-dots.c3p, a plain zip in the same file layout Construct itself writes
// (project.c3proj, layouts/, eventSheets/, objectTypes/, icons/). The same sources give the same bytes: sids are
// derived from names, zip times are fixed, and the icons are drawn by this script. Nothing here is copied from
// another project. The project format is Construct's; the layout of the files was checked against Scirra's own
// sample project in the official Addon SDK.
//
// The sheet uses only the "Controller+ phones" add-on (plugin id ControllerPlus_Phones) plus Construct's own
// System and Text objects. Install the add-on first (see ../README.md); Construct then loads this project.
import { mkdirSync, writeFileSync } from "node:fs";
import { deflateRawSync, deflateSync, crc32 } from "node:zlib";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ADDON = { type: "plugin", id: "ControllerPlus_Phones", name: "Controller+ phones", author: "All Blue LLC",
  bundled: false, version: "0.40.1.0", sdkVersion: 2 };
const PHONES = "Phones", STATUS = "Status", DOT = "Dot";

// Stable 15 digit ids from a name, the way the editor's own ids look.
const sid = (name) => Number("1" + (BigInt("0x" + createHash("sha256").update("controller-plus-dots:" + name).digest("hex").slice(0, 14)) % 100000000000000n).toString().padStart(14, "0"));
const q = (s) => JSON.stringify(s);               // a string literal in an event expression

// ---- event sheet -------------------------------------------------------------------------------------------
let n = 0;
const cond = (objectClass, id, parameters) => ({ id, objectClass, sid: sid("c" + n++), ...(parameters && { parameters }) });
const act = (objectClass, id, parameters) => ({ id, objectClass, sid: sid("a" + n++), ...(parameters && { parameters }) });
const block = (conditions, actions, children) => ({ eventType: "block", conditions, actions, sid: sid("e" + n++), ...(children && { children }) });
const variable = (name, type, initialValue) => ({ eventType: "variable", name, type, initialValue, comment: "", isStatic: false, isConstant: false, sid: sid("v" + name) });
const comment = (text) => ({ eventType: "comment", text, sid: sid("m" + n++) });

export function eventSheet(origin) {
  const status = (text) => act(STATUS, "set-text", { text });
  return {
    name: "Phone Dots",
    events: [
      comment("Phone Dots. Start the local host first (node integrations/construct/sample/host.mjs). Each phone that joins gets a dot. The stick moves it, the main button scores, and only that phone gets the sound and buzz."),
      variable("speed", "number", "220"),
      // 1. Open the local room when the layout starts. The add-on reads the room and token from your host at run time.
      block([cond("System", "on-start-of-layout")], [
        act(DOT, "destroy"),
        act(PHONES, "open-local-room-from-url", { url: q(origin + "/host-credentials") }),
        status(q("Opening the room...")),
      ]),
      // 2. Show the QR code so phones can join.
      block([cond(PHONES, "on-room-ready")], [
        act(PHONES, "show-qr-overlay", { size: "240" }),
        status(q("Scan the code with your phone to join")),
      ]),
      block([cond(PHONES, "on-error")], [status(q("Problem: ") + " & Phones.LastError")]),
      // 3. A phone joins: make its dot and put a gamepad on that phone (only that phone).
      block([cond(PHONES, "on-player-joined")], [
        act("System", "create-object", { "object-to-create": DOT, layer: "0", x: "40", y: "120 + 60 * Phones.PlayerCount", "create-hierarchy": false, "template-name": q("") }),
        act(DOT, "set-instvar-value", { "instance-variable": "pid", value: "Phones.CurrentPlayer" }),
        act(DOT, "set-text", { text: q("● ") + " & Phones.CurrentPlayerName" }),
        act(PHONES, "set-gamepad", { player: "Phones.CurrentPlayer", title: q("Phone dots"), hint: q("Move the dot. A scores.") }),
      ]),
      // 4. The main button: score for that player and send a sound and a buzz to that phone only.
      block([cond(PHONES, "on-action-pressed", { player: q(""), action: "primary" }),
             cond(DOT, "compare-instance-variable", { "instance-variable": "pid", comparison: 0, value: "Phones.CurrentPlayer" })], [
        act(DOT, "add-to-instvar", { "instance-variable": "score", value: "1" }),
        act(DOT, "set-text", { text: q("● ") + " & Phones.PlayerName(Dot.pid) & \": \" & Dot.score" }),
        act(PHONES, "play-cue", { player: "Phones.CurrentPlayer", cue: q("game.pickup"), volume: "1" }),
        act(PHONES, "rumble", { player: "Phones.CurrentPlayer", low: "0.4", high: "0.2", ms: "100" }),
      ]),
      // 5. A question for one phone only; its answer comes back as On player event.
      block([cond(PHONES, "on-action-pressed", { player: q(""), action: "secondary" })], [
        act(PHONES, "show-choices", { player: "Phones.CurrentPlayer", title: q("Quick question"), text: q("Faster dots?"), choices: q("Yes|No") }),
      ]),
      block([cond(PHONES, "on-player-event", { player: q(""), event: q("choice") }),
             cond("System", "compare-two-values", { "first-value": "Phones.CurrentTarget", comparison: 0, "second-value": q("c1") })], [
        act(PHONES, "show-message", { player: "Phones.CurrentPlayer", title: q("Thanks"), text: q("You said yes.") }),
      ]),
      // 6. Every tick, move each dot by its own phone's stick.
      block([cond("System", "every-tick")], [
        act(DOT, "set-x", { x: "Dot.X + Phones.MoveX(Dot.pid) * speed * dt" }),
        act(DOT, "set-y", { y: "Dot.Y + Phones.MoveY(Dot.pid) * speed * dt" }),
      ]),
      // 7. A phone that is gone for good loses its dot.
      block([cond(PHONES, "on-player-removed"),
             cond(DOT, "compare-instance-variable", { "instance-variable": "pid", comparison: 0, value: "Phones.CurrentPlayer" })], [
        act(DOT, "destroy"),
      ]),
    ],
    sid: sid("sheet"),
  };
}

// ---- layout, objects, project --------------------------------------------------------------------------------
const color = (a = 1) => [1, 1, 1, a];
function textInstance(name, uid, x, y, w, h, text, size, instanceVariables = {}, visible = true) {
  return { type: name, properties: { text, "enable-bbcode": true, font: "Arial", size, "line-height": 0, bold: false, italic: false,
      color: [0, 0, 0, 1], "horizontal-alignment": "left", "vertical-alignment": "top", wrapping: "word", "text-direction": "ltr",
      "icon-set": -1, "initially-visible": visible, origin: "top-left", "read-aloud": false },
    uid, sid: sid("i" + name), tags: "", instanceVariables, behaviors: {}, showing: true, locked: false,
    world: { x, y, width: w, height: h, originX: 0, originY: 0, color: color(), angle: 0, zElevation: 0 } };
}
function layout() {
  return { name: "Game", layers: [{ name: "Layer 0", overriden: 0, subLayers: [], instances: [
      textInstance(STATUS, 1, 20, 16, 814, 80, "Start the host, then run the project", 20),
      // The template every player's dot is made from. It is destroyed when the layout starts.
      textInstance(DOT, 3, 400, 300, 220, 40, "\u25CF", 28, { pid: "", score: 0 })],
    sid: sid("layer"), effectTypes: [], isInitiallyVisible: true, isInitiallyInteractive: true, isHTMLElementsLayer: false,
    color: color(), backgroundColor: color(), isTransparent: false, parallaxX: 1, parallaxY: 1, scaleRate: 1, forceOwnTexture: false,
    renderingMode: "3d", drawOrder: "z-order", useRenderCells: false, blendMode: "normal", zElevation: 0, global: false }],
    "scene-graphs-folder-root": { items: [], subfolders: [] }, sid: sid("layout"), "nonworld-instances": [], effectTypes: [],
    width: 854, height: 480, unboundedScrolling: false, vpX: 0.5, vpY: 0.5, projection: "perspective", eventSheet: "Phone Dots" };
}
const textType = (name) => ({ name, "plugin-id": "Text", sid: sid("t" + name), isGlobal: false,
  instanceVariables: name === DOT ? [{ name: "pid", type: "string", desc: "", sid: sid("ivpid") }, { name: "score", type: "number", desc: "", sid: sid("ivscore") }] : [],
  behaviorTypes: [], effectTypes: [] });
const phonesType = () => ({ name: PHONES, "plugin-id": ADDON.id, sid: sid("tphones"),
  "singleglobal-inst": { type: PHONES, properties: { "game-id": "construct-phone-dots", "game-name": "Phone Dots", "max-players": 4, relay: "" }, uid: 2, sid: sid("iphones"), tags: "" } });

const ICONS = [[16, "icon-16.png", "app-icon"], [32, "icon-32.png", "app-icon"], [64, "icon-64.png", "app-icon"], [128, "icon-128.png", "app-icon"],
  [256, "icon-256.png", "app-icon"], [512, "icon-512.png", "app-icon"], [512, "loading-logo.png", "loading-logo"]];

function project() {
  const folder = { items: [], subfolders: [] };
  return { projectFormatVersion: 1, savedWithRelease: 41000, name: "Controller+ Phone Dots", runtime: "c3", useWorker: "auto", bundleAddons: false,
    usedAddons: [{ type: "plugin", id: "Text", name: "Text", author: "Scirra", bundled: false }, ADDON],
    uniqueId: "cpdots" + sid("project").toString(36).slice(0, 5),
    objectTypes: { items: [DOT, PHONES, STATUS], subfolders: [] }, autosaveData: null, containers: [], families: folder,
    layouts: { items: ["Game"], subfolders: [] }, eventSheets: { items: ["Phone Dots"], subfolders: [] },
    rootFileFolders: { script: folder, sound: folder, music: folder, video: folder, font: folder,
      icon: { items: ICONS.map(([, name, purpose]) => ({ name, type: "image/png", sid: sid("f" + name), "icon-info": { purpose } })), subfolders: [] }, general: folder },
    timelines: { items: [], subfolders: [] }, flowcharts: folder,
    properties: { description: "Every phone is a dot. Move it with the stick, score with the main button.", version: "1.0.0.0", author: "", authorEmail: "", authorWebsite: "",
      appId: "plus.controller.sample.phonedots", pixelRounding: false, zAxisScale: "normalized", fov: 0.7853981633974483, useLoaderLayout: false,
      fullscreenMode: "letterbox-scale", fullscreenQuality: "high", viewportFit: "auto", backgroundColor: [1, 1, 1], splashColor: [1, 1, 1],
      useThemeColor: false, themeColor: [1, 1, 1], orientations: "landscape", webgpu: "auto", gpuPreference: "high-performance", scriptsType: "module",
      framerateMode: "vsync", sampling: "trilinear", downscaling: "medium", renderingMode: "auto", anisotropicFiltering: "auto", zNear: 1, zFar: 10000,
      maxSpriteSheetSize: 2048, loaderStyle: "splash", preloadSounds: true, cordovaiOSScheme: "app", cordovaAndroidScheme: "https",
      autoReloadScriptsOnPreview: false, exportFileStructure: "folders", uidAllocationMode: "increment" },
    viewportWidth: 854, viewportHeight: 480, firstLayout: null };
}

// ---- icons, drawn here: a dark square with an orange dot and a smaller blue one -------------------------------
function png(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const disc = (x, y, cx, cy, r) => { const d = Math.hypot(x + 0.5 - cx * size, y + 0.5 - cy * size) - r * size; return Math.min(1, Math.max(0, 0.5 - d)); };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      let c = [20, 33, 61], a1 = disc(x, y, 0.38, 0.45, 0.24), a2 = disc(x, y, 0.7, 0.62, 0.14);
      c = c.map((v, i) => v + ([252, 163, 17][i] - v) * a1);
      c = c.map((v, i) => v + ([78, 168, 222][i] - v) * a2);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = Math.round(c[0]); raw[o + 1] = Math.round(c[1]); raw[o + 2] = Math.round(c[2]); raw[o + 3] = 255;
    }
  }
  const chunk = (type, data) => { const b = Buffer.alloc(12 + data.length); b.writeUInt32BE(data.length, 0); b.write(type, 4, "latin1"); data.copy(b, 8);
    b.writeUInt32BE(crc32(b.subarray(4, 8 + data.length)), 8 + data.length); return b; };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}

// ---- zip (fixed times, forward slashes) -----------------------------------------------------------------------
export function zip(entries) {
  const locals = [], centrals = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const stored = name.endsWith(".png"), body = stored ? data : deflateRawSync(data, { level: 9 }), nameBytes = Buffer.from(name), sum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(0, 10); local.writeUInt16LE(0x0021, 12); local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10); central.writeUInt16LE(0, 12); central.writeUInt16LE(0x0021, 14); central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(0o100644 << 16 >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, body); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

export function files({ origin = "http://127.0.0.1:49070" } = {}) {
  n = 0;
  const json = (o) => Buffer.from(JSON.stringify(o, null, "\t"));
  return [["project.c3proj", json(project())], ["layouts/Game.json", json(layout())], ["eventSheets/Phone Dots.json", json(eventSheet(origin))],
    ["objectTypes/Dot.json", json(textType(DOT))], ["objectTypes/Phones.json", json(phonesType())], ["objectTypes/Status.json", json(textType(STATUS))],
    ...ICONS.map(([size, name]) => ["icons/" + name, png(size)])];
}

export function buildProject({ out, origin } = {}) {
  out = path.resolve(out || "/tmp/controller-plus-construct");
  mkdirSync(out, { recursive: true });
  const target = path.join(out, "controller-plus-phone-dots.c3p");
  writeFileSync(target, zip(files({ origin })));
  return target;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
  console.log(buildProject({ out: arg("--out"), origin: arg("--origin") }));
}
