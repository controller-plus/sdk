import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gunzipSync } from "node:zlib";

const root = fileURLToPath(new URL("../", import.meta.url));
test("extracted npm archive contains the installable Python package used by the pygame starter", { timeout: 30000 }, async t => {
  const scratch = path.join(root, ".local");
  await mkdir(scratch, { recursive: true });
  const temp = await mkdtemp(path.join(scratch, "sdk-pack-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const packed = JSON.parse(execFileSync("npm", ["pack", "--json", "--ignore-scripts", "--pack-destination", temp], { cwd: root, encoding: "utf8" }));
  const tar = gunzipSync(await readFile(path.join(temp, packed[0].filename)));
  for (let offset = 0; offset + 512 <= tar.length; ) {
    const header = tar.subarray(offset, offset + 512);
    const string = bytes => bytes.toString("utf8").replace(/\0.*$/s, "");
    const name = string(header.subarray(0, 100));
    if (!name) break;
    const prefix = string(header.subarray(345, 500));
    const size = parseInt(string(header.subarray(124, 136)).trim(), 8) || 0;
    const file = path.resolve(temp, prefix ? `${prefix}/${name}` : name);
    assert.ok(file.startsWith(temp + path.sep), "archive paths stay in the extraction folder");
    if (header[156] === 0 || header[156] === 48) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, tar.subarray(offset + 512, offset + 512 + size));
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  const extracted = path.join(temp, "package"), python = path.join(extracted, "integrations/python");
  assert.deepEqual(await readFile(path.join(extracted, "web/pocket.wasm")), await readFile(path.join(root, "web/pocket.wasm")));
  for (const file of ["pyproject.toml", "README.md", "LICENSE.md", "controller_plus/__init__.py", "controller_plus/host.py", "controller_plus/native.py", "controller_plus/_abi.py", "controller_plus/py.typed"]) {
    assert.deepEqual(await readFile(path.join(python, file)), await readFile(path.join(root, "integrations/python", file)), `packed ${file}`);
  }
  const project = await readFile(path.join(python, "pyproject.toml"), "utf8");
  assert.match(project, /build-backend = "hatchling\.build"/);
  assert.match(project, /packages = \["controller_plus"\]/);
  assert.match(await readFile(path.join(extracted, "examples/pygame-starter/README.md"), "utf8"), /integrations\/python/);
  // Packaging can be checked with Node alone; Python/pip execution is a separate integration check.
  await t.test('shipped Remote hand tests run from an installed package with hoisted dependencies', async () => {
    const scope = path.join(temp, 'consumer/node_modules/@controller-plus');
    await mkdir(scope, {recursive: true});
    const installed = path.join(scope, 'sdk');
    await rename(extracted, installed);
    const env = {...process.env};
    delete env.NODE_TEST_CONTEXT;
    const result = spawnSync(process.execPath, ['--test', '--test-reporter=tap', path.join(installed, 'tests/remote-hand.test.mjs')],
      {cwd: path.join(temp, 'consumer'), env, encoding: 'utf8', timeout: 30000});
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /# fail 0/);
  });
});
