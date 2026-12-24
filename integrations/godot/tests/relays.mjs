// open_relay_room without a relay address: local HTTP servers of different speed stand in for Controller+'s relays.
import assert from "node:assert/strict";
import http from "node:http";

const HEALTH = "/relay/health", ROOMS = "/relay/api/rooms", LIST = "/api/relays";
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function checkNearestRelay(open) {
  const servers = [];
  // down: how many rooms it answers with 503 before it opens one
  async function relay({ delay = 0, health = 200, rooms = 201, down = 0 } = {}) {
    const made = { list: null, seen: [], count: url => made.seen.filter(u => u === url).length };
    const server = http.createServer(async (req, res) => {
      made.seen.push(req.url);
      const answer = (status, value) => res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value));
      if (req.url === LIST) return answer(made.list ? 200 : 404, made.list ?? {});
      if (req.url === HEALTH) { await sleep(delay); return answer(health, { ok: true }); }
      if (made.count(ROOMS) <= down) return answer(503, { error: "down" });
      if (rooms !== 201) return answer(rooms, { error: "room_limit", message: "Too many open rooms." });
      answer(201, { endpoint: "ws://127.0.0.1:1/relay/ws", room: "ROOM", hostToken: "test-token", joinURL: made.origin });
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    made.origin = "http://127.0.0.1:" + server.address().port;
    made.close = () => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); });
    servers.push(server);
    return made;
  }
  const listOf = (relays, standard = 0) => ({ v: 1, default: "r" + standard, relays: relays.map((r, i) => ({ id: "r" + i, region: "eu", origin: r.origin })) });
  const cases = [];
  const rooms = (name, home, expected) => cases.push({ name, home: home.origin, rooms: expected.length, expected: expected.map(x => x.origin ?? x) });
  try {
    const far = await relay({ delay: 200 }), near = await relay({ delay: 5 }), middle = await relay({ delay: 100 });
    far.list = listOf([far, near, middle]);
    rooms("the fastest relay gets the room, and later rooms go there at once", far, [near, near]);
    for (const standard of [0, 1]) {
      const pair = [await relay(), await relay()];
      pair[0].list = listOf(pair, standard);
      rooms("a near tie goes to the default relay", pair[0], [pair[standard]]);
    }
    const slow = await relay({ delay: 100 }), sick = await relay({ health: 503 }), gone = await relay();
    slow.list = listOf([slow, sick, gone]);
    await gone.close();
    rooms("a relay that is gone or refuses health checks is left out", slow, [slow]);
    const others = [];
    for (const delay of [100, 500]) { // the other one answered too, or had not answered yet
      const other = await relay({ delay }), down = await relay({ rooms: 503 });
      other.list = listOf([other, down]);
      others.push([other, down]);
      rooms("the next relay takes the room when the nearest is down", other, [other, other]);
    }
    const last = await relay({ delay: 100 }), full = await relay({ rooms: 429 });
    last.list = listOf([last, full]);
    rooms("a refusal is final", last, ["room_limit"]);
    const first = await relay({ delay: 100, down: 1 }), second = await relay({ down: 1 }), third = await relay({ delay: 200 });
    first.list = listOf([first, second, third]);
    rooms("two relays in a row that are down are measured again for the next room", first, ["down", second]);
    const lonely = [];
    for (const list of [null, [], { v: 2, relays: [] }, { v: 1 }, { v: 1, relays: [{ id: "x", origin: "ftp://127.0.0.1" }, { id: "y", origin: "https://127.0.0.1" }, { id: "Z!", origin: "http://127.0.0.1:1" }] }]) {
      const home = await relay();
      home.list = list;
      lonely.push(home);
      rooms("controller.plus takes the room when there is no list", home, [home]);
    }
    const output = await open(cases.map(({ home, rooms }) => ({ home, rooms })));
    const results = JSON.parse(output.match(/^RELAYS (.*)$/m)[1]);
    for (const { name, expected } of cases) assert.deepEqual(results.splice(0, expected.length).map(([at]) => at), expected, name);
    const [, took] = JSON.parse(output.match(/^RELAYS (.*)$/m)[1])[0];
    assert.ok(took < 2000, `the far relays are not waited for: ${took} ms`);
    assert.deepEqual([near.count(HEALTH), far.count(LIST)], [3, 1], "measured once per run of the game");
    for (const [, down] of others) assert.equal(down.count(ROOMS), 1, "a relay that is down is not asked again");
    assert.equal(last.count(ROOMS), 0, "a refusal is not passed on");
    assert.deepEqual([second.count(HEALTH), third.count(ROOMS)], [6, 0], "a lost connection does not end on a far relay");
    for (const home of lonely) assert.equal(home.count(HEALTH), 0);
    console.log(`Godot nearest relay passed: ${cases.length} cases`);
  } finally {
    await Promise.all(servers.filter(s => s.listening).map(s => new Promise(resolve => { s.closeAllConnections(); s.close(resolve); })));
  }
}
