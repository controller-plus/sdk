import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayRoom } from '../src/relay-host.mjs';
import { encodeInput } from '../src/wire.mjs';

const settle = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function fixture(t, signalFilter, inputFilter) {
  const pcs = [], contexts = [];
  class RTC {
    iceConnectionState = 'connected'; connectionState = 'connected'; channels = {}; closed = false;
    constructor() { pcs.push(this); }
    createDataChannel(name) { return this.channels[name] = { readyState: 'open', send() {}, close() { this.readyState = 'closed'; } }; }
    async setRemoteDescription(value) { this.remoteDescription = value; }
    async createAnswer() { return { type: 'answer', sdp: 'fixture-answer' }; }
    async setLocalDescription(value) { this.localDescription = value; }
    async addIceCandidate() {}
    async getStats() { return new Map(); }
    close() { this.closed = true; }
  }
  const room = new RelayRoom({ room: 'PATCH', endpoint: 'ws://127.0.0.1:49991/ws', hostToken: 'placeholder',
    joinURL: 'http://127.0.0.1:49991/join' }, class {}, { localControllers: false, RTCPeerConnectionImpl: RTC, signalFilter, inputFilter });
  room.session.ready = true;
  room.session.command = () => true;
  t.after(() => room.close());
  room.on('peer', context => contexts.push(context));
  const roster = link => room.session.emit('state', { room: { players: [{ id: 'p1', name: 'Phone', connected: true, link }] } });
  roster(1);
  const offer = async (id, extensions = []) => {
    room.session.emit('signal', { playerId: 'p1', link: id, data: { description: { type: 'offer', sdp: 'fixture-offer' }, extensions } });
    await settle();
    return contexts.at(-1);
  };
  const control = (pc, frame) => pc.channels.control.onmessage({ data: JSON.stringify(frame) });
  return { room, pcs, contexts, roster, offer, control };
}


export { fixture, settle };
