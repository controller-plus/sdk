#!/usr/bin/env node
// The SDK suite in parallel: every test file in its own `node --test` process, POOL at a time.
// Browser tests are timing-sensitive under load, so files that fail in the parallel pass are rerun
// one at a time; only a file that also fails alone counts as a failure. About 10 minutes instead of 45.
// Usage: node scripts/test-fast.mjs [file-filter-substring ...]
import { spawn } from "node:child_process";
import { readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const POOL = Number(process.env.POOL || Math.max(2, Math.min(6, os.cpus().length - 4)));
const filters = process.argv.slice(2);
const files = readdirSync(path.join(root, "tests")).filter((f) => f.endsWith(".test.mjs"))
  .filter((f) => !filters.length || filters.some((s) => f.includes(s))).map((f) => path.join("tests", f));

function run(file) {
  return new Promise((resolve) => {
    let out = "";
    const child = spawn(process.execPath, ["--test", file], { cwd: root, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (out += d));
    child.on("close", (code) => resolve({ file, code, out }));
  });
}

async function pool(list, size, onDone) {
  const results = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, list.length) }, async () => {
    while (next < list.length) { const r = await run(list[next++]); results.push(r); onDone(r); }
  }));
  return results;
}

const started = Date.now();
let done = 0;
const first = await pool(files, POOL, (r) => process.stdout.write(`${++done}/${files.length} ${r.code ? "FAIL" : "ok  "} ${r.file}\n`));
const retry = first.filter((r) => r.code).map((r) => r.file);
if (retry.length) console.log(`\nRerunning ${retry.length} file(s) one at a time…`);
const failed = [];
for (const f of retry) {
  const r = await run(f);
  console.log(`${r.code ? "FAIL" : "ok  "} ${f} (alone)`);
  if (r.code) { failed.push(f); console.log(r.out.split("\n").filter((l) => /not ok|Error|expected|actual/.test(l)).slice(0, 20).join("\n")); }
}
console.log(`\n${files.length} files, ${retry.length} retried, ${failed.length} failed, ${((Date.now() - started) / 60000).toFixed(1)} min`);
process.exit(failed.length ? 1 : 0);
