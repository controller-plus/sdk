import test from "node:test";
import assert from "node:assert/strict";
import { unityQueue, unrealQueue } from "./native-output-harness.mjs";

for (const [name, create] of [["Unity", unityQueue], ["Unreal", unrealQueue]]) {
  test(`finding 4: ${name} cannot restart earlier rumble after a stop`, async () => {
    const queue = await create();
    queue.feedback({ playerId: "p1", mode: "rumble", low: 1, high: 1, durationMs: 5000 });
    queue.feedback({ playerId: "p1", mode: "stop", channel: "all" });
    const frames = queue.flush().map(f => f.payload);
    const stop = frames.findIndex(f => f.playerId === "p1" && f.mode === "stop");
    assert.ok(stop >= 0, "the stop reaches the wire");
    assert.equal(frames.slice(stop + 1).some(f => f.playerId === "p1" && f.mode !== "stop"), false, JSON.stringify(frames));
  });

  test(`${name} stops cancel affected older starts, preserve other players/channels and allow later starts`, async () => {
    const queue = await create();
    queue.feedback({ playerId: "p1", mode: "cue", cue: "game.win" });
    queue.feedback({ playerId: "p1", mode: "rumble", low: 1, durationMs: 5000 });
    queue.feedback({ playerId: "p2", mode: "cue", cue: "ui.tap" });
    queue.feedback({ playerId: "p1", mode: "stop", channel: "sound" });
    queue.feedback({ playerId: "p1", mode: "cue", cue: "ui.confirm" });
    const frames = queue.flush().map(f => f.payload);
    assert.equal(frames.some(f => f.cue === "game.win"), false);
    assert.ok(frames.some(f => f.playerId === "p1" && f.mode === "rumble"));
    assert.ok(frames.some(f => f.playerId === "p2" && f.cue === "ui.tap"));
    assert.ok(frames.findIndex(f => f.cue === "ui.confirm") > frames.findIndex(f => f.mode === "stop"));
  });
}

test("Unity keeps one unsent impact per player and discards old impulses",async()=>{
  const q=await unityQueue();
  const hit=(id,high)=>q.feedback({mode:"rumble",playerId:id,low:.3,high,durationMs:115});
  q.feedback({mode:"cue",playerId:"p1",cue:"game.win"});
  for(let i=0;i<360;i++) hit("p1",.5);
  hit("p1",.96);hit("p1",.5);hit("p2",.3);
  assert.deepEqual(q.flush().map(f=>[f.payload.playerId,f.payload.high]),[["p1",undefined],["p1",.96],["p2",.3]]);
  hit("p1",.6);
  q.advance(.13);
  assert.deepEqual(q.flush(),[]);
  hit("p1",.7);q.feedback({mode:"stop",channel:"vibration",playerId:"p1"});
  assert.deepEqual(q.flush().map(f=>f.payload.mode),["stop"]);
});
