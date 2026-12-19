// A malformed offer never replaces a working peer (direct-upgrade review 8; the desktop found it first).
import test from 'node:test';
import assert from 'node:assert/strict';
import { RelayRoom } from '../src/relay-host.mjs';
class Socket { addEventListener() {} close() {} }
class Peer {
  static all=[]; channels={};
  constructor(){Peer.all.push(this);}
  createDataChannel(name){return this.channels[name]={readyState:'open',send(){},close(){this.readyState='closed';}};}
  async setRemoteDescription(d){this.remoteDescription=d;}
  async createAnswer(){return {type:'answer',sdp:'checked'};}
  async setLocalDescription(d){this.localDescription=d;}
  close(){this.closed=true;}
}
for(const [name,description] of [['missing',{type:'offer'}],['numeric',{type:'offer',sdp:1}],['oversized',{type:'offer',sdp:'x'.repeat(6100)}]])
test('reject '+name+' SDP before replacing a live peer',async()=>{
  const room=new RelayRoom({room:'MODEL',hostToken:'test',endpoint:'ws://127.0.0.1:49889/ws'},Socket,{peer:true,RTCPeerConnectionImpl:Peer,localControllers:false});
  try {
    room.session.emit('state',{room:{players:[{id:'p1',connected:true}]}});
    room.session.emit('signal',{playerId:'p1',link:'validlink',data:{description:{type:'offer',sdp:'checked'}}});
    await Promise.resolve();await Promise.resolve();
    // The first link may still be a candidate (pendingLinks) or already active (links).
    const where=()=>room.links.get('p1')||room.pendingLinks.get('p1');
    const original=where(),pc=original.link.pc;
    room.session.emit('signal',{playerId:'p1',link:'invalidlink',data:{description}});
    await Promise.resolve();await Promise.resolve();
    assert.equal(where(),original);assert.equal(pc.closed,undefined);assert.equal(Peer.all.at(-1),pc);
  } finally {room.close();}
});
