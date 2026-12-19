import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, rmSync, readdirSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { validate } from "./harness/schema.mjs";
import { builtAddon } from "./harness/build-once.mjs";
import { build } from "../scripts/build.mjs";
import { build as buildAces } from "../scripts/gen-aces.mjs";
import { CONDITIONS, ACTIONS, EXPRESSIONS, PROPERTIES } from "../scripts/aces-spec.mjs";
import { startRuntime } from "./harness/runtime-host.mjs";

const addonDir = new URL("../addon/", import.meta.url);
const json = (file) => JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
const officialSDK = process.env.CONSTRUCT_ADDON_SDK; // a checkout of Scirra's construct-addon-sdk
const sha = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");

function allFiles(dir, base = dir) {
  return readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? allFiles(p, base) : [path.relative(base, p).split(path.sep).join("/")]; });
}

function checkPlaceholders(display, count, id) {
  assert.ok(display, `${id} has display text`);
  const used = new Set([...display.matchAll(/\{(\d+)\}/g)].map((m) => Number(m[1])));
  for (let i = 0; i < count; i++) assert.ok(used.has(i), `${id} display-text uses {${i}}`);
  for (const i of used) assert.ok(i < count, `${id} display-text has no extra {${i}}`);
}

test("addon.json, aces.json and en-US.json satisfy Scirra's official plugin schemas", { skip: !officialSDK && "set CONSTRUCT_ADDON_SDK to a construct-addon-sdk checkout" }, () => {
  const dir = path.join(officialSDK, "plugin-sdk");
  const { stage } = builtAddon();
  for (const [file, schema] of [["addon.json", "plugin.addon.schema.json"], ["aces.json", "aces.schema.json"], ["lang/en-US.json", "plugin.lang.schema.json"]]) {
    const errors = validate(json(path.join(dir, schema)), json(path.join(stage, file)));
    assert.deepEqual(errors, [], `${file} against ${schema}`);
  }
  // The checker is not vacuous: it rejects broken metadata.
  const addonSchema = json(path.join(dir, "plugin.addon.schema.json")), good = json(path.join(stage, "addon.json"));
  assert.ok(validate(addonSchema, { ...good, id: undefined }).length > 0, "missing id is reported");
  assert.ok(validate(addonSchema, { ...good, type: "widget" }).length > 0, "unknown type is reported");
  assert.ok(validate(addonSchema, { ...good, "file-list": [3] }).length > 0, "wrong item type is reported");
  // The same fields the official samples carry.
  const sample = json(path.join(dir, "domMessagingPlugin/addon.json"));
  for (const key of Object.keys(sample)) if (key !== "$schema") assert.ok(key in json(new URL("addon.json", addonDir)), `addon.json has ${key}`);
});

test("the editor and runtime scripts use the same plugin API calls as the official samples", { skip: !officialSDK && "set CONSTRUCT_ADDON_SDK" }, () => {
  const sample = path.join(officialSDK, "plugin-sdk/domMessagingPlugin");
  for (const [needle, file] of [["SetIsSingleGlobal(true)", "plugin.js"], ["SetDOMSideScripts", "plugin.js"], ["SetRuntimeModuleMainScript(\"c3runtime/main.js\")", "plugin.js"],
    ["globalThis.RuntimeInterface.AddDOMHandlerClass", "c3runtime/domSide.js"], ["extends globalThis.DOMHandler", "c3runtime/domSide.js"],
    ["extends globalThis.ISDKInstanceBase", "c3runtime/instance.js"], ["domComponentId", "c3runtime/instance.js"]]) {
    assert.ok(readFileSync(new URL(file, addonDir), "utf8").includes(needle), `${file} has ${needle}`);
    assert.ok(readFileSync(path.join(sample, file), "utf8").includes(needle), `the official sample's ${file} has ${needle}`);
  }
});

test("aces.json and the language file are generated from the spec and match the runtime", async () => {
  const { stage } = builtAddon();
  const { aces, lang } = buildAces();
  delete aces.$schema; delete lang.$schema;
  assert.deepEqual(json(path.join(stage, "aces.json")), aces, "run node integrations/construct/scripts/gen-aces.mjs");
  assert.deepEqual(json(path.join(stage, "lang/en-US.json")), lang);
  const names = await (async () => { const rt = await startRuntime({ mode: "main", stage }); const n = await rt.names(); return n; })();
  assert.deepEqual(CONDITIONS.map((c) => c[2]).sort(), names.Cnds.sort(), "every condition has a runtime function");
  assert.deepEqual(ACTIONS.map((c) => c[2]).sort(), names.Acts.sort());
  assert.deepEqual(EXPRESSIONS.map((c) => c[2]).sort(), names.Exps.sort());
  // Every ACE, parameter and property is localized; nothing is hard coded in the editor script.
  const text = lang.text.plugins.controllerplus_phones;
  for (const [, id, , , , , o] of [...CONDITIONS, ...ACTIONS]) for (const p of o.params ?? []) assert.ok(p.name && p.desc, `${id}.${p.id} has text`);
  for (const p of PROPERTIES) assert.ok(text.properties[p.id].name);
  // Construct refuses to load a plugin whose display-text leaves out a parameter ("missing placeholder"), found by
  // installing the built add-on in the real editor. Each parameter must appear, and no placeholder may be extra.
  for (const [, id, , , , , o] of CONDITIONS) checkPlaceholders(text.conditions[id]["display-text"], o.params?.length ?? 0, id);
  for (const [, id, , , , , o] of ACTIONS) checkPlaceholders(text.actions[id]["display-text"], o.params?.length ?? 0, id);
  for (const [, id] of EXPRESSIONS) assert.ok(text.expressions[id]["translated-name"]);
  const editor = readFileSync(new URL("plugin.js", addonDir), "utf8");
  assert.ok(editor.includes('lang(".name")') && editor.includes('lang(".description")') && !/SetName\(\s*["']/.test(editor), "plugin.js takes its name from the language file");
  assert.equal(PROPERTIES.length, 4);
  assert.ok(!PROPERTIES.some((p) => /token|secret|password|key/i.test(p.id)), "no credential is a project property");
  assert.ok(!JSON.stringify(json(new URL("addon.json", addonDir))).match(/token|secret/i));
});

test(".c3addon is a valid, reproducible zip whose entries equal the file-list", () => {
  const first = builtAddon();
  assert.equal(execFileSync("unzip", ["-tq", first.target]).toString().includes("No errors"), true);
  const listed = execFileSync("unzip", ["-Z1", first.target]).toString().trim().split("\n").sort();
  assert.deepEqual(listed, [...json(path.join(first.stage, "addon.json"))["file-list"]].sort());
  assert.ok(listed.includes("addon.json") && !listed.some((f) => f.startsWith("/") || f.includes("..") || f === "package.json"), "addon.json at the zip root; nothing outside it");
  const other = mkdtempSync(path.join(os.tmpdir(), "construct-repro-"));
  try {
    const second = build({ out: other });
    assert.equal(sha(second.target), sha(first.target), "same sources give the same bytes");
  } finally { rmSync(other, { recursive: true, force: true }); }
});

test("the built runtime has no root-only imports, no page globals and no credentials", () => {
  const { stage } = builtAddon();
  const files = allFiles(stage).filter((f) => f.endsWith(".js") && f.startsWith("c3runtime/"));
  for (const f of files) {
    const source = readFileSync(path.join(stage, f), "utf8");
    for (const m of source.matchAll(/^\s*(?:import\s*(?:[^'";]*?\bfrom\s*)?|export\s[^'";]*?\bfrom\s*)["']([^"']+)["']/gm)) {
      if (f.includes("domSide")) continue;
      assert.ok(m[1].startsWith("./"), `${f} imports ${m[1]}: only relative imports work from an installed add-on`);
      assert.ok(existsSync(path.join(stage, path.dirname(f), m[1])), `${f} import ${m[1]} resolves inside the add-on`);
    }
    assert.ok(!/\/Users\/|node_modules|file:\/\/|C:\\\\/.test(source.replace(/\/\/.*$/gm, "")), `${f} has no machine path`);
    if (f !== "c3runtime/domSide.js") {
      // Runtime-side scripts also run in a Web Worker: the page's globals are only reachable through globalThis feature checks.
      const code = source.replace(/\/\*[\s\S]*?\*\/|(^|[^:"'`])\/\/.*$/gm, "$1");
      assert.ok(!/(?<![.\w])(window|document|localStorage|sessionStorage|XMLHttpRequest)\b(?!\s*:)/.test(code.replace(/globalThis\.\w+/g, "")), `${f} uses a page global outside globalThis feature checks`);
    }
  }
  // Construct's export copies only these runtime files. Anything else the runtime imports would be a 404 in an exported game
  // (found by exporting the real sample project in the editor), so the SDK, bridge and QR encoder are bundled into instance.js.
  const standard = ["main", "plugin", "type", "instance", "conditions", "actions", "expressions", "domSide"].map((n) => `c3runtime/${n}.js`);
  assert.deepEqual(files.filter((f) => f.startsWith("c3runtime/") && f.endsWith(".js")).sort(), standard.sort());
  const bundle = readFileSync(path.join(stage, "c3runtime/instance.js"), "utf8");
  for (const part of ["sdk/relay-host.js", "sdk/qr-core.js", "bridge.js", "sdk/relays.js"]) assert.ok(bundle.includes(`// ---- ${part}\n`), `${part} is in the bundle`);
  assert.ok(/Integration License, version 0\.1/.test(bundle.slice(0, 8000)) && /qrcode 1\.5\.4/.test(bundle.slice(0, 8000)), "the bundle carries the license and the third-party notice, because an export has no other file");
});
