import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {typeScriptCompiler} from './typecheck-helper.mjs';

test('every package entry point declares exactly its runtime value exports', async t => {
  const compiler = typeScriptCompiler(t);
  if (!compiler) return;
  const root = fileURLToPath(new URL('../', import.meta.url));
  await mkdir(path.join(root, '.local'), {recursive: true});
  const scratch = await mkdtemp(path.join(root, '.local/exports-'));
  t.after(() => rm(scratch, {recursive: true, force: true}));
  const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
  const fixture = [
    'type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;',
    'type Expect<T extends true> = T;',
  ];
  for (const [i, [subpath, entry]] of Object.entries(pkg.exports).entries()) {
    const specifier = pkg.name + (subpath === '.' ? '' : subpath.slice(1));
    const runtime = await import(new URL(entry.import, new URL('../', import.meta.url)));
    const names = Object.keys(runtime).sort().map(name => JSON.stringify(name)).join(' | ') || 'never';
    fixture.push(`// ${specifier}: runtime values, excluding type-only declarations.`,
      `type Entry${i} = Expect<Equal<keyof typeof import(${JSON.stringify(specifier)}), ${names}>>;`);
  }
  const file = path.join(scratch, 'exports.ts');
  await writeFile(file, fixture.join('\n'));
  const result = spawnSync(process.execPath, [compiler, '--strict', '--noEmit', '--target', 'ES2022',
    '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--lib', 'ES2022,DOM', '--types', 'node', '--skipLibCheck', 'false', file],
  {cwd: root, encoding: 'utf8'});
  assert.equal(result.status, 0, result.stdout + result.stderr + '\n' + fixture.join('\n'));
});
