// A local protocol fixture, not the hosted service. No STUN, TURN or external HTTP requests.
import http from "node:http";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { FEATURES, negotiateFeatures, joinURL, validateConnectionReport } from "../src/protocol.mjs";
import { encodeRelayed } from "../src/wire.mjs";

export async function networkRelay() {
  const players = new Map(), sockets = new Set(), timers = new Set();
  let host, next = 1, now = Date.now();
  // drainGate: an optional promise that holds the drain marker until a test has sent the input it needs queued behind it.
  const fixture = { direct: false, features: FEATURES, inputDelayMs: 0, drainDelayMs: 400, drainGate: null, drains: 0, offers: 0, players, advance(ms) { now = Date.now() + ms; sweep(); } };
  const room = "NET123", token = crypto.randomBytes(24).toString("base64url");
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Network test</title>");
    if (req.url === "/game") return res.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><title>Network test</title><script type="module">
      import {RelayRoom} from '/sdk/src/relay-host.mjs';
      window.room = new RelayRoom(${JSON.stringify(fixture.created)}, WebSocket, {localControllers:false});
      window.trace=[];for(const type of ['input','join','leave','disconnect','removed','player-connection'])room.on(type,f=>trace.push({type,...f}));
      await room.session.connect();window.ready=true;
    </script>`);
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  fixture.created = { room, hostToken: token, endpoint: origin.replace("http", "ws") + "/ws", joinURL: joinURL(origin, room, token) };
  fixture.origin = origin;
  const send = (ws, frame) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ v: 1, ...frame })); };
  const roster = () => {
    const frame = { type: "state", room: { id: room, name: "Network test", players: [...players.values()].map(p => ({
      id: p.id, name: p.name, connected: !!p.socket, link: p.link, network: p.network, features: p.features,
      connection: p.connection, reservedUntil: p.socket ? null : p.deadline,
    })) }, game: null };
    for (const ws of sockets) if (ws.role) send(ws, frame);
  };
  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", ws => {
    sockets.add(ws);
    ws.on("error", () => {});
    ws.on("message", (raw, binary) => {
      const p = ws.player;
      if (binary) {
        if (p?.socket === ws && host?.readyState === 1) {
          const frame = encodeRelayed(p.id, raw), recipient = host;
          const timer = setTimeout(() => { timers.delete(timer); if (recipient.readyState === 1) recipient.send(frame); }, fixture.inputDelayMs);
          timers.add(timer);
        }
        return;
      }
      const f = JSON.parse(raw.toString());
      if (f.type === "hello") {
        ws.role = f.role;
        if (f.role === "host") {
          host = ws;
          send(ws, { type: "welcome", role: "host", room, wire: 1, features: negotiateFeatures(f.features, fixture.features), peer: { ice: [] }, connection: { route: "relay" } });
        } else {
          let seat = f.resume && [...players.values()].find(v => v.resume === f.resume && (v.socket || v.deadline > now));
          if (f.resume && !seat) { send(ws, { type: "error", code: "invalid_resume", message: "Seat expired." }); ws.close(); return; }
          if (!seat) { seat = { id: "p" + next++, name: f.name || "Player", link: 0 }; players.set(seat.id, seat); }
          const old = seat.socket; seat.socket = ws; old?.close(4001, "Seat resumed");
          seat.link++; seat.resume = crypto.randomBytes(24).toString("base64url"); seat.network = f.network || "unknown";
          seat.features = negotiateFeatures(f.features, fixture.features); seat.connection = { route: "relay", network: seat.network, pingMs: null };
          ws.player = seat;
          send(ws, { type: "welcome", role: "player", room, playerId: seat.id, resume: seat.resume, wire: 1,
            features: seat.features, status: 1, peer: { ice: [] }, connection: { route: "relay" } });
          send(ws, { type: "view", view: { kind: "gamepad", completeControls: true } });
        }
        roster(); return;
      }
      if (f.type === "ping") return send(ws, { type: "pong", at: f.at });
      if (f.type === "signal" && p) {
        fixture.offers += f.data?.description?.type === "offer" ? 1 : 0;
        if (fixture.direct) send(host, { ...f, playerId: p.id });
      } else if (f.type === "ice") send(ws, { type: "ice", iceServers: [] });
      else if (f.type === "status" && p) {
        if (f.connection) {
          p.connection = validateConnectionReport(f.connection);
          p.network = p.connection.network;
          send(host, { type: "status", playerId: p.id, connection: p.connection });
        } else if (f.network) p.network = f.network;
      } else if (f.type === "event" && p) {
        const forward = () => send(host, { type: "player-event", playerId: p.id, event: f.event, payload: f.payload });
        if (f.event === "sdk-path-drain") {
          fixture.drains++;
          // A marker follows all earlier input, even when socket delivery is delayed.
          Promise.resolve(fixture.drainGate).then(() => { const timer = setTimeout(() => { timers.delete(timer); forward(); }, Math.max(fixture.drainDelayMs, fixture.inputDelayMs)); timers.add(timer); });
        } else forward();
      } else if (f.type === "command" && ws === host) {
        const body = f.payload ?? {}, target = players.get(body.playerId);
        if (f.command === "signal") send(target?.socket, { type: "signal", link: body.link, data: body.data });
        if (f.command === "view") send(target?.socket, { type: "view", view: body.view });
        if (f.command === "remove" && target) { players.delete(target.id); target.socket?.close(4003, "Removed"); roster(); }
      }
    });
    ws.on("close", () => {
      sockets.delete(ws);
      if (host === ws) host = null;
      const p = ws.player;
      if (p?.socket === ws) {
        p.socket = null; p.deadline = now + 300000;
        send(host, { type: "device-left", playerId: p.id, reservedUntil: p.deadline, reason: "reserved" });
        roster();
      }
    });
  });
  function sweep() {
    for (const p of players.values()) if (!p.socket && p.deadline <= now) players.delete(p.id);
    roster();
  }
  fixture.close = async () => {
    for (const timer of timers) clearTimeout(timer);
    for (const ws of sockets) ws.terminate();
    await new Promise(resolve => wss.close(resolve));
    server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  };
  return fixture;
}
