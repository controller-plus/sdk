import { Session } from "../src/client.mjs";
import { FEATURES } from "../src/protocol.mjs";

export const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export const tick = () => pause(0);

export class FakeSocket extends EventTarget {
  constructor() {
    super(); this.readyState = 0; this.sent = [];
    queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event("open")); });
  }
  receive(frame) { this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ v: 1, ...frame }) })); }
  send(raw) {
    this.sent.push(typeof raw === "string" ? JSON.parse(raw) : new Uint8Array(raw));
    if (typeof raw === "string" && JSON.parse(raw).type === "hello") queueMicrotask(() => this.receive({
      type: "welcome", role: "player", room: "NET123", playerId: "p1", resume: "example-resume",
      features: FEATURES, wire: 1, status: 1, connection: { route: "relay" }, peer: { ice: [] },
    }));
  }
  close(code = 1000) {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => { const event = new Event("close"); event.code = code; this.dispatchEvent(event); });
  }
}

class Channel {
  constructor() { this.readyState = "connecting"; this.sent = []; }
  send(data) { this.sent.push(typeof data === "string" ? JSON.parse(data) : new Uint8Array(data)); }
  receive(frame) { this.onmessage?.({ data: frame instanceof Uint8Array ? frame.buffer : JSON.stringify(frame) }); }
  close() { this.readyState = "closed"; }
}

export class FakeRTC {
  constructor() { this.connectionState = this.iceConnectionState = "new"; this.channels = []; this.route = "lan"; }
  createDataChannel() { const channel = new Channel(); this.channels.push(channel); return channel; }
  async createOffer() { return { type: "offer", sdp: "example-offer" }; }
  async createAnswer() { return { type: "answer", sdp: "example-answer" }; }
  async setLocalDescription(description) { this.localDescription = description; }
  async setRemoteDescription(description) { this.remoteDescription = description; }
  async addIceCandidate() {}
  setConfiguration() {}
  async getStats() { return new Map([
    ["t", { type: "transport", selectedCandidatePairId: "p" }],
    ["p", { type: "candidate-pair", localCandidateId: "l", remoteCandidateId: "r", currentRoundTripTime: .001 }],
    ["l", { type: "local-candidate", candidateType: this.route === "turn" ? "relay" : "host", address: "127.0.0.1" }],
    ["r", { type: "remote-candidate", candidateType: "host", address: "127.0.0.1" }],
  ]); }
  open(route = "lan") {
    this.route = route; this.connectionState = this.iceConnectionState = "connected";
    for (const channel of this.channels) channel.readyState = "open";
    this.oniceconnectionstatechange?.();
  }
  fail() { this.connectionState = this.iceConnectionState = "failed"; this.oniceconnectionstatechange?.(); }
  close() { this.connectionState = this.iceConnectionState = "closed"; for (const channel of this.channels) channel.close(); }
}

export async function session(options = {}) {
  const s = new Session({ endpoint: "ws://127.0.0.1:49690/ws", room: "NET123", token: "example-token",
    WebSocketImpl: FakeSocket, RTCPeerConnectionImpl: FakeRTC, reconnect: false, ...options });
  await s.connect(); await tick(); clearInterval(s.pingTimer); s.metrics.roundTripMs = 100;
  return s;
}

export async function openProbe(s, route = "lan", extensions = ["path-handoff"]) {
  const candidate = s.probe;
  if (extensions !== null) {
    s.socket.receive({ type: "signal", link: candidate.id, data: {
      description: { type: "answer", sdp: "example-answer" }, ...(extensions === "legacy" ? {} : { extensions }),
    } });
    await tick();
  }
  candidate.pc.open(route); await tick();
  return candidate;
}

export async function readyProbe(s, route = "lan") {
  const candidate = await openProbe(s, route);
  candidate.control.receive({ type: "path-ready" }); await tick();
  return candidate;
}
