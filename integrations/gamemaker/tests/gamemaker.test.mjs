import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startHost } from './harness.mjs';
import { nativeRoute, jsRoute } from './routes.mjs';
import { scenario, badToken } from './scenario.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const scratch = process.env.GAMEMAKER_TEST_TMP || path.join(process.env.TMPDIR || '/tmp', 'controller-plus-gamemaker');
mkdirSync(scratch, { recursive: true });
const library = existsSync(process.env.GAMEMAKER_LIBRARY || '') ? process.env.GAMEMAKER_LIBRARY
  : execFileSync(path.join(here, '../tools/build.sh'), [scratch], { encoding: 'utf8' }).trim();
// This lane's ports: 49080-49089.
const PORTS = { native: 49080, html5: 49082, bad: 49084 };

for (const kind of ['native', 'html5']) {
  test(`${kind}: two Session phones, input, feedback, leave, resume, host reconnect, removal, close`, { timeout: 60000 }, async () => {
    const app = await startHost(PORTS[kind]);
    const route = kind === 'native' ? await nativeRoute(library) : await jsRoute();
    try { await scenario(route, app, step => process.env.GM_VERBOSE && console.log(kind, step)); }
    finally { await route.stop(); await app.close(); }
    if (kind === 'html5') assert.equal(route.sockets.size, 0, 'every HTML5 socket is closed');
  });
  test(`${kind}: a wrong host token is a fatal error and is not retried`, { timeout: 30000 }, async () => {
    const app = await startHost(PORTS.bad);
    const route = kind === 'native' ? await nativeRoute(library) : await jsRoute();
    try { await badToken(route, app); } finally { await route.stop(); await app.close(); }
  });
}
