import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { planInstall, parseEditorVersion, inputSystemShipsInEditor } from '../scripts/unity-install.mjs';

const script = fileURLToPath(new URL('../scripts/unity-install.mjs', import.meta.url));
const unityFolder = fileURLToPath(new URL('../integrations/unity', import.meta.url));

function project(manifest, { version = '6000.7.0f1', handler = 1, raw } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cp unity install '));
  fs.mkdirSync(path.join(dir, 'Packages')); fs.mkdirSync(path.join(dir, 'ProjectSettings'));
  fs.writeFileSync(path.join(dir, 'Packages', 'manifest.json'), raw ?? JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(dir, 'ProjectSettings', 'ProjectVersion.txt'), `m_EditorVersion: ${version}\nm_EditorVersionWithRevision: ${version} (abc)\n`);
  fs.writeFileSync(path.join(dir, 'ProjectSettings', 'ProjectSettings.asset'), `PlayerSettings:\n  activeInputHandler: ${handler}\n`);
  return dir;
}
const run = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });

test('installer adds one relative file: line, keeps everything else, and is idempotent', () => {
  const dir = project({ dependencies: { 'com.unity.ugui': '2.0.0', 'com.unity.modules.ui': '1.0.0' }, scopedRegistries: [{ name: 'x', url: 'https://example.test', scopes: ['a'] }], testables: ['k'] });
  const tgz = path.join(dir, '..', `cp tar ball ${path.basename(dir)}.tgz`); fs.writeFileSync(tgz, 'x');
  try {
    const first = run('--project', dir, '--tarball', tgz);
    assert.equal(first.status, 0, first.stderr);
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8'));
    assert.equal(m.dependencies['plus.controller.input'], 'file:../../' + path.basename(tgz));
    assert.deepEqual(m.scopedRegistries, [{ name: 'x', url: 'https://example.test', scopes: ['a'] }]);
    assert.deepEqual(m.testables, ['k']);
    assert.equal(m.dependencies['com.unity.ugui'], '2.0.0');
    assert.deepEqual(Object.keys(m.dependencies), ['com.unity.ugui', 'com.unity.modules.ui', 'plus.controller.input']);
    const bytes = fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8');
    const again = run('--project', dir, '--tarball', tgz);
    assert.match(again.stdout, /Nothing to change/);
    assert.equal(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8'), bytes);
    assert.equal(run('--project', dir, '--remove').status, 0);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8')).dependencies), ['com.unity.ugui', 'com.unity.modules.ui']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); fs.rmSync(tgz, { force: true }); }
});

test('installer takes the package folder form, and a dry run writes nothing', () => {
  const dir = project({ dependencies: {} });
  try {
    const dry = run('--project', dir, '--source', unityFolder, '--dry-run');
    assert.equal(dry.status, 0, dry.stderr);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8')).dependencies, {});
    assert.equal(run('--project', dir, '--source', unityFolder).status, 0);
    assert.match(JSON.parse(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8')).dependencies['plus.controller.input'], /^file:.*integrations\/unity$/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('installer reports a 1.x Input System pin on 6000.7 (registry: ignored; local file: breaks) and removes it only on request; leaves other Editors alone', () => {
  const pinned = project({ dependencies: { 'com.unity.inputsystem': '1.7.0' } });
  const fine = project({ dependencies: { 'com.unity.inputsystem': '1.7.0' } }, { version: '2022.3.10f1' });
  const tgz = path.join(os.tmpdir(), 'cp-unity-test.tgz'); fs.writeFileSync(tgz, 'x');
  try {
    const warn = run('--project', pinned, '--tarball', tgz);
    assert.match(warn.stdout, /pins com\.unity\.inputsystem to 1\.7\.0\. Unity 6000\.7\.0f1 ignores/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(pinned, 'Packages', 'manifest.json'), 'utf8')).dependencies['com.unity.inputsystem'], '1.7.0');
    run('--project', pinned, '--tarball', tgz, '--unpin-input-system');
    assert.equal('com.unity.inputsystem' in JSON.parse(fs.readFileSync(path.join(pinned, 'Packages', 'manifest.json'), 'utf8')).dependencies, false);
    run('--project', fine, '--tarball', tgz, '--unpin-input-system');
    assert.equal(JSON.parse(fs.readFileSync(path.join(fine, 'Packages', 'manifest.json'), 'utf8')).dependencies['com.unity.inputsystem'], '1.7.0');
    assert.match(planInstall({ project: fine, tarball: tgz }).warnings.join('\n'), /has not been tested/);
    const local = project({ dependencies: { 'com.unity.inputsystem': 'file:../dl/com.unity.inputsystem-1.7.0.tgz' } });
    try {
      assert.match(planInstall({ project: local, tarball: tgz }).warnings.join('\n'), /old local copy .* does not compile/);
      const newer = project({ dependencies: { 'com.unity.inputsystem': 'file:../dl/com.unity.inputsystem-6.8.0.tgz' } });
      assert.deepEqual(planInstall({ project: newer, tarball: tgz }).warnings.filter(w => /inputsystem/.test(w)), []);
      fs.rmSync(newer, { recursive: true, force: true });
    } finally { fs.rmSync(local, { recursive: true, force: true }); }
  } finally { for (const d of [pinned, fine]) fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(tgz, { force: true }); }
});

test('installer reports old Active Input Handling without changing it, and refuses bad input', () => {
  const dir = project({ dependencies: {} }, { handler: 0 });
  const settings = path.join(dir, 'ProjectSettings', 'ProjectSettings.asset');
  const before = fs.readFileSync(settings, 'utf8');
  try {
    const plan = planInstall({ project: dir, source: unityFolder });
    assert.match(plan.warnings.join('\n'), /Active Input Handling is Input Manager \(Old\)/);
    assert.equal(run('--project', dir, '--source', unityFolder).status, 0);
    assert.equal(fs.readFileSync(settings, 'utf8'), before);
    assert.equal(run('--project', dir, '--tarball', path.join(dir, 'missing.tgz')).status, 1);
    assert.equal(run('--project', path.join(dir, 'Packages'), '--source', unityFolder).status, 1);
    fs.writeFileSync(path.join(dir, 'Packages', 'manifest.json'), '{ not json');
    const bad = run('--project', dir, '--source', unityFolder);
    assert.equal(bad.status, 1);
    assert.equal(fs.readFileSync(path.join(dir, 'Packages', 'manifest.json'), 'utf8'), '{ not json');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('editor version parsing', () => {
  assert.equal(parseEditorVersion('m_EditorVersion: 6000.7.0f1\n').minor, 7);
  assert.equal(inputSystemShipsInEditor(parseEditorVersion('m_EditorVersion: 6000.7.0f1')), true);
  assert.equal(inputSystemShipsInEditor(parseEditorVersion('m_EditorVersion: 6000.3.2f1')), false);
  assert.equal(inputSystemShipsInEditor(parseEditorVersion('m_EditorVersion: 2021.3.30f1')), false);
});
