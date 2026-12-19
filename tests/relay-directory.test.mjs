// Relays from an API call: the list every client trusts (contract rule 2) and how hosts pick the
// nearest relay (rule 3). The list's address is fixed, so these tests answer for it with a stub.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  BUILT_IN_RELAY, RELAY_DIRECTORY_URL, MAX_RELAYS, RelayDirectory, RelayChooser, memoryRelayStorage,
  parseRelayDirectory, relayOrigin, relaySocketURL, timeRelayHealth, measureRelays, pickRelay,
} from "../src/relays.mjs";

const relay = (id, origin, extra = {}) => ({ id, region: "eu", name: id.toUpperCase(), origin, ...extra });
const EU = relay("eu-fsn", "https://controller.plus"), NA = relay("na-bhs", "https://na1.controller.plus"), AS = relay("ap-sg", "https://sg1.controller.plus");
const listing = (relays = [EU, NA], extra = {}) => ({ v: 1, relays, default: "eu-fsn", maxAgeSeconds: 21600, ...extra });

/** A fetch that answers only the list's address; every request is recorded. */
function directoryFetch(answer) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const value = typeof answer === "function" ? await answer(calls.length, init) : answer;
    if (value instanceof Error) throw value;
    if (value instanceof Response) return value;
    return new Response(JSON.stringify(value), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  return { fetchImpl, calls };
}

test("validation: only https origins with nothing after the host", () => {
  assert.equal(relayOrigin("https://controller.plus"), "https://controller.plus");
  assert.equal(relayOrigin("https://controller.plus/"), "https://controller.plus");
  assert.equal(relayOrigin("https://Controller.Plus"), "https://controller.plus");
  assert.equal(relayOrigin("https://na1.controller.plus:8443"), "https://na1.controller.plus:8443");
  for (const bad of ["http://controller.plus", "wss://controller.plus", "https://controller.plus/relay", "https://controller.plus/?x=1",
    "https://controller.plus?", "https://controller.plus#top", "https://user:pw@controller.plus", "https://controller.plus:443",
    "controller.plus", "", null, 7, {}, "https://" + "a".repeat(200) + ".example"])
    assert.equal(relayOrigin(bad), null, String(bad));
  assert.equal(relaySocketURL("https://sg1.controller.plus"), "wss://sg1.controller.plus/relay/ws");
  assert.throws(() => relaySocketURL("http://sg1.controller.plus"));
});

test("validation: bad entries are left out, repeats dropped, at most 64 kept, unknown v ignored", () => {
  const parsed = parseRelayDirectory(listing([
    EU,
    relay("plain", "http://plain.example"),
    relay("path", "https://x.example/relay"),
    relay("query", "https://x.example/?q=1"),
    relay("Bad Id", "https://y.example"),
    relay("toolong" + "x".repeat(30), "https://z.example"),
    { ...relay("region", "https://r.example"), region: "EU1" },
    { ...relay("control", "https://c.example"), name: "Bad\u0007name" },
    { ...relay("longname", "https://l.example"), name: "x".repeat(41) },
    relay("eu-fsn", "https://other.example"), // repeated id
    relay("dup-origin", "https://controller.plus/"), // repeated origin
    { ...relay("noname", "https://n.example"), name: undefined },
    { id: "nameless", region: "na", origin: "https://m.example", extra: "kept out of the copy" },
    null, "x", [],
  ]));
  assert.deepEqual(parsed.relays.map(r => r.id), ["eu-fsn", "noname", "nameless"]);
  assert.equal(parsed.relays[2].extra, undefined, "unknown fields are ignored");
  assert.equal(parsed.default, "eu-fsn");
  const many = Array.from({ length: 70 }, (_, i) => relay("r" + i, `https://r${i}.example`));
  assert.equal(parseRelayDirectory(listing(many)).relays.length, MAX_RELAYS);
  for (const v of [2, "1", 0, undefined]) assert.equal(parseRelayDirectory({ ...listing(), v }), null, "v " + v);
  assert.equal(parseRelayDirectory({ v: 1 }), null, "no relay list");
  assert.equal(parseRelayDirectory([listing()]), null);
  assert.equal(parseRelayDirectory(listing([EU], { default: "missing" })).default, null);
  assert.equal(parseRelayDirectory(listing([EU], { maxAgeSeconds: "soon" })).maxAgeSeconds, 21600);
  assert.equal(parseRelayDirectory(listing([EU], { maxAgeSeconds: 1 })).maxAgeSeconds, 60);
  assert.deepEqual(parseRelayDirectory(listing([])).relays, []);
});

test("trust: controller.plus before any fetch; a listed relay once the list is fetched", async () => {
  const { fetchImpl, calls } = directoryFetch(listing());
  const directory = new RelayDirectory({ fetchImpl, storage: memoryRelayStorage() });
  await directory.load();
  assert.equal(directory.isTrusted(BUILT_IN_RELAY), true);
  assert.equal(directory.isTrusted(NA.origin), false);
  assert.equal(await directory.trust(BUILT_IN_RELAY), true);
  assert.equal(calls.length, 0, "controller.plus needs no list");
  assert.equal(await directory.trust(NA.origin), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, RELAY_DIRECTORY_URL, "only the list's own address");
  assert.equal(calls[0].init.redirect, "error");
  assert.equal(await directory.trust("https://evil.example"), false);
  assert.equal(await directory.trust("http://na1.controller.plus"), false, "never http");
  assert.equal(await directory.trust("https://na1.controller.plus/relay"), false, "never a path");
});

test("an unknown relay fetches the list at once, at most once a minute", async () => {
  let now = 1_000_000;
  const { fetchImpl, calls } = directoryFetch(n => n === 1 ? listing([EU]) : listing([EU, NA, AS]));
  const directory = new RelayDirectory({ fetchImpl, storage: memoryRelayStorage(), now: () => now });
  assert.equal(await directory.trust(NA.origin), false);
  assert.equal(calls.length, 1);
  now += 59_000;
  assert.equal(await directory.trust(AS.origin), false, "no second fetch within the minute");
  assert.equal(calls.length, 1);
  now += 1_000;
  assert.equal(await directory.trust(AS.origin), true);
  assert.equal(calls.length, 2);
  // Several links at once share one fetch.
  const shared = directoryFetch(async () => { await new Promise(r => setTimeout(r, 20)); return listing([EU, NA]); });
  const busy = new RelayDirectory({ fetchImpl: shared.fetchImpl });
  assert.deepEqual(await Promise.all([busy.trust(NA.origin), busy.trust(NA.origin), busy.trust(AS.origin)]), [true, true, false]);
  assert.equal(shared.calls.length, 1);
});

test("the saved list survives a restart and is fetched again only when it is old", async () => {
  let now = 5_000_000;
  const storage = memoryRelayStorage();
  const first = directoryFetch(listing([EU, NA], { maxAgeSeconds: 3600 }));
  const before = new RelayDirectory({ fetchImpl: first.fetchImpl, storage, now: () => now });
  assert.equal(await before.refresh(), true);
  assert.equal(first.calls.length, 1);
  const saved = JSON.parse(storage.read());
  assert.equal(saved.fetchedAt, now);
  assert.deepEqual(saved.directory.relays.map(r => r.id), ["eu-fsn", "na-bhs"]);
  // A restart: a new directory on the same storage trusts the list without fetching.
  const second = directoryFetch(listing([EU, NA, AS]));
  const after = new RelayDirectory({ fetchImpl: second.fetchImpl, storage, now: () => now });
  now += 3_599_000;
  assert.equal(await after.refresh(), false, "younger than maxAgeSeconds");
  assert.equal(after.isTrusted(NA.origin), true);
  assert.equal(second.calls.length, 0);
  now += 1_000;
  assert.equal(await after.refresh(), true, "old enough: fetched at launch");
  assert.equal(after.isTrusted(AS.origin), true);
  // An old list that cannot be fetched (offline) is tried at most once a minute.
  const offline = directoryFetch(new Error("offline"));
  const stale = new RelayDirectory({ fetchImpl: offline.fetchImpl, storage, now: () => now });
  now += 21_600_000;
  assert.equal(await stale.refresh(), false);
  assert.equal(await stale.refresh(), false);
  assert.equal(offline.calls.length, 1);
  assert.equal(stale.isTrusted(AS.origin), true, "the old copy is still used");
  now += 60_000;
  await stale.refresh();
  assert.equal(offline.calls.length, 2);
  // A corrupt saved copy is ignored, never trusted.
  const corrupt = new RelayDirectory({ fetchImpl: directoryFetch(new Error("offline")).fetchImpl, storage: memoryRelayStorage('{"fetchedAt":1,"directory":{"v":2,"relays":[]}}') });
  await corrupt.load();
  assert.equal(corrupt.directory, null);
});

test("a failed fetch keeps the saved list", async () => {
  let now = 9_000_000;
  const storage = memoryRelayStorage();
  const failures = [
    new Error("offline"),
    new Response("{}", { status: 500 }),
    new Response("not json", { status: 200 }),
    new Response(JSON.stringify({ ...listing([AS]), v: 2 }), { status: 200 }),
    new Response(JSON.stringify({ v: 1 }), { status: 200 }),
    new Response("x".repeat(70000), { status: 200 }),
  ];
  const { fetchImpl, calls } = directoryFetch(n => n === 1 ? listing([EU, NA]) : failures[n - 2]);
  const directory = new RelayDirectory({ fetchImpl, storage, now: () => now });
  assert.equal(await directory.update(), true);
  const copy = storage.read();
  for (let i = 0; i < failures.length; i++) {
    now += 61_000;
    assert.equal(await directory.trust(AS.origin), false, "failure " + i);
    assert.equal(directory.isTrusted(NA.origin), true, "failure " + i + " keeps the list");
  }
  assert.equal(calls.length, 1 + failures.length);
  assert.equal(storage.read(), copy, "the saved copy is unchanged");
  // A redirect elsewhere is not the list.
  const moved = new Response(JSON.stringify(listing([AS])), { status: 200 });
  Object.defineProperty(moved, "url", { value: "https://evil.example/api/relays" });
  const redirected = new RelayDirectory({ fetchImpl: async () => moved });
  assert.equal(await redirected.trust(AS.origin), false);
});

test("the list fetch gives up after its timeout", async () => {
  const fetchImpl = (url, init) => new Promise((_, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const directory = new RelayDirectory({ fetchImpl, timeoutMs: 50 });
  const started = Date.now();
  assert.equal(await directory.trust(NA.origin), false);
  assert.ok(Date.now() - started < 1000);
});

// Stub relays with set health-check delays, reached through a fetch that maps each relay's https
// origin to its local server.
async function stubRelays(t, delays) {
  const servers = new Map(), hits = new Map();
  let port = 49560;
  for (const [origin, delay] of Object.entries(delays)) {
    const stub = { delay, status: 200 };
    const server = http.createServer((req, res) => {
      hits.set(origin, (hits.get(origin) || 0) + 1);
      if (req.url !== "/relay/health") return res.writeHead(404).end();
      const d = typeof stub.delay === "function" ? stub.delay(hits.get(origin)) : stub.delay;
      setTimeout(() => res.writeHead(stub.status, { "Content-Type": "application/json" }).end('{"ok":true}'), d);
    });
    for (;; port++) {
      if (port > 49599) throw new Error("No free test port");
      try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }); break; }
      catch (error) { if (error.code !== "EADDRINUSE") throw error; }
    }
    stub.port = port++;
    servers.set(origin, { server, stub });
    t.after(() => { server.closeAllConnections(); server.close(); });
  }
  const fetchImpl = (url, init) => {
    const u = new URL(url), entry = servers.get(u.origin);
    if (!entry) return Promise.reject(new TypeError("fetch failed"));
    return fetch(`http://127.0.0.1:${entry.stub.port}${u.pathname}`, init);
  };
  return { fetchImpl, hits, stub: origin => servers.get(origin).stub };
}

test("a host times every relay three times and picks the fastest that answers", async t => {
  const relays = await stubRelays(t, { [EU.origin]: 150, [NA.origin]: 15, [AS.origin]: 80 });
  const times = await measureRelays([EU, NA, AS], { fetchImpl: relays.fetchImpl });
  for (const r of [EU, NA, AS]) assert.equal(relays.hits.get(r.origin), 3, "three tries for " + r.id);
  assert.ok(times.get(NA.origin) < times.get(AS.origin) && times.get(AS.origin) < times.get(EU.origin), JSON.stringify([...times]));
  assert.equal(pickRelay([EU, NA, AS], times, EU.origin), NA.origin);
  // The best of three counts: a slow first answer does not hide a fast relay.
  relays.stub(AS.origin).delay = n => n <= 4 ? 400 : 5;
  const second = await measureRelays([EU, AS], { fetchImpl: relays.fetchImpl });
  assert.ok(second.get(AS.origin) < 100, "best of three: " + second.get(AS.origin));
});

test("ties and failures go to the default relay; a relay that is not healthy is skipped", async t => {
  const relays = await stubRelays(t, { [EU.origin]: 40, [NA.origin]: 40, [AS.origin]: 1 });
  relays.stub(AS.origin).status = 503;
  const times = await measureRelays([EU, NA, AS], { fetchImpl: relays.fetchImpl });
  assert.equal(times.get(AS.origin), null, "503 is not healthy, however fast");
  assert.equal(pickRelay([NA, EU, AS], new Map([[NA.origin, 40.1], [EU.origin, 43], [AS.origin, null]]), EU.origin), EU.origin, "a tie goes to the default");
  assert.equal(pickRelay([NA, EU], new Map([[NA.origin, 20], [EU.origin, 43]]), EU.origin), NA.origin);
  assert.equal(pickRelay([NA, EU], new Map([[NA.origin, null], [EU.origin, null]]), EU.origin), EU.origin, "all failed: the default");
  // A relay slower than the timeout fails; one that is not running fails.
  relays.stub(NA.origin).delay = 600;
  const slow = await timeRelayHealth(NA.origin, { fetchImpl: relays.fetchImpl, timeoutMs: 150 });
  assert.equal(slow, null);
  assert.equal(await timeRelayHealth("https://down.example", { fetchImpl: relays.fetchImpl }), null);
});

function chooserFor(fetchHealth, { relays = [EU, NA, AS], now, storage = memoryRelayStorage(), choiceStorage = memoryRelayStorage(), defaultId = "eu-fsn" } = {}) {
  const list = directoryFetch(listing(relays, { default: defaultId }));
  const directory = new RelayDirectory({ fetchImpl: list.fetchImpl, storage, now });
  const measured = [];
  const chooser = new RelayChooser({ directory, storage: choiceStorage, now, measure: async candidates => {
    measured.push(candidates.map(r => r.id));
    return measureRelays(candidates, { fetchImpl: fetchHealth });
  } });
  return { chooser, directory, measured, list };
}

test("the choice is sticky: kept while it answers, measured again after a failure", async t => {
  const relays = await stubRelays(t, { [EU.origin]: 120, [NA.origin]: 10, [AS.origin]: 70 });
  let now = 50_000_000;
  const choiceStorage = memoryRelayStorage();
  const { chooser, measured } = chooserFor(relays.fetchImpl, { now: () => now, choiceStorage });
  assert.equal(await chooser.choose(), NA.origin);
  assert.equal(measured.length, 1);
  // Asia becomes much faster: the relay in use still answers, so nothing is measured.
  relays.stub(NA.origin).delay = 90; relays.stub(AS.origin).delay = 5;
  const hits = relays.hits.get(AS.origin);
  assert.equal(await chooser.choose(), NA.origin);
  assert.equal(measured.length, 1);
  assert.equal(relays.hits.get(AS.origin), hits, "no health checks for a sticky choice");
  // The choice survives a restart.
  const restarted = chooserFor(relays.fetchImpl, { now: () => now, choiceStorage });
  assert.equal(await restarted.chooser.choose(), NA.origin);
  assert.equal(restarted.measured.length, 0);
  // A failure: the next room is measured again.
  restarted.chooser.failed(NA.origin);
  assert.equal(await restarted.chooser.choose(), AS.origin);
  assert.equal(restarted.measured.length, 1);
  // A relay that answers again after a failure stays.
  restarted.chooser.failed(AS.origin);
  restarted.chooser.answered(AS.origin);
  assert.equal(await restarted.chooser.choose(), AS.origin);
  assert.equal(restarted.measured.length, 1);
});

test("a host moves only after three checks, at most ten minutes apart, find it 60 ms slower", async t => {
  const relays = await stubRelays(t, { [EU.origin]: 5, [NA.origin]: 100 });
  let now = 70_000_000;
  const { chooser, measured } = chooserFor(relays.fetchImpl, { relays: [EU, NA], now: () => now });
  assert.equal(await chooser.choose(), EU.origin);
  relays.stub(EU.origin).delay = 120; relays.stub(NA.origin).delay = 5;
  assert.equal(await chooser.check(), null, "checked again at most every ten minutes");
  assert.equal(measured.length, 1);
  now += 600_000;
  assert.equal(await chooser.check(), null, "first slower check");
  now += 600_000;
  assert.equal(await chooser.check(), null, "second slower check");
  assert.equal(measured.length, 3);
  // One check that finds it close enough starts the count again.
  relays.stub(EU.origin).delay = 30;
  now += 600_000;
  assert.equal(await chooser.check(), null);
  relays.stub(EU.origin).delay = 120;
  for (let i = 0; i < 2; i++) { now += 600_000; assert.equal(await chooser.check(), null); }
  now += 600_000;
  assert.equal(await chooser.check(), NA.origin, "third slower check in a row");
  assert.equal(chooser.due, NA.origin);
  assert.equal(chooser.current, EU.origin, "nothing moves until the host opens its next room");
  assert.equal(await chooser.choose(), NA.origin, "the next room goes to the due relay");
  assert.equal(chooser.due, null);
});

test("a relay the list drops is due at once; one relay is never timed", async t => {
  const relays = await stubRelays(t, { [EU.origin]: 5, [NA.origin]: 60 });
  let now = 90_000_000;
  const stored = () => memoryRelayStorage(JSON.stringify({ v: 1, origin: AS.origin, failed: false, measuredAt: now, strikes: 0, due: null }));
  const dropped = chooserFor(relays.fetchImpl, { relays: [EU, NA], now: () => now, choiceStorage: stored() });
  now += 600_000;
  assert.equal(await dropped.chooser.check(), EU.origin, "phones would refuse it, so it is due at the first check");
  const replaced = chooserFor(relays.fetchImpl, { relays: [EU, NA], now: () => now, choiceStorage: stored() });
  assert.equal(await replaced.chooser.choose(), EU.origin, "a new room never opens on a relay the list dropped");
  now += 600_000;
  const single = chooserFor(relays.fetchImpl, { relays: [EU], now: () => now });
  assert.equal(await single.chooser.choose(), EU.origin);
  now += 600_000;
  assert.equal(await single.chooser.check(), null);
  assert.equal(single.measured.length, 0);
  // No list at all (offline at first launch): controller.plus.
  const offline = new RelayChooser({ directory: new RelayDirectory({ fetchImpl: async () => { throw new Error("offline"); } }), measure: async () => assert.fail("nothing to time") });
  assert.equal(await offline.choose(), BUILT_IN_RELAY);
});
