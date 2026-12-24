import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import {
  BUTTONS,
  NEUTRAL,
  CLASSIC_LABELS,
  fromGamepad,
} from "../src/controls.mjs";
import {
  parseFrame,
  applyInput,
  joinURL,
  parseJoinURL,
  ProtocolError,
  validateEvent,
  validateViewResult,
  playerName,
} from "../src/protocol.mjs";

test('controller-mode validates an optional Remote hand and keeps legacy mode-only payloads', () => {
  for(const payload of [{mode:'remote'},{mode:'remote',hand:'left'},{mode:'remote',hand:'right'},{mode:'gamepad'},{mode:'wheel'},{mode:'flight'}])
    assert.deepEqual(validateEvent({event:'controller-mode',payload}).payload,payload);
  for(const payload of [{},{mode:'other'},{mode:'remote',hand:'other'},{mode:'remote',hand:null},{mode:'gamepad',hand:'left'},{mode:'remote',extra:true}])
    assert.throws(()=>validateEvent({event:'controller-mode',payload}),ProtocolError);
});

// Hosts in C, C++, Lua, C# and GameMaker refuse a message with half an emoji or very deep nesting. One
// phone that sent it cost the game its connection to every phone, and a name came back with each try.
test('what a phone sends reaches a game in any language: no half emoji, no bottomless nesting', () => {
  assert.equal(playerName('A'.repeat(23) + '\u{1f600}'), 'A'.repeat(23));
  assert.equal(playerName('Ada \ud83d'), 'Ada '); assert.equal(playerName('\udc00'), 'Player'); assert.equal(playerName('Ada \u{1f600}'), 'Ada \u{1f600}');
  assert.equal(playerName('A\u0000d\u0085a\n'), 'Ada'); assert.equal(playerName(), 'Player');
  const sent = { text: 'hi \ud83d', list: ['\udc00', 'ok \u{1f600}', 5, null, true], 'k\ud800': { deep: '\ud83dx' } };
  assert.deepEqual(validateEvent({ event: 'guess', payload: sent }).payload,
    { text: 'hi \ufffd', list: ['\ufffd', 'ok \u{1f600}', 5, null, true], 'k\ufffd': { deep: '\ufffdx' } });
  const nested = (levels) => { let v = 1; for (let i = 0; i < levels; i++) v = i % 2 ? [v] : { v }; return { v }; };
  assert.doesNotThrow(() => validateEvent({ event: 'x', payload: nested(15) }));
  assert.throws(() => validateEvent({ event: 'x', payload: nested(16) }), ProtocolError);
  assert.throws(() => validateEvent({ event: 'x', payload: nested(5000) }), ProtocolError);
  for (const id of ['a\ud83d', 'a\u0000']) assert.throws(() => validateViewResult({ id, status: 'shown' }), ProtocolError);
  assert.equal(validateViewResult({ id: 'question 3 \u{1f600}', status: 'shown' }).id, 'question 3 \u{1f600}');
});

test('motion validation rejects every sparse orientation, gyro and accel index', () => {
  for(const [key,length] of [['orientation',4],['gyro',3],['accel',3]])for(let missing=-1;missing<length;missing++) {
    const values=missing<0?new Array(length):Array(length).fill(0);if(missing>=0)delete values[missing];
    assert.throws(()=>applyInput(NEUTRAL(),{seq:1,motion:{[key]:values}}),ProtocolError);
  }
});

test("join links keep credentials in the fragment and reject unsafe schemes", () => {
  const token = crypto.randomBytes(24).toString("base64url"),
    url = joinURL("http://192.168.1.50:4317", "ABC123", token);
  assert.equal(new URL(url).search, "");
  assert.equal(parseJoinURL(url).token, token);
  assert.equal(parseJoinURL(url).endpoint, "ws://192.168.1.50:4317/ws");
  assert.throws(() => parseJoinURL("javascript:alert(1)"), ProtocolError);
  assert.throws(
    () =>
      parseJoinURL(
        "https://user:pass@example.com/join#v=1&room=ABC123&token=" + token,
      ),
    ProtocolError,
  );
});
test("deltas preserve unchanged controls and reject non-finite/out-of-range input", () => {
  const first = applyInput(NEUTRAL(), { seq: 1, axes: [0.4, 0, 0, 0] });
  const next = applyInput(first, {
    seq: 2,
    buttons: Array.from({ length: 16 }, (_, i) => (i === 0 ? 1 : 0)),
  });
  assert.equal(next.axes[0], 0.4);
  assert.equal(next.buttons[0], 1);
  for (const bad of [[NaN, 0, 0, 0], [Infinity, 0, 0, 0], [2, 0, 0, 0], [0]])
    assert.throws(() => applyInput(next, { seq: 3, axes: bad }), ProtocolError);
  assert.throws(() => applyInput(next, { seq: -1 }), ProtocolError);
});
test("every skin names the same positional controls independently of printed labels", async () => {
  const layouts = JSON.parse(
    await fs.readFile(new URL("../assets/layouts.json", import.meta.url)),
  );
  const expected = ["face.east", "face.north", "face.south", "face.west"];
  for (const skin of Object.values(layouts.skins)) {
    assert.deepEqual(Object.keys(skin.faces).sort(), expected);
    for (const [id, rect] of Object.entries(skin.faces)) {
      assert.ok(BUTTONS.includes(id));
      assert.ok(rect.every((x) => x > 0 && x < 100));
      assert.equal(typeof CLASSIC_LABELS[id], "string");
    }
  }
  assert.equal(CLASSIC_LABELS["face.south"], "B");
  assert.equal(BUTTONS[0], "face.south");
  const gp = fromGamepad({ axes: [0, 0, 0, 0], buttons: [{ value: 1 }] });
  assert.equal(gp.buttons[0], 1);
});
test("malformed protocol frames are bounded and never accepted as valid state", () => {
  assert.throws(() => parseFrame("x".repeat(17000)), ProtocolError);
  assert.throws(() => parseFrame("{"), ProtocolError);
  assert.throws(() => parseFrame('{"v":99,"type":"hello"}'), ProtocolError);
  for (let i = 0; i < 1000; i++) {
    const x = crypto.randomBytes(10 + (i % 30)).toString("hex");
    assert.throws(() => parseFrame(x), ProtocolError);
  }
});

test("custom controller paths stay on the QR origin", () => {
  const url = joinURL(
    "https://game.example",
    "ABC123",
    "abcdefghijklmnopqrstuvwx",
    { path: "/input/phone" },
  );
  assert.equal(parseJoinURL(url).endpoint, "wss://game.example/input/phone");
  assert.throws(() => parseJoinURL(url + "&path=%2F%2Fevil.example"));
});
