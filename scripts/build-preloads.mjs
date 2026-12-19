#!/usr/bin/env node
// web/controller.html lists every module the browser controller imports as modulepreload links.
// Without them a phone discovers the modules one import level per network round trip (four
// levels today); with them it fetches all of them together, right after the page itself.
//
// Run this after adding or removing an import under web/ or src/:
//   node scripts/build-preloads.mjs          rewrite web/controller.html
//   node scripts/build-preloads.mjs --check  exit 1 when the list is out of date
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const page = path.join(root, 'web/controller.html');
const ENTRY = 'web/controller.mjs';
const SCRIPT = `<script type="module" src="/sdk/${ENTRY}"></script>`;
const BLOCK = /<!-- preload:start -->[\s\S]*?<!-- preload:end -->/;
// Static imports and re-exports only: import() is lazy on purpose and stays out of the list.
const IMPORT = /(?:^|[;\n])\s*(?:import|export)\s+(?:[\w*{}\s,$]+\s+from\s+)?["'](\.{1,2}\/[^"']+)["']/g;

/** Every module reachable from entry through static imports, parents before children. */
export function moduleGraph(entry = ENTRY) {
  const seen = new Set([entry]), queue = [entry];
  for (const rel of queue) {
    const source = fs.readFileSync(path.join(root, rel), 'utf8');
    for (const match of source.matchAll(IMPORT)) {
      const next = path.posix.normalize(path.posix.join(path.posix.dirname(rel), match[1]));
      if (!seen.has(next)) { seen.add(next); queue.push(next); }
    }
  }
  return queue;
}

/** The page with its preload block rebuilt from today's imports. */
export function withPreloads(html) {
  // The entry has its own script tag; the links cover everything it goes on to import.
  const links = moduleGraph().slice(1).map(rel => `<link rel="modulepreload" href="/sdk/${rel}">`).join('');
  const block = `<!-- preload:start -->${links}<!-- preload:end -->`;
  if (BLOCK.test(html)) return html.replace(BLOCK, block);
  if (!html.includes(SCRIPT)) throw new Error('web/controller.html has lost its controller script tag');
  return html.replace(SCRIPT, SCRIPT + block);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const html = fs.readFileSync(page, 'utf8'), next = withPreloads(html);
  if (process.argv.includes('--check')) {
    if (next !== html) { console.error('web/controller.html preloads are out of date: run node scripts/build-preloads.mjs'); process.exit(1); }
  } else if (next !== html) {
    fs.writeFileSync(page, next);
    console.log(`web/controller.html: ${moduleGraph().length - 1} modules preloaded`);
  } else console.log('web/controller.html is up to date');
}
