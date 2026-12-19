// A small in-memory Room API relay for tests. It follows the public contract in docs/protocol.md
// (POST /relay/api/rooms, then the game and its phones over one WebSocket path), not the hosted service:
// no accounts, no persistence, no STUN/TURN. Used by scripts/unity-lobby-smoke.mjs and tests/unity-lobby-relay.test.mjs.
import http from "node:http";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import { FEATURES, negotiateFeatures, joinURL } from "../src/protocol.mjs";

const secret = () => crypto.randomBytes(24).toString("base64url");
const CODE_ALPHABET = "ABCDEFGHJKMNPQRTUVWXY23456789";

export async function startRoomRelay({ port = 0, host = "127.0.0.1" } = {}) {
  const rooms = new Map(), sockets = new Set();
  // Test controls: refuse or delay the next create requests, and read what happened.
  const relay = { rooms, creates: [], commands: [], failNext: [], delayNext: 0, hostSockets: 0, origin: "", port: 0 };
  const send = (ws, frame) => { if (ws?.readyState === 1) ws.send(JSON.stringify({ v: 1, ...frame })); };
  const json = (res, status, value, extra = {}) => { res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store", ...extra }); res.end(JSON.stringify(value)); };
  const cors = (req, res) => { if (req.headers.origin) { res.setHeader("Access-Control-Allow-Origin", req.headers.origin); res.setHeader("Vary", "Origin"); } };
  const roster = room => {
    const frame = { type: "state", room: { id: room.id, name: room.game.name, players: [...room.players.values()].map(p => ({ id: p.id, name: p.name, connected: !!p.socket })) }, game: null };
    for (const ws of room.hosts) send(ws, frame);
    for (const p of room.players.values()) send(p.socket, frame);
  };
  const endRoom = (room, why) => {
    if (!rooms.delete(room.id)) return;
    room.ended = why;
    for (const ws of [...room.hosts, ...[...room.players.values()].map(p => p.socket)]) { send(ws, { type: "error", code: "room_expired", message: "This room has ended." }); ws?.close(4003, "ended"); }
  };
  const server = http.createServer(async (req, res) => {
    const path = req.url.split("?")[0];
    if (path === "/relay/api/rooms") {
      cors(req, res);
      if (req.method === "OPTIONS") { res.writeHead(204, { "Access-Control-Allow-Methods": "POST", "Access-Control-Allow-Headers": "Content-Type" }); return res.end(); }
      if (req.method !== "POST") return json(res, 405, { error: "method_not_allowed" });
      if (relay.delayNext) { const ms = relay.delayNext; relay.delayNext = 0; await new Promise(r => setTimeout(r, ms)); }
      const failure = relay.failNext.shift();
      if (failure) return json(res, failure.status, failure.body ?? { error: "failed" }, failure.headers);
      if (!String(req.headers["content-type"]).startsWith("application/json")) return json(res, 415, { error: "json_required" });
      let raw = ""; for await (const chunk of req) raw += chunk;
      let body; try { body = JSON.parse(raw); } catch { return json(res, 400, { error: "invalid_request" }); }
      const game = body.game;
      if (!game || typeof game.id !== "string" || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(game.id) || typeof game.name !== "string" || !game.name || game.name.length > 80)
        return json(res, 400, { error: "invalid_game", message: "Send game.id (lowercase letters, digits, dashes) and game.name." });
      const id = crypto.randomBytes(3).toString("hex").toUpperCase();
      const room = { id, game, hostToken: secret(), joinToken: secret(), maxPlayers: Number.isInteger(body.maxPlayers) ? Math.max(1, Math.min(16, body.maxPlayers)) : 8,
        code: Array.from({ length: 6 }, () => CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)]).join(""), hosts: new Set(), players: new Map(), next: 1, origin: req.headers.origin || null };
      rooms.set(id, room); relay.creates.push({ id, game, maxPlayers: room.maxPlayers, origin: room.origin, body });
      const link = joinURL(relay.origin, id, room.joinToken, { path: "/relay/ws" });
      return json(res, 201, { room: id, endpoint: relay.origin.replace("http", "ws") + "/relay/ws", hostToken: room.hostToken, joinURL: link, joinCode: room.code, qrSVG: "<svg xmlns=\"http://www.w3.org/2000/svg\"/>", tier: "standard", expires: new Date(Date.now() + 6 * 3600000).toISOString() });
    }
    if (path === "/relay/health") return json(res, 200, { ok: true, rooms: rooms.size });
    res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ server, path: "/relay/ws" });
  wss.on("connection", ws => {
    sockets.add(ws); ws.on("error", () => {});
    ws.on("close", () => {
      sockets.delete(ws);
      const room = ws.room; if (!room) return;
      if (ws.role === "host") { room.hosts.delete(ws); relay.hostSockets--; return; }
      const p = ws.player;
      if (p?.socket === ws) { p.socket = null; for (const h of room.hosts) send(h, { type: "device-left", playerId: p.id, reason: "reserved" }); roster(room); }
    });
    ws.on("message", raw => {
      let f; try { f = JSON.parse(raw.toString()); } catch { return; }
      const room = ws.room;
      if (f.type === "hello") {
        const target = rooms.get(f.room);
        if (!target) { send(ws, { type: "error", code: "room_expired", message: "This room has ended." }); return ws.close(4003, "ended"); }
        if (f.role === "host") {
          if (f.token !== target.hostToken) { send(ws, { type: "error", code: "unauthorized", message: "Not allowed." }); return ws.close(4003, "refused"); }
          ws.role = "host"; ws.room = target; target.hosts.add(ws); relay.hostSockets++;
          send(ws, { type: "welcome", role: "host", room: target.id, features: negotiateFeatures(f.features, FEATURES) });
          roster(target); return;
        }
        if (f.token !== target.joinToken && !(f.resume && [...target.players.values()].some(p => p.resume === f.resume))) { send(ws, { type: "error", code: "unauthorized", message: "This link is out of date." }); return ws.close(4003, "refused"); }
        let seat = f.resume && [...target.players.values()].find(p => p.resume === f.resume);
        if (!seat) { if (target.players.size >= target.maxPlayers) { send(ws, { type: "error", code: "room_full", message: "The room is full." }); return ws.close(4003, "full"); } seat = { id: "p" + target.next++, name: f.name || "Player" }; target.players.set(seat.id, seat); }
        seat.socket?.close(4001, "resumed"); seat.socket = ws; seat.resume = secret(); ws.role = "player"; ws.room = target; ws.player = seat;
        send(ws, { type: "welcome", role: "player", room: target.id, playerId: seat.id, resume: seat.resume, features: negotiateFeatures(f.features, FEATURES), status: 1 });
        send(ws, { type: "view", view: { kind: "gamepad", title: target.game.name } });
        roster(target); return;
      }
      if (!room) return;
      if (ws.role === "player") {
        const p = ws.player;
        if (f.type === "ping") return send(ws, { type: "pong", at: f.at });
        if (f.type === "input") for (const h of room.hosts) send(h, { type: "device-input", playerId: p.id, name: p.name, input: { axes: f.axes, buttons: f.buttons }, seq: f.seq });
        else if (f.type === "event") for (const h of room.hosts) send(h, { type: "player-event", playerId: p.id, event: f.event, payload: f.payload });
        return;
      }
      if (ws.role === "host" && f.type === "command") {
        relay.commands.push({ room: room.id, command: f.command, payload: f.payload });
        const body = f.payload ?? {}, target = room.players.get(body.playerId);
        if (f.command === "view" && target) send(target.socket, { type: "view", view: body.view });
        else if (f.command === "feedback" && target) send(target.socket, { type: "feedback", ...body });
        else if (f.command === "remove" && target) { room.players.delete(target.id); target.socket?.close(4003, "Removed"); room.joinToken = secret(); for (const h of room.hosts) send(h, { type: "join-token", token: room.joinToken }); roster(room); }
        else if (f.command === "rotate") { room.joinToken = secret(); for (const h of room.hosts) send(h, { type: "join-token", token: room.joinToken }); }
        else if (f.command === "end") endRoom(room, "host");
      } else if (ws.role === "host" && f.type === "pong") { /* nothing */ }
    });
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, host, resolve); });
  relay.port = server.address().port; relay.origin = `http://${host}:${relay.port}`;
  relay.endRoom = id => { const room = rooms.get(id); if (room) endRoom(room, "relay"); };
  relay.close = async () => { for (const ws of sockets) ws.terminate(); await new Promise(r => wss.close(r)); server.closeAllConnections(); await new Promise(r => server.close(r)); };
  return relay;
}
