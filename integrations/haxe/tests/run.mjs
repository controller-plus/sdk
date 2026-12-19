// Builds every Haxe target with the real compiler and runs all tests, one process at a time.
// Usage: node integrations/haxe/tests/run.mjs /absolute/scratch/dir
// Needs: haxe 4.3+, Node 22.12+, the SDK's node_modules (npm ci in the SDK root), Chrome for the browser test.
import path from "node:path";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const scratch = process.argv[2];
if (!scratch || !path.isAbsolute(scratch)) { console.error("Pass an absolute scratch directory."); process.exit(2); }
const here = path.dirname(fileURLToPath(import.meta.url));
const lib = path.resolve(here, "..");
const sdk = path.resolve(lib, "../..");
const haxe = process.env.HAXE || "haxe";
fs.mkdirSync(path.join(scratch, "build"), { recursive: true });
// The compiled files require "@controller-plus/sdk/..." as an installed project would; link it to this checkout.
const linked = path.join(scratch, "node_modules/@controller-plus/sdk");
fs.mkdirSync(path.dirname(linked), { recursive: true });
fs.rmSync(linked, { force: true });
fs.symlinkSync(sdk, linked, "dir");

const steps = [
  ["publishable contents", process.execPath, [path.join(here, "check-contents.mjs")], lib],
  ["typecheck library (require mode)", haxe, ["build-lib.hxml"], lib],
  ["typecheck library (global mode)", haxe, ["build-lib.hxml", "-D", "controllerplus_global"], lib],
  ["build unit tests", haxe, ["unit.hxml", "-js", path.join(scratch, "build/unit.js")], here],
  ["build soccer host", haxe, ["host.hxml", "-js", path.join(scratch, "build/soccer-host.cjs")], path.join(lib, "samples/soccer")],
  ["build soccer web", haxe, ["web.hxml", "-js", path.join(scratch, "build/soccer-web.js")], path.join(lib, "samples/soccer")],
  ["unit tests (synthetic events)", process.execPath, [path.join(scratch, "build/unit.js")], scratch],
  ["e2e Node host + simulated phones", process.execPath, ["--test", path.join(here, "e2e-node.test.mjs")], sdk],
  ["e2e browser page + Chrome + phones", process.execPath, ["--test", path.join(here, "e2e-browser.test.mjs")], sdk],
];
let failed = 0;
for (const [name, cmd, args, cwd] of steps) {
  const r = spawnSync(cmd, args, { cwd, env: { ...process.env, CP_HAXE_SCRATCH: scratch }, encoding: "utf8" });
  const text = (r.stdout || "") + (r.stderr || "");
  const counts = [...text.matchAll(/^# (tests|pass|fail|skipped) (\d+)/gm)].map((m) => `${m[1]} ${m[2]}`).join(", ") || (text.match(/unit: .*|contents ok.*/)?.[0] ?? "");
  console.log(`${r.status === 0 ? "ok  " : "FAIL"} ${name}${counts ? " (" + counts + ")" : ""}`);
  if (r.status !== 0) { failed++; console.log(text.split("\n").slice(-30).join("\n")); }
}
process.exit(failed ? 1 : 0);
