import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { moduleGraph, withPreloads } from '../scripts/build-preloads.mjs';

const root = new URL('../', import.meta.url);
const html = fs.readFileSync(new URL('web/controller.html', root), 'utf8');

test('the browser controller preloads exactly the modules it imports', () => {
  assert.equal(withPreloads(html), html, 'run: node scripts/build-preloads.mjs');
  const listed = [...html.matchAll(/<link rel="modulepreload" href="\/sdk\/([^"]+)">/g)].map(m => m[1]);
  const graph = moduleGraph();
  assert.deepEqual(listed, graph.slice(1), 'every imported module is listed once, in import order');
  assert.equal(new Set(listed).size, listed.length);
  assert.ok(listed.length >= 30, 'the walk found the real graph, not just the entry');
  for (const rel of listed) assert.ok(fs.existsSync(new URL(rel, root)), rel + ' exists');
  // The block sits right after the controller's own script tag, in <head>.
  assert.ok(html.indexOf('<!-- preload:start -->') < html.indexOf('</head>'));
});

test('lazy imports and other pages stay out of the preload list', () => {
  const graph = moduleGraph();
  assert.equal(graph[0], 'web/controller.mjs');
  assert.ok(graph.every(rel => /^(web|src|vendor)\//.test(rel)), 'only controller code: ' + graph.filter(rel => !/^(web|src|vendor)\//.test(rel)));
});
