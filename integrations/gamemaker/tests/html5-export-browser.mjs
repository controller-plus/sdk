// Real-browser check of an actual GameMaker HTML5 export. Not part of `node --test` (needs an export and Chrome).
//
//   GM_HTML5=/absolute/path/to/export/folder [GM_REVIEW_DIR=/absolute/dir for screenshots] \
//     node integrations/gamemaker/tests/html5-export-browser.mjs
//
// Starts tools/launch.mjs --html5, opens /play in a new, empty Chrome profile (deleted afterwards),
// joins two SDK Session phones through the printed player link, presses South on one phone at a time
// and checks who got the cue and the rumble. Also checks the fragment is gone, the QR decodes to the
// player link, and that no credential reached the console, network log, history or launcher output.
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdtemp, mkdir, rm, writeFile, access } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { WebSocket } from 'ws';
import { Session } from '../../../src/client.mjs';
import { NEUTRAL } from '../../../src/controls.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const launcher = path.join(here, '..', 'tools', 'launch.mjs');
const exportDir = process.env.GM_HTML5;
if (!exportDir) throw new Error('Set GM_HTML5 to the exported HTML5 folder.');
await access(path.join(exportDir, 'index.html'));
const review = process.env.GM_REVIEW_DIR || null;
const chromePath = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.PORT || 49081), OTHER = PORT + 1;
const local = `http://127.0.0.1:${PORT}`;
const profile = await mkdtemp(path.join(tmpdir(), 'gm-html5-qa-'));
const secrets = new Set();
const seen = [];                        // everything the browser or launcher showed, scanned at the end
const note = (where, text) => seen.push([where, String(text)]);
let chrome, cdpSocket, child, other;
const phones = [];
let crossOutcome, fragmentRequests = 0, redirects = 0;

async function until(fn, label, limit = 20000) {
  const end = Date.now() + limit;
  let value;
  while (!(value = await fn()) && Date.now() < end) await delay(40);
  assert.ok(value, label);
  return value;
}

try {
  if (review) await mkdir(review, { recursive: true });
  // 1. launcher
  child = spawn(process.execPath, [launcher, '--html5', exportDir], { env: { PATH: process.env.PATH, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'pipe'] });
  let launcherOut = '';
  child.stdout.on('data', d => { launcherOut += d; });
  child.stderr.on('data', d => { launcherOut += d; });
  await until(() => /Open http/.test(launcherOut), 'launcher did not start');
  const joinURL = launcherOut.match(/Players join with: (\S+)/)[1];
  const joined = new URL(joinURL);
  for (const v of [...joined.searchParams.values(), ...new URLSearchParams(joined.hash.slice(1)).values()]) if (v.length >= 12 && !/^https?:|^wss?:/.test(v)) secrets.add(v);
  assert.ok(secrets.size > 0, 'the player link carries a join credential to scan for');

  // 2. clean Chrome profile, driven over CDP
  chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
    '--disable-background-networking', '--disable-component-update', '--use-mock-keychain', '--password-store=basic', '--window-size=1440,900', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let out = ''; const t = setTimeout(() => reject(new Error('Chrome did not expose CDP')), 15000);
    chrome.once('error', reject);
    chrome.stderr.on('data', d => { out += d; const m = out.match(/DevTools listening on (ws:\/\/\S+)/); if (m) { clearTimeout(t); resolve(m[1]); } });
  });
  cdpSocket = new WebSocket(endpoint); await once(cdpSocket, 'open');
  let serial = 0; const pending = new Map(); const events = [];
  cdpSocket.on('message', raw => {
    const m = JSON.parse(raw);
    if (m.id) { const p = pending.get(m.id); pending.delete(m.id); if (m.error) p.reject(new Error(JSON.stringify(m.error))); else p.resolve(m.result); } else events.push(m);
  });
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => { const id = ++serial; pending.set(id, { resolve, reject }); cdpSocket.send(JSON.stringify({ id, method, params, sessionId })); });
  async function openPage() {
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    for (const d of ['Page', 'Runtime', 'Network', 'Log']) await cdp(d + '.enable', {}, sessionId);
    return sessionId;
  }
  const page = await openPage();
  const evaluate = async (expression, sessionId = page) => (await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId)).result.value;

  // The host credential exists only in the one-use page. Read it once here, with a separate code, only to scan for it; never print it.
  const probe = await fetch(local + '/play', { redirect: 'manual' });
  assert.equal(probe.status, 302);
  const probePage = await (await fetch(probe.headers.get('location'))).text();
  const hostToken = JSON.parse(probePage.match(/window\.cpgm_launch=(\{.*?\});<\/script>/)[1]).token;
  assert.ok(hostToken && hostToken.length >= 16, 'the served page carries a host token');
  secrets.add(hostToken);

  // 3. open /play in the browser
  await cdp('Page.navigate', { url: local + '/play' }, page);
  await until(async () => /\/game\/[A-Za-z0-9_-]{22}\/index\.html$/.test(await evaluate('location.href')), 'the browser did not reach the game');
  await until(async () => (await evaluate('document.querySelector("canvas") ? "yes" : ""')), 'the GameMaker canvas never appeared');
  const finalURL = await evaluate('location.href');
  assert.equal(await evaluate('location.hash'), '', 'no fragment, ever');
  // The canvas can appear a moment before the game's first call reads the credentials; allow that, but fail if they are never removed.
  await until(async () => (await evaluate('typeof window.cpgm_launch')) === 'undefined', 'the extension removed the credentials from the page', 15000);
  assert.equal(await evaluate('typeof window.cpgm_launch'), 'undefined', 'the extension removed the credentials from the page');
  assert.equal(await evaluate('fetch(location.href).then(r => r.status)'), 404, 'the one-use page code is spent');
  const history = (await cdp('Page.getNavigationHistory', {}, page)).entries.map(e => e.url);
  for (const u of history) assert.ok(!u.includes('#') && !u.includes('token'), 'no fragment or token in history');
  assert.ok(history.every(u => u.startsWith(local) || u === 'about:blank'));
  console.log('PASS navigation: /play redirected to a one-use game page address with no fragment; history entries', history.length, 'carry no fragment or token.');

  // 4. the game connects as host, and the QR on its canvas decodes to the public player link
  let qr = null;
  await until(async () => {
    const { data } = await cdp('Page.captureScreenshot', { format: 'png' }, page);
    const png = PNG.sync.read(Buffer.from(data, 'base64'));
    qr = jsQR(new Uint8ClampedArray(png.data), png.width, png.height, { inversionAttempts: 'attemptBoth' });
    if (review) await writeFile(path.join(review, 'html5-browser-lobby.png'), Buffer.from(data, 'base64'));
    return qr;
  }, 'the game did not draw a decodable QR', 30000);
  assert.equal(qr.data, joinURL, 'QR on the game canvas equals the printed player link');
  console.log('PASS QR: the code drawn by the game decodes to the launcher\'s player link.');
  const png = await fetch(local + '/qr.png'); assert.equal(png.headers.get('content-type'), 'image/png');

  // 5. two phones through the public player link
  for (const name of ['Ada', 'Bo']) {
    const phone = Session.fromQR(joinURL, { name, reconnect: false, peer: false, WebSocketImpl: WebSocket });
    phone.frames = [];
    phone.on('feedback', f => { phone.frames.push(f); if (f.id) phone.event('feedback-result', { id: f.id, status: 'played' }); });
    phones.push(phone); await phone.connect();
  }
  assert.notEqual(phones[0].playerId, phones[1].playerId, 'separate seats');
  await delay(500);
  if (review) await writeFile(path.join(review, 'html5-browser-two-phones.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));

  // 6. South, one phone at a time
  const report = [];
  for (let i = 0; i < 2; i++) {
    const mine = phones[i], theirs = phones[1 - i];
    const before = mine.frames.length, otherBefore = theirs.frames.length;
    const held = NEUTRAL(); held.buttons[0] = 1;
    mine.input(held, true); await delay(120); mine.input(NEUTRAL(), true);
    await until(() => mine.frames.slice(before).some(f => f.mode === 'rumble') && mine.frames.slice(before).some(f => f.mode === 'cue'), `phone ${i} got no cue and rumble`);
    await delay(500);
    const got = mine.frames.slice(before);
    assert.equal(got.filter(f => f.mode === 'cue').length, 1, 'exactly one cue');
    assert.equal(got.filter(f => f.mode === 'rumble').length, 1, 'exactly one rumble');
    assert.equal(got.length, 2, 'nothing else delivered');
    assert.equal(theirs.frames.length, otherBefore, 'the other phone got nothing');
    report.push({ phone: i, cue: got.find(f => f.mode === 'cue').cue ?? got.find(f => f.mode === 'cue').name, rumbleKeys: Object.keys(got.find(f => f.mode === 'rumble')).filter(k => k !== 'id') });
  }
  console.log('PASS South: each press gave exactly one cue and one rumble to its own phone only.', JSON.stringify(report));
  if (review) await writeFile(path.join(review, 'html5-browser-after-press.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' }, page)).data, 'base64'));

  // 7. /play refusals in the real browser: wrong host name, and a cross-site page
  const refused = await openPage();
  await cdp('Page.navigate', { url: `http://localhost:${PORT}/play` }, refused);
  await until(async () => (await evaluate('document.body ? document.body.innerText : ""', refused)).includes('Open this address'), 'localhost host should be refused');
  assert.ok(!(await evaluate('location.href', refused)).includes('/game/'));
  other = http.createServer((req, res) => { res.writeHead(200, { 'Content-Type': 'text/html' }); res.end(`<script>fetch('${local}/play',{redirect:'manual',mode:'no-cors'}).then(r=>{document.title='sent:'+r.type},e=>{document.title='fail:'+e.message});</script>`); });
  await new Promise(r => other.listen(OTHER, "127.0.0.1", r));
  const cross = await openPage();
  const mark = events.length;
  await cdp('Page.navigate', { url: `http://localhost:${OTHER}/` }, cross);
  await until(async () => (await evaluate('document.title', cross)).length > 0, 'the cross-site page did not settle');
  const title = await evaluate('document.title', cross);
  const verdict = events.slice(mark).find(e => e.sessionId === cross && e.method === 'Network.responseReceived' && e.params.response.url === local + '/play');
  // Current Chrome may stop a cross-site loopback fetch before it is sent; if it is sent, it must be refused.
  if (verdict) { assert.equal(verdict.params.response.status, 403, 'cross-site /play is refused'); assert.ok(!(verdict.params.response.headers.location || verdict.params.response.headers.Location)); }
  else assert.ok(title.startsWith('fail:'), 'cross-site /play was neither blocked by the browser nor refused by the launcher');
  crossOutcome = verdict ? 'refused by the launcher with 403' : 'blocked by Chrome before it reached the launcher';
  console.log('PASS refusals: localhost host name got the refusal page with no redirect; cross-site fetch: ' + crossOutcome + '.');

  // 8. collect what the browser logged
  for (const e of events) {
    if (e.method === 'Runtime.consoleAPICalled') note('console', e.params.args.map(a => a.value ?? a.description ?? '').join(' '));
    else if (e.method === 'Runtime.exceptionThrown') note('exception', JSON.stringify(e.params.exceptionDetails));
    else if (e.method === 'Log.entryAdded') note('log', e.params.entry.text + ' ' + (e.params.entry.url || ''));
    else if (e.method === 'Network.requestWillBeSent') {
      // What goes over the wire: the request line and headers. The fragment is shown by CDP only, and the one
      // legitimate carrier is the /play redirect's own Location header, which goes to the browser, not a server.
      note('network request url (as sent, no fragment)', e.params.request.url.split('#')[0]);
      note('network request headers', JSON.stringify(e.params.request.headers));
      if (e.params.request.urlFragment && !e.params.request.url.endsWith('/game/index.html')) note('network fragment elsewhere', e.params.request.urlFragment);
      if (e.params.request.urlFragment) fragmentRequests++;
      const r = e.params.redirectResponse; if (r) { redirects++; if (!r.url.endsWith('/play')) note('network redirect from', r.url); }
    }
  }
  note('launcher', launcherOut.replace(joinURL, '<player link>'));
  note('history', history.join(' '));
  const leaks = [];
  for (const [where, text] of seen) if ([...secrets].some(x => text.includes(x))) leaks.push(`${where}: ${[...secrets].reduce((t, x) => t.split(x).join('<redacted>'), text).slice(0, 260)}`);
  console.log(`INFO redirects seen: ${redirects}; requests whose address carried a fragment (the browser's own page load, never sent to the server): ${fragmentRequests}.`);
  const errors = seen.filter(([w]) => w === 'exception');
  console.log(`PASS no credentials: ${seen.length} console, log, network, history and launcher records scanned; ${errors.length} page exceptions.`);
  console.log('Console lines:', seen.filter(([w]) => w === 'console' || w === 'log').map(([, t]) => t.slice(0, 120)).slice(0, 12));
  assert.equal(errors.length, 0, 'page exceptions: ' + JSON.stringify(errors));
  assert.deepEqual(leaks, [], 'credentials reached the browser console or logs');
} finally {
  for (const p of phones) p.close();
  try { cdpSocket?.close(); } catch {}
  if (chrome && chrome.exitCode === null) { chrome.kill('SIGTERM'); await Promise.race([once(chrome, 'exit'), delay(4000)]); if (chrome.exitCode === null) chrome.kill('SIGKILL'); }
  if (other) { other.closeAllConnections(); await new Promise(r => other.close(r)); }
  if (child && child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([once(child, 'exit'), delay(4000)]); }
  await rm(profile, { recursive: true, force: true });
}
