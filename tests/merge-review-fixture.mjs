import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ControllerHost } from "../adapters/node-host.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { PeerLink } from "../src/peer.mjs";
import { ConnectionUpdates } from "../src/player-connection.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { FEATURES } from "../src/protocol.mjs";
import { decodeInput } from "../src/wire.mjs";
import { FakeRTC, session, readyProbe, tick } from "./network-transport-fixture.mjs";

function clock(pacer) {
  pacer.stop();
  let at = 0, id = 0;
  const timers = new Map();
  const c = {
    now: () => at,
    setTimer(fn, ms) { const key = ++id; timers.set(key, { fn, at: at + ms }); return key; },
    clearTimer(key) { timers.delete(key); },
    advance(time) {
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > time) break;
        timers.delete(next[0]); at = next[1].at; next[1].fn();
      }
      at = time;
    },
  };
  Object.assign(pacer, { now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  return c;
}

const edges = values => values.filter((v, i) => i === 0 || values[i - 1] !== v);
const inputs = socket => socket.sent.filter(f => f instanceof Uint8Array || f.type === "input")
  .map(f => f instanceof Uint8Array ? decodeInput(f, { timing: true }).input : f);
const bytes = frame => Buffer.byteLength(JSON.stringify(frame));
function countWrites(socket) {
  const send = socket.send.bind(socket);
  socket.send = raw => { send(raw); socket.bufferedAmount += typeof raw === "string" ? Buffer.byteLength(raw) : raw.byteLength; };
}

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(raw) { this.sent.push(JSON.parse(raw)); }
  receive(frame) { this.emit("message", Buffer.from(JSON.stringify({ v: 1, ...frame })), false); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit("close"); }
  terminate() { this.close(); }
  ping() {}
}

// Exercise the public input parser and game endpoint without a hosted/private relay.
// RTC delivery is independent: closing the phone's fake RTC never closes the game's peer.
async function endpoints(t, linkId, features = []) {
  const host = new ControllerHost({ server: http.createServer(), origin: "http://127.0.0.1:49490", features });
  const phone = new Socket(); host.accept(phone);
  phone.receive({ type: "hello", role: "player", room: host.room, token: host.joinToken, features });
  const room = new RelayRoom(host.credentials(), class {}, { RTCPeerConnectionImpl: FakeRTC, localControllers: false, features });
  room.session.features = new Set(features);
  room.session.emit("state", host.state());
  const gameSocket = new Socket(); gameSocket.features = new Set(features); host.hosts.add(gameSocket);
  if (linkId) {
    room.session.emit("signal", { playerId: phone.playerId, link: linkId, data: {
      description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
    } });
    await tick();
    const link = room.pendingLinks.get(phone.playerId).link;
    link.pc.open(); await tick();
    link.control.receive({ type: "path-probe" });
    room.session.emit("player-event", { playerId: phone.playerId, event: "sdk-path-drain", payload: { link: linkId } });
    link.control.receive({ type: "path-active" });
    assert.equal(room.links.get(phone.playerId)?.link, link);
  }
  const link = room.links.get(phone.playerId)?.link;
  t.after(async () => { room.close(); await host.close(); });
  return {
    host, room, link, phone, playerId: phone.playerId,
    saved: () => host.players.get(phone.playerId),
    forward(frames) {
      for (const frame of frames) {
        if (frame.type === "signal") room.session.emit("signal", { ...frame, playerId: phone.playerId });
        else phone.receive(frame);
        for (const out of gameSocket.sent.splice(0)) room.session.emit(out.type, out);
      }
    },
  };
}


export { clock, Socket, endpoints, countWrites, edges, inputs, bytes };
