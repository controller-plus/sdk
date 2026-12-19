import test from "node:test";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";
import { networkRelay } from "./network-relay-fixture.mjs";

const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
// A game sees the watchdog's neutral input as a real release. Keep it in the edge
// sequence; the nominal handoff must preserve a held button until the phone lets go.
const heldEdges = frames => {
  const inputs = frames.filter(frame => frame !== "stale");
  return {
    edges: inputs.filter((state, i) => i === 0 || state !== inputs[i - 1]),
    stalls: frames.length - inputs.length,
  };
};
const watchStale = game => game.evaluate(`(async()=>{
  const {InputTrack}=await import('/sdk/src/wire.mjs'), stale=InputTrack.prototype.stale;
  InputTrack.prototype.stale=function(){const released=stale.call(this);if(released)trace.push({type:'stale'});return released;};
  return true;
})()`);
// The last state is a neutral the phone sent, not the watchdog's release.
const phoneReleased = game => game.evaluate("(()=>{const t=trace.filter(f=>f.type==='input'||f.type==='stale');return t.at(-1)?.type==='input'&&t.at(-1).input.buttons.every(x=>x===0)&&t.at(-2)?.type!=='stale'})()");
const inputFrames = game => game.evaluate("trace.filter(f=>f.type==='input'||f.type==='stale').map(f=>f.type==='stale'?'stale':f.input.buttons.slice(0,2).join(''))");
// The SDK cancels a handoff whose drain is not acknowledged within one second, then tries again on
// its next path check. On a busy machine Chrome can hold a real data channel open for longer than that
// (measured: ICE connected to channel open 1.7 s, one ordered control message 1.8 s), so a single
// attempt cannot be asserted against the wall clock. This drives the normal network event again after
// each cancelled attempt and returns once the phone is really carried by an open WebRTC link.
const phoneDirect = "phoneSession.inputPath==='peer'&&!!phoneSession.peer?.open&&['local','peer'].includes(phoneSession.metrics.route)";
async function untilDirect(phone, nudge, onDrain) {
  for (let attempt = 0; attempt < 4; attempt++) {
    await nudge();
    for (;;) {
      const state = await waitFor(() => phone.evaluate(`${phoneDirect}?'direct':phoneSession.handoff?'drain':phoneSession.probe?'':'idle'`),
        { message: "The network upgrade neither completed nor was cancelled" });
      if (state === "drain" && onDrain) { const run = onDrain; onDrain = null; await run(); continue; }
      if (state === "direct") return attempt;
      if (state === "idle") break;
      await pause(25);
    }
  }
  throw new Error("The phone never reached a direct WebRTC link after four checks");
}
// Wait for the SDK's own two second spacing between path checks, then raise the network event.
const spaced = (phone, event) => async () => {
  await waitFor(() => phone.evaluate("!phoneSession.probe&&!phoneSession.handoff&&performance.now()-phoneSession.lastPathCheck>2050"));
  await phone.evaluate(event);
};
test("a game retires a real WebRTC candidate when cancellation bye is dropped", { timeout: 20000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await networkRelay(); relay.direct = true; t.after(() => relay.close());
  await withControllerTest({}, async driver => {
    const game = await driver.openPage(relay.origin + "/game");
    await waitFor(() => game.evaluate("window.ready === true"));
    await game.evaluate(`(async()=>{
      const {PeerLink}=await import('/sdk/src/peer.mjs'), send=PeerLink.prototype.sendControl;
      PeerLink.prototype.sendControl=function(frame){
        if(frame.type==='path-ready'){window.cancelledCandidate=this;return true;}
        return send.call(this,frame);
      };return true;
    })()`);
    const phone = await driver.openPage(relay.origin + "/blank");
    await phone.evaluate(`(async()=>{
      const {Session}=await import('/sdk/src/client.mjs');
      window.s=new Session({endpoint:${JSON.stringify(relay.created.endpoint)},room:'NET123',
        token:${JSON.stringify(relay.created.hostToken)},reconnect:false});
      const send=s.send.bind(s);window.byes=0;
      s.send=frame=>{if(frame.type==='signal'&&frame.data?.bye){byes++;return true;}return send(frame);};
      await s.connect();return true;
    })()`);
    await waitFor(() => phone.evaluate("byes > 0 && !s.probe"));
    // The game retires an unactivated candidate itself after seven seconds; wait for that, not a guess.
    await waitFor(() => game.evaluate("!!window.cancelledCandidate&&room.pendingLinks.size===0&&cancelledCandidate.closed"), { timeoutMs: 14000 });
    const state = await game.evaluate(`({pending:room.pendingLinks.size,active:room.links.size,
      closed:cancelledCandidate.closed,ice:cancelledCandidate.pc.iceConnectionState,
      input:cancelledCandidate.input.readyState,control:cancelledCandidate.control.readyState})`);
    console.log(JSON.stringify({ lostBye: state, phoneRoute: await phone.evaluate("s.metrics.route"),
      phoneErrors: phone.errors(), gameErrors: game.errors() }));
    assert.deepEqual(phone.errors(), []); assert.deepEqual(game.errors(), []);
    await phone.evaluate("(s.close(),true)");
    assert.equal(state.pending, 0); assert.equal(state.active, 0); assert.equal(state.closed, true);
  });
});

test("a late probe reply preserves the socket tap, cancels the candidate and permits a later upgrade", { timeout: 20000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await networkRelay(); relay.direct = true; relay.inputDelayMs = 900;
  relay.features = []; // The signaling relay need not understand any new SDK extensions.
  t.after(() => relay.close());
  await withControllerTest({}, async driver => {
    const game = await driver.openPage(relay.origin + "/game");
    await waitFor(() => game.evaluate("window.ready === true"));
    await game.evaluate(`(async()=>{
      const {PeerLink} = await import('/sdk/src/peer.mjs');
      const send = PeerLink.prototype.sendControl;
      window.replyDelayMs = 1400;
      PeerLink.prototype.sendControl = function(frame) {
        if (frame.type === 'path-ready') {
          window.probed = true;
          setTimeout(()=>{send.call(this,frame);window.lateReplySent=true;},window.replyDelayMs);
          return true;
        }
        return send.call(this,frame);
      };
      return true;
    })()`);
    const phone = await driver.openPhone(relay.created.joinURL, { name: "Ada", orientation: "landscape" });
    const seat = await phone.ready(); await waitFor(() => game.evaluate("window.probed === true"));
    await phone.tap("face.south", { durationMs: 60 });
    // The reply is sent 1.4 s after the probe, long after the phone gave up on it and kept the socket.
    await waitFor(() => game.evaluate("window.lateReplySent === true"));
    await waitFor(() => game.evaluate("room.pendingLinks.size===0"), { message: "The game kept the cancelled candidate" });
    const inputs = await game.evaluate('trace.filter(f=>f.type==="input").map(f=>f.input.buttons[0])');
    const snapshot = await phone.snapshot();
    console.log(JSON.stringify({ replyDelayMs: 1400, inputs, drains: relay.drains, route: snapshot.connection.route,
      phoneErrors: phone.errors(), gameErrors: game.errors() }));
    assert.ok(inputs.includes(1), "the real A tap must reach the game before a newer peer state can overtake it");
    const edges = inputs.filter((f, i) => i === 0 || inputs[i - 1] !== f);
    assert.deepEqual(edges[0] === 0 ? edges.slice(1) : edges, [1, 0]);
    assert.equal(snapshot.connection.route, "relay"); assert.equal(relay.drains, 0);
    assert.equal(await game.evaluate("room.pendingLinks.size"), 0);
    assert.equal(await game.evaluate("trace.some(f=>['leave','disconnect'].includes(f.type))"), false);
    // A subsequent check uses the normal drain and keeps the same seat.
    relay.inputDelayMs = 0; // The second attempt is on the recovered network.
    await game.evaluate("(window.replyDelayMs=0,true)");
    await phone.evaluate(`(async()=>{
      const {Session}=await import('/sdk/src/client.mjs'), send=Session.prototype.input;
      Session.prototype.input=function(...args){window.phoneSession=this;return send.apply(this,args);};
      return true;
    })()`);
    await phone.press("face.south");
    await waitFor(() => phone.evaluate("!!window.phoneSession"));
    // Chrome can hide both ICE addresses and report a peer-reflexive candidate, even on loopback.
    // Both direct classifications use WebRTC, so require an open peer link rather than a LAN label.
    await untilDirect(phone, () => phone.evaluate("(phoneSession.lastPathCheck=-Infinity,phoneSession.checkPath())"));
    await waitFor(() => game.evaluate("room.links.has(" + JSON.stringify(seat.playerId) + ")"));
    await phone.release("face.south");
    await waitFor(() => game.evaluate("trace.filter(f=>f.type==='input').at(-1)?.input.buttons[0]===0"));
    assert.ok(relay.drains >= 1, "the upgrade drained over the socket"); assert.equal((await phone.ready()).playerId, seat.playerId);
    assert.deepEqual(phone.errors(), []); assert.deepEqual(game.errors(), []);
  });
});

test("mid-game network upgrade drains taps, keeps a held button and seat, and resumes a reserved player", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await networkRelay(); t.after(() => relay.close());
  await withControllerTest({}, async driver => {
    const game = await driver.openPage(relay.origin + "/game");
    await waitFor(() => game.evaluate("window.ready === true"));
    await watchStale(game);
    const phone = await driver.openPhone(relay.origin + "/join", { name: "Ada", orientation: "landscape" });
    await phone.send("Page.addScriptToEvaluateOnNewDocument", { source: `
      window.testNetwork = new EventTarget(); testNetwork.type = 'cellular';
      Object.defineProperty(navigator, 'connection', {value: testNetwork, configurable: true});
      window.peerAttempts = []; const NativePeer = RTCPeerConnection;
      window.RTCPeerConnection = class extends NativePeer { constructor(...args) { super(...args); peerAttempts.push(this); } };
      // Expose the page's own Session when it sends input or checks a path, with no change to its behavior.
      import('/sdk/src/client.mjs').then(({Session}) => { for (const name of ['input', 'checkPath']) { const original = Session.prototype[name];
        Session.prototype[name] = function(...args) { window.phoneSession = this; return original.apply(this, args); }; } });
    ` });
    const url = new URL(relay.created.joinURL); url.searchParams.set("test", ""); url.searchParams.set("network", "1");
    phone.joinURL = url.href; await phone.navigate();
    const seat = await phone.ready();
    assert.deepEqual(phone.errors(), [], "network emulation and controller initialization must run");
    await waitFor(() => phone.evaluate("peerAttempts.length > 0 && peerAttempts[0].connectionState === 'closed'"));
    assert.equal((await phone.snapshot()).connection.route, "relay");
    await waitFor(() => game.evaluate(`room.players.get('${seat.playerId}')?.connection.network === 'cellular'`));
    await game.evaluate("(window.trace.length=0, window.score=42, true)");
    await phone.press("face.south");
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='input'&&f.input.buttons[0]===1)"));
    relay.direct = true;
    await waitFor(() => phone.evaluate("!!window.phoneSession"));
    // The relay holds the drain marker until the east tap has been sent, so the tap must wait in the handoff queue.
    let release; relay.drainGate = new Promise(resolve => release = resolve); relay.drainDelayMs = 0;
    const firstAttempts = await untilDirect(phone, spaced(phone, "(testNetwork.type='wifi',testNetwork.dispatchEvent(new Event('change')),true)"),
      async () => { await phone.tap("face.east", { durationMs: 60 }); release(); });
    assert.ok(relay.drains >= 1, "the first drain travels on the socket");
    const socketDrains = relay.drains;
    await waitFor(() => game.evaluate("room.links.has(" + JSON.stringify(seat.playerId) + ")"));
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='input'&&f.input.buttons[1]===1)"));
    await phone.release("face.south");
    await waitFor(() => phoneReleased(game));
    const { edges, stalls } = heldEdges(await inputFrames(game));
    assert.equal(stalls, 0, "the game must keep the button held during a relay-to-peer handoff");
    assert.deepEqual(edges, ["10", "11", "10", "00"], "the held button never releases and the tap arrives exactly once in order");
    console.log(JSON.stringify({ upgrade: "relay to direct", cancelledAttempts: firstAttempts, gameStaleReleases: stalls }));
    assert.equal((await phone.ready()).playerId, seat.playerId);
    assert.equal(relay.players.size, 1);
    assert.equal(await game.evaluate("trace.some(f=>['leave','join','disconnect'].includes(f.type))"), false);
    assert.equal((await phone.snapshot()).details.some(e => /Reconnecting/i.test(e.text)), false);
    await waitFor(async () => (await phone.snapshot()).connection.roundTripMs !== null);
    await waitFor(() => game.evaluate(`['local','peer'].includes(room.players.get('${seat.playerId}').connection.route) && room.players.get('${seat.playerId}').connection.network === 'wifi' && room.players.get('${seat.playerId}').connection.pingMs !== null`));
    assert.equal(await phone.evaluate("document.documentElement.classList.contains('cellular')"), false);
    assert.match(await phone.evaluate("document.getElementById('connection-details').textContent"), /Ping .*ms/);

    // A reachable TURN candidate must leave the current direct link untouched.
    const activeDirectRoute = (await phone.snapshot()).connection.route;
    // Index of the open link and the number of attempts so far: a cancelled drain earlier adds attempts.
    const liveIndex = await phone.evaluate("peerAttempts.indexOf(phoneSession.peer.pc)"), attemptsBefore = await phone.evaluate("peerAttempts.length");
    assert.ok(liveIndex >= 1);
    await pause(2100);
    await phone.evaluate(`(()=>{
      const original = RTCPeerConnection.prototype.getStats;
      window.basePeerStats = original;
      RTCPeerConnection.prototype.getStats = async function() {
        const stats=await original.call(this), out=new Map();
        stats.forEach((s,id)=>out.set(id,this===peerAttempts.at(-1)&&peerAttempts.length>${attemptsBefore}&&s.type==='local-candidate'?{...s,candidateType:'relay'}:s));
        return out;
      };
      testNetwork.dispatchEvent(new Event('change')); return true;
    })()`);
    await waitFor(() => phone.evaluate(`peerAttempts.length===${attemptsBefore + 1} && peerAttempts[${attemptsBefore}].connectionState==='closed'`));
    assert.equal((await phone.snapshot()).connection.route, activeDirectRoute);
    assert.equal(await phone.evaluate(`peerAttempts[${liveIndex}].connectionState`), "connected");

    // Classify the existing real data channel as TURN to exercise peer-to-peer handoff.
    // This is a synthetic selected-pair report, not a live TURN server or radio change.
    await phone.evaluate(`(async()=>{
      const {Session}=await import('/sdk/src/client.mjs'), send=Session.prototype.input;
      Session.prototype.input=function(...args){window.phoneSession=this;return send.apply(this,args);};
      return true;
    })()`);
    await waitFor(() => phone.evaluate("!!window.phoneSession"));
    await phone.evaluate(`(async()=>{
      const original=window.basePeerStats;
      RTCPeerConnection.prototype.getStats=async function(){
        const stats=await original.call(this), out=new Map();
        stats.forEach((s,id)=>out.set(id,this===peerAttempts[${liveIndex}]&&s.type==='local-candidate'?{...s,candidateType:'relay'}:s));
        return out;
      };
      await phoneSession.peer.refreshRoute();return true;
    })()`);
    assert.equal((await phone.snapshot()).connection.route, "turn");
    await game.evaluate(`(async()=>{
      const {PeerLink}=await import('/sdk/src/peer.mjs'), send=PeerLink.prototype.sendControl;
      window.releaseDrain=()=>{};window.drainGate=new Promise(resolve=>releaseDrain=resolve);PeerLink.prototype.sendControl=function(frame){if(frame.type==='path-drained'){drainGate.then(()=>send.call(this,frame));return true;}return send.call(this,frame);};
      window.trace.length=0;return true;
    })()`);
    await phone.press("face.south");
    // The old peer carries the drain marker; the game holds its acknowledgement until the tap has been sent, so the tap is queued behind it.
    const secondAttempts = await untilDirect(phone, spaced(phone, "(Object.defineProperty(navigator,'connection',{value:undefined,configurable:true}),window.dispatchEvent(new Event('online')),true)"),
      async () => { await phone.tap("face.east"); await game.evaluate("(releaseDrain(),true)"); });
    await phone.release("face.south");
    await waitFor(() => phoneReleased(game));
    const second = heldEdges(await inputFrames(game));
    assert.equal(second.stalls, 0, "the game must keep the button held during a peer-to-peer handoff");
    assert.deepEqual(second.edges, ["10","11","10","00"]);
    console.log(JSON.stringify({ upgrade: "turn to direct", cancelledAttempts: secondAttempts, gameStaleReleases: second.stalls }));
    assert.equal(relay.drains, socketDrains, "the second drain travels on the old peer, not the socket");
    assert.equal(await game.evaluate("trace.some(f=>['join','leave','disconnect'].includes(f.type))"), false);

    await phone.disconnect();
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='disconnect')"));
    const disconnected = await game.evaluate("trace.findLast(f=>f.type==='disconnect')");
    assert.ok(disconnected.reservedUntil > Date.now());
    assert.equal(await game.evaluate(`room.players.get('${seat.playerId}').connection.state`), "reconnecting");
    assert.equal(await game.evaluate("score"), 42);
    await phone.reconnect();
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='join'&&f.resumed===true)"));
    assert.equal((await phone.ready()).playerId, seat.playerId);
    assert.equal(await game.evaluate("score"), 42);
    assert.equal(relay.players.size, 1);
    await phone.disconnect(); await waitFor(() => game.evaluate("trace.filter(f=>f.type==='disconnect').length===2"));
    relay.advance(300001);
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='removed'&&f.reason==='expired')"));
    assert.equal(await game.evaluate("room.players.size"), 0);
    assert.deepEqual(phone.errors(), []); assert.deepEqual(game.errors(), []);
    if (process.env.CONTROLLER_PLUS_NETWORK_RESULTS) await writeFile(path.resolve(process.env.CONTROLLER_PLUS_NETWORK_RESULTS), JSON.stringify({
      seat: seat.playerId, edges, disconnect: disconnected, trace: await game.evaluate("trace.map(({input,...f})=>input?{...f,buttons:input.buttons.slice(0,2)}:f)"),
      phone: await phone.snapshot(), checks: ["relay to direct", "synthetic TURN to direct", "online without Network Information API", "held input", "tap during drain", "no reconnect on upgrade", "worse path rejected", "same-seat resume", "expiry"],
    }, null, 2));
  });
});

test("a timed-out drain replays every queued edge on the working relay", { timeout: 30000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await networkRelay(); relay.direct = true; relay.drainDelayMs = 1500;
  t.after(() => relay.close());
  await withControllerTest({}, async driver => {
    const game = await driver.openPage(relay.origin + '/game');
    await waitFor(() => game.evaluate('window.ready === true'));
    const phone = await driver.openPhone(relay.created.joinURL, { name: 'Ada', orientation: 'landscape' });
    await phone.ready(); await waitFor(() => relay.drains === 1);
    await phone.press('face.south'); await phone.tap('face.east'); await phone.release('face.south');
    await waitFor(() => game.evaluate("trace.some(f=>f.type==='input'&&f.input.buttons[1]===1)"));
    const frames = await game.evaluate("trace.filter(f=>f.type==='input').map(f=>f.input.buttons.slice(0,2).join(''))");
    const edges = frames.filter((f,i)=>i===0||frames[i-1]!==f);
    assert.deepEqual(edges.filter((_,i)=>i>0||edges[0]!=='00'), ['10','11','10','00']);
    assert.equal((await phone.snapshot()).connection.route, 'relay');
    assert.equal((await phone.snapshot()).connected, true);
    assert.equal(await game.evaluate("trace.some(f=>['disconnect','leave'].includes(f.type))"), false);
    assert.deepEqual(phone.errors(), []); assert.deepEqual(game.errors(), []);
  });
});
