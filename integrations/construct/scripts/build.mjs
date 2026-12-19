#!/usr/bin/env node
// Builds the Construct 3 add-on from this checkout:  node integrations/construct/scripts/build.mjs [--out DIR]
//
// 1. copies integrations/construct/addon into DIR/stage,
// 2. copies the SDK modules the runtime needs into c3runtime/sdk as .js files (relative imports rewritten),
// 3. bundles the QR encoder from the SDK's own `qrcode` dependency into c3runtime/sdk/qr-core.js,
// 4. checks addon.json's file-list against the staged files,
// 5. writes DIR/controller-plus-phones-<version>.c3addon: a zip with fixed timestamps, so the same sources
//    always give the same bytes.
// No network, no installs, no credentials.
import { mkdirSync, rmSync, readFileSync, writeFileSync, cpSync, readdirSync, statSync, existsSync } from "node:fs";
import { deflateRawSync, crc32 } from "node:zlib";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const addon = path.join(root, "integrations/construct/addon");

export function build({ out = path.join(os.tmpdir(), "controller-plus-construct") } = {}) {
  out = path.resolve(out);
  const stage = path.join(out, "stage"), modules = path.join(out, "modules");
  rmSync(stage, { recursive: true, force: true });
  mkdirSync(stage, { recursive: true });
  cpSync(addon, stage, { recursive: true });
  const sdk = path.join(stage, "c3runtime/sdk");
  mkdirSync(sdk, { recursive: true });

  // 2. SDK modules: the import closure of relay-host.mjs and actions.mjs.
  const seen = new Set(), queue = ["src/relay-host.mjs", "src/actions.mjs"].map((f) => path.join(root, f));
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(/\bfrom\s*["'](\.[^"']+)["']|\bimport\s*["'](\.[^"']+)["']/g))
      queue.push(path.resolve(path.dirname(file), m[1] ?? m[2]));
  }
  for (const file of seen) {
    const name = path.basename(file, ".mjs") + ".js";
    const rewritten = readFileSync(file, "utf8").replace(/\b(from|import)(\s*)(["'])(\.\/[^"']+)\.mjs\3/g, "$1$2$3$4.js$3");
    if (/\b(?:from|import)\s*["']\.[^"']*\.mjs["']/.test(rewritten)) throw new Error(`Unrewritten import in ${file}`);
    writeFileSync(path.join(sdk, name), rewritten);
  }

  // 3. QR encoder from the already-reviewed `qrcode` and `dijkstrajs` dependencies.
  writeFileSync(path.join(sdk, "qr-core.js"), bundleQR());
  writeFileSync(path.join(sdk, "LICENSE.md"), readFileSync(path.join(root, "integrations/construct/LICENSE.md")));
  const lic = (p) => readFileSync(path.join(root, "node_modules", p), "utf8").trim();
  writeFileSync(path.join(sdk, "THIRD-PARTY.md"),
    "# Third-party code in qr-core.js\n\nThe QR encoder is built from these packages, both under the MIT license.\n\n## qrcode 1.5.4\n\n" +
    lic("qrcode/license") + "\n\n## dijkstrajs 1.0.3\n\n" + lic("dijkstrajs/LICENSE.md") + "\n");

  // 3b. Construct's export copies only the standard runtime files (main, plugin, type, instance, conditions, actions,
  // expressions, domSide). Anything else a runtime file imports is not exported and the game fails to load it. So the
  // shipped runtime is bundled into instance.js (the modular tree is kept in DIR/modules for the unit tests).
  rmSync(modules, { recursive: true, force: true });
  cpSync(stage, modules, { recursive: true });
  bundleRuntime(stage);

  // 4. addon.json against the staged files.
  const meta = JSON.parse(readFileSync(path.join(stage, "addon.json"), "utf8"));
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  if (!meta.version.startsWith(pkg.version + ".")) throw new Error(`addon.json version ${meta.version} does not follow package version ${pkg.version}`);
  const files = list(stage).sort();
  const listed = [...meta["file-list"]].sort();
  const missing = listed.filter((f) => !files.includes(f)), extra = files.filter((f) => !listed.includes(f));
  if (missing.length || extra.length) throw new Error(`file-list mismatch. Missing: ${missing.join(", ") || "none"}. Not listed: ${extra.join(", ") || "none"}`);

  // 5. Reproducible zip.
  const target = path.join(out, `controller-plus-phones-${meta.version}.c3addon`);
  writeFileSync(target, zip(stage, files));
  return { stage, modules, target, files };
}

// Flattens the modules instance.js imports into instance.js itself. Each module becomes a function scope that returns
// its exports, so equal names in different modules cannot clash. Supports exactly the import/export forms the runtime
// uses and fails loudly on anything else (default exports, `export let`, import cycles, dynamic import).
function bundleRuntime(stage) {
  const dir = path.join(stage, "c3runtime");
  const order = [], state = new Map();
  // Evaluation order follows real imports. `export {..} from` is a lazy getter, so it is not an ordering edge; this is what
  // lets remote.js and remote-hand.js (which import each other's names) bundle without a cycle.
  const visit = (file) => {
    if (state.get(file) === 2) return;
    if (state.get(file) === 1) throw new Error("Import cycle through " + file);
    state.set(file, 1);
    const src = readFileSync(file, "utf8");
    for (const spec of importsOf(src)) visit(path.resolve(path.dirname(file), spec));
    state.set(file, 2); order.push(file);
    for (const spec of reexportsOf(src)) visit(path.resolve(path.dirname(file), spec));
  };
  const importsOf = (src) => [...src.matchAll(/^\s*import\b[^;]*?\bfrom\s*["'](\.[^"']+)["']|^\s*import\s*["'](\.[^"']+)["']/gm)].map((m) => m[1] ?? m[2]);
  const reexportsOf = (src) => [...src.matchAll(/^\s*export\s*\{[^}]*\}\s*from\s*["'](\.[^"']+)["']/gm)].map((m) => m[1]);
  const entry = path.join(dir, "instance.js");
  for (const spec of importsOf(readFileSync(entry, "utf8"))) visit(path.resolve(dir, spec));
  const id = (file) => "__m" + order.indexOf(file);
  const names = (list) => list.split(",").map((s) => s.trim()).filter(Boolean).map((s) => { const [a, b] = s.split(/\s+as\s+/); return [a, b || a]; });
  const transform = (file, { isEntry = false } = {}) => {
    let src = readFileSync(file, "utf8");
    if (/^\s*export\s+(default|let|var)\b|\bimport\s*\(/m.test(src)) throw new Error("Unsupported module syntax in " + file);
    const exported = [];                                       // [exportName, expression]
    const target = (spec) => id(path.resolve(path.dirname(file), spec));
    src = src.replace(/^\s*import\s+\*\s+as\s+(\w+)\s+from\s*["'](\.[^"']+)["'];?/gm, (_, ns, spec) => `const ${ns} = ${target(spec)};`);
    src = src.replace(/^\s*import\s*\{([^}]*)\}\s*from\s*["'](\.[^"']+)["'];?/gm, (_, list, spec) =>
      `const { ${names(list).map(([a, b]) => (a === b ? a : `${a}: ${b}`)).join(", ")} } = ${target(spec)};`);
    src = src.replace(/^\s*import\s*["'](\.[^"']+)["'];?/gm, "");
    src = src.replace(/^\s*export\s*\{([^}]*)\}\s*from\s*["'](\.[^"']+)["'];?/gm, (_, list, spec) => {
      for (const [a, b] of names(list)) exported.push([b, `${target(spec)}.${a}`, true]);
      return "";
    });
    src = src.replace(/^\s*export\s*\{([^}]*)\};?/gm, (_, list) => { for (const [a, b] of names(list)) exported.push([b, a]); return ""; });
    src = src.replace(/^(\s*)export\s+((?:async\s+)?function\s*\*?\s*(\w+)|class\s+(\w+)|const\s+(\w+))/gm, (_, ws, rest, f, c, k) => { exported.push([f || c || k, f || c || k]); return ws + rest; });
    if (/^\s*export\b/m.test(src)) throw new Error("Unhandled export in " + file);
    if (/^\s*import\b/m.test(src)) throw new Error("Unhandled import in " + file);
    return { src, exported };
  };
  const parts = order.map((file) => {
    const { src, exported } = transform(file);
    return `// ---- ${path.relative(dir, file).split(path.sep).join("/")}\nconst ${id(file)} = (() => {\n${src}\nreturn { ${exported.map(([n, e, lazy]) => (lazy ? `get ${JSON.stringify(n)}() { return ${e}; }` : n === e ? n : `${JSON.stringify(n)}: ${e}`)).join(", ")} };\n})();`;
  });
  const own = transform(entry, { isEntry: true });
  const comment = (text) => text.trim().split("\n").map((l) => " * " + l).join("\n").replace(/\*\//g, "* /");
  const bridge = id(path.join(dir, "bridge.js"));
  // An exported game contains only this file, so the license and third-party notices travel inside it.
  const header = `/* Controller+ phones: runtime bundle generated by integrations/construct/scripts/build.mjs. Do not edit.\n` +
    ` * Contains the Controller+ SDK modules and this add-on's runtime, under the license below, and the QR encoder under the MIT notices below.\n *\n` +
    `${comment(readFileSync(path.join(dir, "sdk/LICENSE.md"), "utf8"))}\n *\n${comment(readFileSync(path.join(dir, "sdk/THIRD-PARTY.md"), "utf8"))}\n */\n`;
  writeFileSync(entry, `${header}${parts.join("\n\n")}\n\n// ---- instance.js\n${own.src}\nexport const BUTTONS = ${bridge}.BUTTONS, ACTIONS = ${bridge}.ACTIONS;\n`);
  const expr = path.join(dir, "expressions.js");
  writeFileSync(expr, readFileSync(expr, "utf8").replace('from "./bridge.js"', 'from "./instance.js"'));
  for (const file of order) rmSync(file);
  rmSync(path.join(dir, "sdk/qr-core.js"), { force: true });
}

function list(dir, base = dir) {
  return readdirSync(dir).flatMap((n) => {
    const p = path.join(dir, n);
    return statSync(p).isDirectory() ? list(p, base) : [path.relative(base, p).split(path.sep).join("/")];
  });
}

function bundleQR() {
  const lib = path.join(root, "node_modules/qrcode/lib/core");
  const modules = {};
  const add = (id, file) => { if (modules[id]) return; modules[id] = readFileSync(file, "utf8"); };
  const walk = (id, file) => {
    if (modules[id]) return;
    add(id, file);
    for (const m of modules[id].matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      if (m[1].startsWith(".")) {
        const next = path.resolve(path.dirname(file), m[1].endsWith(".js") ? m[1] : m[1] + ".js");
        walk(next, next);
      } else if (m[1] === "dijkstrajs") {
        const d = path.join(root, "node_modules/dijkstrajs/dijkstra.js");
        walk("dijkstrajs", d);
      } else throw new Error("Unexpected dependency " + m[1]);
    }
  };
  const entry = path.join(lib, "qrcode.js");
  walk(entry, entry);
  const ids = Object.keys(modules);
  const resolveMap = {};
  ids.forEach((id, n) => { resolveMap[id] = n; });
  const code = ids.map((id) => {
    const dir = id === "dijkstrajs" ? path.join(root, "node_modules/dijkstrajs") : path.dirname(id);
    const src = modules[id].replace(/require\(['"]([^'"]+)['"]\)/g, (_, spec) => {
      const key = spec === "dijkstrajs" ? "dijkstrajs" : path.resolve(dir, spec.endsWith(".js") ? spec : spec + ".js");
      return `__require(${resolveMap[key]})`;
    });
    return `function (module, exports, __require) {\n${src}\n}`;
  });
  return `// Generated by integrations/construct/scripts/build.mjs from qrcode 1.5.4 (MIT). Do not edit.\n` +
    `const factories = [\n${code.join(",\n")}\n];\nconst cache = [];\n` +
    `function load(n) { if (cache[n]) return cache[n].exports; const m = cache[n] = { exports: {} }; factories[n](m, m.exports, load); return m.exports; }\n` +
    `export const create = load(${resolveMap[entry]}).create;\n`;
}

function zip(stage, files) {
  const DATE = 0x0021, TIME = 0; // 1980-01-01 00:00:00
  const locals = [], centrals = [];
  let offset = 0;
  for (const name of files) {
    const data = readFileSync(path.join(stage, name)), packed = deflateRawSync(data, { level: 9 });
    const nameBytes = Buffer.from(name), sum = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(0x0800, 6); local.writeUInt16LE(8, 8);
    local.writeUInt16LE(TIME, 10); local.writeUInt16LE(DATE, 12); local.writeUInt32LE(sum, 14);
    local.writeUInt32LE(packed.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10); central.writeUInt16LE(TIME, 12); central.writeUInt16LE(DATE, 14); central.writeUInt32LE(sum, 16);
    central.writeUInt32LE(packed.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameBytes.length, 28);
    central.writeUInt32LE(0o100644 << 16 >>> 0, 38); central.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, packed); centrals.push(central, nameBytes);
    offset += 30 + nameBytes.length + packed.length;
  }
  const directory = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf("--out");
  const result = build(i > 0 ? { out: process.argv[i + 1] } : {});
  console.log(`${result.files.length} files -> ${result.target}`);
}
