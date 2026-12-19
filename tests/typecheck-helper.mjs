import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import path from 'node:path';

const require = createRequire(import.meta.url);

export function typeScriptCompiler(t) {
  let packagePath;
  try {
    packagePath = require.resolve('typescript/package.json');
  } catch (error) {
    if (error.code !== 'MODULE_NOT_FOUND') throw error;
    t.skip('TypeScript is not installed; install it to check the TypeScript fixtures.');
    return null;
  }
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'));
  return path.resolve(path.dirname(packagePath), pkg.bin.tsc);
}
