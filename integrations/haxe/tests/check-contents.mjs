// Checks what would ship: the files in this folder, not the build output.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const lib = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sdk = JSON.parse(fs.readFileSync(path.join(lib, "../../package.json"), "utf8"));
const manifest = JSON.parse(fs.readFileSync(path.join(lib, "haxelib.json"), "utf8"));
assert.equal(manifest.version, sdk.version, "haxelib version follows the SDK version");
assert.ok(fs.statSync(path.join(lib, manifest.classPath)).isDirectory(), "classPath exists");
for (const f of ["README.md", "LICENSE.md"]) assert.ok(fs.existsSync(path.join(lib, f)), f + " present");
function* walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "build" || e.name === "node_modules") continue;
    const p = path.join(dir, e.name);
    e.isDirectory() ? yield* walk(p) : yield p;
  }
}
let n = 0;
for (const file of walk(lib)) {
  n++;
  const text = fs.readFileSync(file, "utf8");
  const rel = path.relative(lib, file);
  if (rel === path.join("tests", "check-contents.mjs")) continue;
  assert.doesNotMatch(text, /\/Users\/|\/home\/[a-z]|ControllerPlusLab|[A-Za-z]:\\Users/, `${rel}: machine path`);
  assert.doesNotMatch(text, /[—–]/, `${rel}: no em or en dash`);
  assert.doesNotMatch(text, /rejectUnauthorized|NODE_TLS_REJECT|--insecure|-k\b.*https/i, `${rel}: no TLS-disabling advice`);
  if (!/tests[\\/]/.test(rel)) assert.doesNotMatch(text, /hostToken\s*=\s*["'][^"']{8,}/, `${rel}: no literal host token`);
}
console.log(`contents ok: ${n} files`);
