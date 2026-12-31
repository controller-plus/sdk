import { viewFor, validateSurfacePatch, mergeSurfacePatch } from "../src/surface.mjs";
import { motionRevision, normalizeMotionInput } from "../src/motion-compatibility.mjs";
import { SurfacePatchUpdates, supportsSurfacePatch } from "../src/surface-patches.mjs";
import { InputClock } from "../src/timing.mjs";
import { EventEmitter } from "node:events";
import crypto from "node:crypto";
import { WebSocketServer } from "ws";
import {
  parseFrame,
  ProtocolError,
  validateHello,
  updateNeeded, validateRequires,
  applyInput,
  validateEvent,
  playerName,
  manifest,
  joinURL,
  MAX_FRAME_BYTES,
  FEATURES, NETWORKS, negotiateFeatures, validateInputAt, validateMotionState, validateViewResult, validateConnectionReport,
} from "../src/protocol.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { InstrumentUpdates, mergeInstruments, privateView } from "../src/instruments.mjs";
import { validateCatalog, validateFeedback } from "../src/feedback.mjs";
import { KIND, WireError, recoveryState, decodeInput, decodePing, encodePong, frameKind, seqNewer } from "../src/wire.mjs";
import { ConnectionUpdates, playerConnection } from "../src/player-connection.mjs";
import { RetryQueue, SendQueue, sendBounded, priorityFrame, OUTPUT_BUFFER_BYTES } from "../src/output.mjs";

const credential = () => crypto.randomBytes(24).toString("base64url");
const same = (a, b) =>
  typeof a === "string" &&
  typeof b === "string" &&
  Buffer.byteLength(a) === Buffer.byteLength(b) &&
  crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
// True when the frame was queued on an open socket; false when it was dropped (closing, closed,
// or a backed-up connection, which is closed instead).
const socketOutput = new WeakMap();
const write = (socket, data, priority) => {
  if (socket?.readyState !== 1) return false;
  if (socket.bufferedAmount > 262144) {
    socket.close(4008, "Slow connection");
    return false;
  }
  return sendBounded(socket, data, priority);
};
const send = (socket, frame) => !socketOutput.get(socket)?.pending.length &&
  write(socket, JSON.stringify({ v: 1, ...frame }), priorityFrame(frame));
// A developer-side integration adapter. It has no dependency on Controller+'s hosted service.
// A phone's answer to a feedback request that had an id: what it did with it (not proof of
// physical output). Anything else is only a plain player event.
const RESULTS = new Set(["played", "fallback", "unavailable", "rate_limited"]);
function feedbackResult(frame) {
  const p = frame?.payload;
  if (frame?.event !== "feedback-result" || !p || typeof p.id !== "string" || p.id.length > 64 || !RESULTS.has(p.status)) return null;
  return { id: p.id, status: p.status };
}
export class ControllerHost extends EventEmitter {
  async qrText({ small = false } = {}) {
    const { default: QRCode } = await import("qrcode");
    const qr = QRCode.create(this.credentials().joinURL, { errorCorrectionLevel: "M" });
    const size = qr.modules.size, margin = 2;
    const dark = (x, y) => x >= 0 && y >= 0 && x < size && y < size && qr.modules.get(y, x);
    const lines = [];
    for (let y = -margin; y < size + margin; y += small ? 2 : 1) {
      let line = "";
      for (let x = -margin; x < size + margin; x++) {
        // Light modules are solid white blocks, so the QR retains a quiet zone on a dark terminal.
        const top = !dark(x, y), bottom = !dark(x, y + 1);
        line += small ? (top ? bottom ? "█" : "▀" : bottom ? "▄" : " ") : top ? "██" : "  ";
      }
      lines.push(line);
    }
    return lines.join("\n") + "\n";
  }
  async qrSVG() {
    const {default: QRCode} = await import("qrcode");
    return QRCode.toString(this.credentials().joinURL, {type:"svg",width:320,margin:2,errorCorrectionLevel:"M"});
  }
  async qrPNG() {
    const {default: QRCode} = await import("qrcode");
    return QRCode.toBuffer(this.credentials().joinURL, {type:"png",width:320,margin:2,errorCorrectionLevel:"M"});
  }
  constructor({
    server,
    origin,
    game = { id: "custom-game", name: "Your game", controls: {} },
    path = "/ws",
    allowedOrigins = [],
    maxPlayers = 16,
    now = Date.now,
    features = FEATURES,
  } = {}) {
    super();
    if (!server || !origin)
      throw new Error("Provide your HTTP(S) server and public origin.");
    const url = new URL(origin);
    if (!["http:", "https:"].includes(url.protocol))
      throw new Error("Use an HTTP(S) origin.");
    this.origin = url.origin;
    this.path = path;
    this.game = game;
    validateRequires(game.requires);
    this.now = now;
    this.viewWarning = warning => {
      if (this.listenerCount("error")) this.notify("error", warning);
      else console.warn(warning.message);
    };
    this.features = new Set(negotiateFeatures(features));
    this.maxPlayers = maxPlayers;
    this.room = crypto.randomBytes(3).toString("hex").toUpperCase();
    this.joinToken = credential();
    this.hostToken = credential();
    this.players = new Map();
    this.outputs = new Map();
    this.hostReports = new Map();
    this.connectionUpdates = new ConnectionUpdates((playerId, connection) => {
      const p = this.players.get(playerId);
      if (!p) return;
      this.notify("player-connection", { playerId, connection });
      this.hostFrame({ type: "status", playerId, connection });
    });
    this.viewUpdates = new RetryQueue(id => {
      const p = this.players.get(id);
      if (!p?.socket) return true;
      const sent = send(p.socket, { type: "view", view: p.view });
      if (sent) p.sentViewJSON = JSON.stringify(p.view);
      return sent;
    });
    this.instrumentUpdates = new InstrumentUpdates(id => {
      const p = this.players.get(id);
      return !p?.socket || this.sendView(p);
    });
    this.surfaceUpdates = new SurfacePatchUpdates((id, patch) => {
      const p = this.players.get(id);
      if (p?.socket) {
        if (supportsSurfacePatch(p.features, patch)) {
          // Patch packets can span several sends. A later full view must not be skipped
          // while some fields are still pending on the phone.
          p.sentViewJSON = null;
          return send(p.socket, { type: "surface-patch", patch });
        } else return this.sendView(p);
      }
    });
    this.sockets = new Set();
    this.hosts = new Set();
    this.nextPlayer = 1;
    this.publicState = null;
    this.defaultView = {
      kind: "gamepad",
      title: game.name,
      completeControls: true,
      labels: "standard",
      hint: "Connected to " + game.name,
    };
    this.expires = now() + 6 * 3600000;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_FRAME_BYTES,
      perMessageDeflate: false,
    });
    const origins = new Set([this.origin, ...allowedOrigins]);
    this.upgrade = (req, socket, head) => {
      // Node leaves an upgrade's errors to its listeners, and one that nobody handles ends the
      // game's process. A connection that resets and an address no URL parser accepts ("//")
      // are ordinary things to receive on a network.
      socket.on("error", () => {});
      let address = null;
      try { address = new URL(req.url, this.origin).pathname; } catch {}
      if (address !== path) {
        // The game may have WebSockets of its own on this server. If not, answer here.
        if (server.listenerCount("upgrade") > 1) return;
        socket.once("finish", () => socket.destroy());
        socket.end("HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
        return;
      }
      if (
        (req.headers.origin && !origins.has(req.headers.origin)) ||
        this.sockets.size > maxPlayers + 8
      ) {
        socket.destroy();
        return;
      }
      this.wss.handleUpgrade(req, socket, head, (ws) =>
        this.wss.emit("connection", ws),
      );
    };
    server.on("upgrade", this.upgrade);
    this.server = server;
    this.wss.on("connection", (ws) => this.accept(ws));
    this.timer = setInterval(() => this.sweep(), 250);
    this.timer.unref();
  }
  credentials() {
    return {
      room: this.room,
      hostToken: this.hostToken,
      joinURL: joinURL(this.origin, this.room, this.joinToken, {
        path: this.path, name: this.game.name,
      }),
      endpoint: this.origin.replace(/^http/, "ws") + this.path,
      manifest: manifest(this.game, this.origin, this.room, { path: this.path }),
    };
  }
  sendOwned(socket, frame) {
    if (this.closing || socket?.readyState !== 1) return false;
    let queue = this.outputs.get(socket);
    if (!queue) {
      queue = new SendQueue(item => write(socket, item.data, item.priority), {
        byteLimit: OUTPUT_BUFFER_BYTES, sizeOf: item => Buffer.byteLength(item.data),
      });
      this.outputs.set(socket, queue); socketOutput.set(socket, queue);
    }
    const binary = frame instanceof Uint8Array;
    const item = { data: binary ? new Uint8Array(frame) : JSON.stringify({ v: 1, ...frame }), priority: binary || priorityFrame(frame) };
    if (queue.add(item)) return true;
    // A host that cannot own more work must reconnect and recover from the roster.
    // Never silently omit a press, release, removal or invitation while staying connected.
    socket.close(4008, "Slow connection");
    return false;
  }
  error(ws, code, message, close = false) {
    if (close) send(ws, { type: "error", code, message });
    else this.sendOwned(ws, { type: "error", code, message });
    if (close) ws.close(4003, code);
  }
  state() {
    return {
      type: "state",
      room: {
        id: this.room,
        name: this.game.name,
        players: [...this.players.values()].map((p) => ({
          id: p.id,
          name: p.name,
          motionRevision: p.motionRevision,
          connected: !!p.socket,
          connection: { ...p.connection },
          reservedUntil: p.socket ? null : p.reserveUntil,
        })),
      },
      game: this.publicState,
      tier: "developer",
    };
  }
  broadcast() {
    for (const ws of this.sockets) if (ws.role) {
      const state = this.state();
      state.room.players = state.room.players.map(({ connection, reservedUntil, ...p }) => ({ ...p,
        ...(ws.role === "host" ? { capabilities: this.players.get(p.id).capabilities ?? [] } : {}),
        ...(ws.features?.has("connection-info") ? { connection } : {}),
        ...(ws.features?.has("seat-lifecycle") ? { reservedUntil } : {}) }));
      this.sendOwned(ws, state);
    }
  }
  // Compact input and pings (wire format 1) from a phone that negotiated them.
  binary(ws, raw) {
    const p = ws.playerId && this.players.get(ws.playerId);
    if (!p || p.socket !== ws || !p.wire) return this.error(ws, "invalid_binary", "Invalid controller message.", true);
    p.lastSeen = this.now();
    const kind = frameKind(raw);
    if (kind === KIND.PING) return void this.sendOwned(ws, encodePong(decodePing(raw).id));
    if (kind !== KIND.INPUT) return this.error(ws, "invalid_binary", "Invalid controller message.", true);
    const { seq, input, at } = decodeInput(raw, { timing: p.features.has("input-time") });
    if (p.wseq !== undefined && seq !== p.wseq && !seqNewer(seq, p.wseq)) return;
    p.lastInput = this.now();
    if (seq === p.wseq) {
      if (p.neutral) {
        p.input = p.acceptedWireInput;
        p.neutral = false;
        p.hostRefreshAt = this.now();
        this.#deliverInput(p, performance.now(), p.input);
        return;
      }
      // A held control refreshes the same frame. Engines that age samples out (ControllerManager
      // treats input older than a second as gone) must hear it too, or a button the player is
      // still holding lets go: pass refreshes on, at most every 250 ms per player.
      if (this.now() - (p.hostRefreshAt || 0) >= 250) {
        p.hostRefreshAt = this.now();
        this.hostFrame({ type: "device-input", playerId: p.id, name: p.name, input: p.input, time: performance.now() });
      }
      return;
    }
    p.input = normalizeMotionInput(input, p.motionRevision);
    const recovery = p.neutral && p.wseq !== undefined && seq === ((p.wseq + 1) & 0xffff)
      ? recoveryState(p.acceptedWireInput, p.input) : undefined;
    p.wseq = seq;
    p.acceptedWireInput = p.input;
    const time = this.inputTime(p, at);
    p.neutral = false;
    p.hostRefreshAt = this.now();
    this.#deliverInput(p, time, recovery);
  }
  #deliverInput(p, time, recovery) {
    const { input, socket } = p;
    const current = () => !this.closing && this.players.get(p.id) === p && p.socket === socket && p.input === input;
    const deliver = (state, recovered) => {
      const frame = { playerId: p.id, time, ...(recovered ? { recovered: true } : {}) };
      this.notify("input", { ...frame, input: structuredClone(state) });
      if (current()) this.hostFrame({ type: "device-input", name: p.name, ...frame, input: state });
    };
    if (recovery && recovery !== input) {
      deliver(recovery, true);
      if (!current()) return;
    }
    deliver(input, recovery === input);
  }
  /** Tells the game (an EventEmitter event). Listeners run after the host's own work is done, and
   * one that throws cannot disconnect a phone or skip a seat change: its error goes to the
   * host's 'error' listeners, or to the console when there are none. */
  notify(type, payload) {
    try {
      this.emit(type, payload);
    } catch (error) {
      if (this.listenerCount("error")) {
        try { this.emit("error", error); return; } catch {}
      }
      console.error(`[ControllerHost] a '${type}' listener threw:`, error);
    }
  }
  hostFrame(frame) {
    for (const host of this.hosts) {
      if (frame.type === "view-result" && !host.features.has("view-result") || frame.type === "status" && frame.motion && !host.features.has("motion-state") ||
          frame.type === "status" && frame.connection && !host.features.has("connection-info")) continue;
      if (frame.type === "status" && frame.connection) {
        let reports = this.hostReports.get(host);
        if (!reports) {
          reports = new ConnectionUpdates((playerId, connection) => send(host, { type: "status", playerId, connection }));
          this.hostReports.set(host, reports);
        }
        reports.update(frame.playerId, frame.connection, frame.connection.state !== "connected");
        continue;
      }
      const { time, reservedUntil, reason, ...legacy } = frame;
      const rest = host.features.has("seat-lifecycle") ? { ...legacy, ...(reservedUntil === undefined ? {} : { reservedUntil }), ...(reason === undefined ? {} : { reason }) } : legacy;
      this.sendOwned(host, time !== undefined && host.features.has("input-time") ? frame : rest);
    }
  }
  inputTime(p, at) {
    const received = performance.now();
    return at !== undefined && p.features.has("input-time") ? p.clock.sample(validateInputAt(at), received) : received;
  }
  clock(playerId) { return this.players.get(playerId)?.clock?.read() ?? null; }
  release(p) {
    p.input = NEUTRAL();
    const time = performance.now();
    this.notify("input", { playerId: p.id, input: p.input, time });
    this.hostFrame({
      type: "device-input",
      playerId: p.id,
      name: p.name,
      input: p.input,
      time,
    });
    p.neutral = true;
  }
  accept(ws) {
    this.sockets.add(ws);
    ws.lastTraffic = this.now();
    ws.lastProbe = 0;
    ws.on("pong", () => {
      ws.lastTraffic = this.now();
    });
    ws.frames = 0;
    ws.receivedFrames = 0;
    ws.frameWindow = this.now();
    const auth = setTimeout(() => {
      if (!ws.role) ws.close(4000, "Pair first");
    }, 5000);
    ws.on("error", () => {});
    ws.on("message", (raw, isBinary) => {
      ws.lastTraffic = this.now();
      try {
        if (this.now() - ws.frameWindow >= 1000) {
          ws.frameWindow = this.now();
          ws.frames = 0;
          ws.receivedFrames = 0;
        }
        // Bound raw work as well as control traffic. Readout commands are validated and
        // coalesced before charging the control budget (16 phones at 60 Hz is 960 calls/s).
        if (++ws.receivedFrames > 4096)
          return this.error(ws, "rate_limited", "Input rate exceeded.", true);
        if (isBinary) {
          if (++ws.frames > 180) return this.error(ws, "rate_limited", "Input rate exceeded.", true);
          return this.binary(ws, raw);
        }
        const frame = parseFrame(raw);
        if (this.now() > this.expires)
          return this.error(
            ws,
            "room_expired",
            "This game session has ended.",
            true,
          );
        if (ws.role === "host" && frame.type === "command" && frame.command === "instruments" && typeof frame.payload?.playerId === "string")
          return this.instruments(frame.payload.playerId, frame.payload.patch);
        if (++ws.frames > 180) return this.error(ws, "rate_limited", "Input rate exceeded.", true);
        if (!ws.role) {
          let seated = null;
          validateHello(frame);
          if (frame.room !== this.room)
            return this.error(
              ws,
              "room_expired",
              "Scan the current game QR.",
              true,
            );
          if (frame.role === "host") {
            if (!same(frame.token, this.hostToken))
              return this.error(
                ws,
                "unauthorized",
                "Game-host credentials required.",
                true,
              );
            ws.role = "host";
            ws.features = new Set(negotiateFeatures(frame.features, [...this.features]));
            this.hosts.add(ws);
            this.sendOwned(ws, {
              type: "welcome",
              role: "host",
              room: this.room,
              ...(ws.features.size ? { features: [...ws.features] } : {}),
              manifest: manifest(this.game, this.origin, this.room, { path: this.path }),
            });
            // Only phones connected now: a seat kept for an offline phone is not a player
            // until that phone comes back (the engine adapters treat input as a join).
            for (const p of this.players.values())
              if (p.socket) {
                this.sendOwned(ws, {
                  type: "device-input",
                  playerId: p.id,
                  name: p.name,
                  input: p.input,
                  ...(ws.features.has("input-time") ? { time: performance.now() } : {}),
                });
                if (p.motion && ws.features.has("motion-state")) this.sendOwned(ws, { type: "status", playerId: p.id, motion: p.motion });
              }
          } else if (frame.role === "player") {
            const minimum = updateNeeded(frame.app, this.game.requires);
            if (minimum) {
              this.sendOwned(ws, { type: "update-required", minimum, current: frame.app.version, platform: frame.app.platform, game: this.game.name });
              return this.error(ws, "app_update_required", "Update Controller+ to play this game.", true);
            }
            let p, resumed = false, swapped = false;
            if (frame.resume) {
              p = [...this.players.values()].find(
                (p) =>
                  same(p.resume, frame.resume) &&
                  (p.socket || p.reserveUntil > this.now()),
              );
              if (!p)
                return this.error(
                  ws,
                  "invalid_resume",
                  "Reconnect ticket expired.",
                  true,
                );
              // Its old connection still open (a reload, say): the phone never left, so the game
              // hears nothing; after a real absence the game hears join with resumed.
              swapped = !!p.socket;
              p.socket?.close(4001, "Seat resumed");
              this.release(p);
              resumed = true;
            } else {
              if (!same(frame.token, this.joinToken))
                return this.error(
                  ws,
                  "unauthorized",
                  "Scan the current game QR.",
                  true,
                );
              if (this.players.size >= this.maxPlayers)
                return this.error(
                  ws,
                  "room_full",
                  "This game has no free controller slots.",
                  true,
                );
              p = {
                id: "p" + this.nextPlayer++,
                name: playerName(frame.name),
                input: NEUTRAL(),
                view: structuredClone(this.defaultView),
                seq: -1,
                neutral: true,
              };
              this.players.set(p.id, p);
            }
            if (frame.name !== undefined) p.name = playerName(frame.name);
            p.socket = ws;
            // Which app this is: a surface view goes only to apps that draw surfaces (viewFor).
            p.app = frame.app && typeof frame.app === "object" ? { platform: String(frame.app.platform || "").slice(0, 16), version: String(frame.app.version || "").slice(0, 16) } : null;
            p.capabilities = Array.isArray(frame.capabilities) ? frame.capabilities.filter((c) => typeof c === "string").slice(0, 32) : [];
            p.motionRevision = motionRevision(frame.motionRevision);
            p.resume = credential();
            p.seq = -1;
            p.acceptedJsonInput = null;
            p.wire = frame.wire === 1;
            p.features = new Set(negotiateFeatures(frame.features, [...this.features]));
            ws.features = p.features;
            p.network = frame.network ?? "unknown";
            p.connection = playerConnection(true, { route: "developer", network: p.network });
            p.reservedUntil = null;
            this.connectionUpdates.forget(p.id);
            for (const reports of this.hostReports.values()) reports.forget(p.id);
            p.clock = new InputClock();
            delete p.motion;
            p.wseq = undefined;
            p.acceptedWireInput = null;
            p.sentViewJSON = null;
            p.lastSeen = this.now();
            p.lastInput = this.now();
            p.reserveUntil = this.now() + 300000;
            ws.role = "player";
            ws.playerId = p.id;
            this.sendOwned(ws, {
              type: "welcome",
              role: "player",
              room: this.room,
              playerId: p.id,
              resume: p.resume,
              ...(p.wire ? { wire: 1 } : {}),
              ...(p.features.size ? { features: [...p.features] } : {}),
              manifest: manifest(this.game, this.origin, this.room, { path: this.path }),
              tier: "developer",
              connection: { route: "developer" },
              status: 1,
            });
            this.sendView(p);
            if (this.feedbackCatalog)
              this.sendOwned(ws, {
                type: "feedback-catalog",
                entries: this.feedbackCatalog,
              });
            seated = {
              playerId: p.id,
              name: p.name,
              capabilities: [...p.capabilities],
              app: p.app,
              motionRevision: p.motionRevision,
              resumed,
              swapped,
            };
          } else
            return this.error(
              ws,
              "forbidden",
              "This endpoint accepts game and controller connections.",
              true,
            );
          clearTimeout(auth);
          this.broadcast();
          // The phone is seated (welcome, view and sounds sent), so the game can talk to it
          // right away: setView, feedback and rumble work inside these listeners.
          if (seated && !seated.swapped) {
            const { swapped, ...join } = seated;
            this.notify("join", join);
            // A join listener may have removed the phone (an admission check): then it is not
            // announced to 'connected' listeners after its 'removed'.
            if (!join.resumed && this.players.get(join.playerId)?.socket === ws) this.notify("connected", join);
          }
          if (seated && this.players.get(seated.playerId)?.socket === ws)
            this.connectionUpdates.update(seated.playerId, this.players.get(seated.playerId).connection, true);
          return;
        }
        const p = this.players.get(ws.playerId);
        if (p) {
          if (p.socket !== ws)
            return this.error(
              ws,
              "invalid_resume",
              "This controller moved.",
              true,
            );
          p.lastSeen = this.now();
        }
        if (frame.type === "input" && p) {
          if (!Number.isInteger(frame.seq) || frame.seq < p.seq) return;
          const input = applyInput(p.input, frame);
          if (frame.at !== undefined && p.features.has("input-time")) validateInputAt(frame.at);
          p.lastInput = this.now();
          const repeat = frame.seq === p.seq;
          if (repeat && !p.neutral) {
            if (this.now() - (p.hostRefreshAt || 0) >= 250) {
              p.hostRefreshAt = this.now();
              this.hostFrame({ type: "device-input", playerId: p.id, name: p.name, input: p.input, time: performance.now() });
            }
            return;
          }
          p.input = normalizeMotionInput(input, p.motionRevision);
          const recovery = repeat ? p.input : p.neutral && frame.seq === p.seq + 1
            ? recoveryState(p.acceptedJsonInput, p.input) : undefined;
          p.acceptedJsonInput = p.input;
          // A complete refresh heals a synthetic release, but its timestamp is still the
          // original touch. Report recovery at receipt without sampling that touch again.
          const time = repeat ? performance.now() : this.inputTime(p, frame.at);
          p.seq = frame.seq;
          p.lastInput = this.now();
          p.neutral = false;
          p.hostRefreshAt = this.now();
          this.#deliverInput(p, time, recovery);
          return;
        }
        if (frame.type === "status" && p) {
          if (frame.motion !== undefined && p.features.has("motion-state")) {
            const motion = validateMotionState(frame.motion);
            if (JSON.stringify(motion) !== JSON.stringify(p.motion)) {
              p.motion = motion;
              this.notify("status", { playerId: p.id, motion: { ...motion } });
              this.hostFrame({ type: "status", playerId: p.id, motion });
            }
          }
          const report = frame.connection !== undefined && p.features.has("connection-info") ? validateConnectionReport(frame.connection) : null;
          const network = report?.network ?? (NETWORKS.includes(frame.network) ? frame.network : p.network);
          p.network = network;
          p.connection = playerConnection(true, report ?? { ...p.connection, network });
          this.connectionUpdates.update(p.id, p.connection);
          return;
        }
        if (frame.type === "view-result" && p && p.features.has("view-result")) {
          const result = validateViewResult(frame);
          this.notify("view-result", { playerId: p.id, ...result });
          this.hostFrame({ type: "view-result", playerId: p.id, ...result });
          return;
        }
        if (frame.type === "event" && p) {
          validateEvent(frame);
          this.notify("event", {
            playerId: p.id,
            event: frame.event,
            payload: frame.payload,
          });
          const result = feedbackResult(frame);
          if (result) this.notify("feedback-result", { playerId: p.id, ...result });
          this.hostFrame({
            type: "player-event",
            playerId: p.id,
            event: frame.event,
            payload: frame.payload,
          });
          return;
        }
        if (frame.type === "command" && ws.role === "host") {
          const body = frame.payload || {};
          if (frame.command === "feedback-catalog")
            return this.registerFeedbackCatalog(body.entries);
          if (frame.command === "feedback" && typeof body.playerId === "string")
            return this.feedback(body.playerId, body);
          if (
            frame.command === "view" &&
            typeof body.playerId === "string" &&
            body.view
          )
            return this.setView(body.playerId, body.view);
          if (frame.command === "state") return this.publish(body.state);
          if (frame.command === "instruments" && typeof body.playerId === "string")
            return this.instruments(body.playerId, body.patch);
          if (frame.command === "surface-patch" && supportsSurfacePatch(ws.features, validateSurfacePatch(body.patch)) && typeof body.playerId === "string")
            return this.patchSurface(body.playerId, body.patch);
          if (frame.command === "remove" && typeof body.playerId === "string")
            return this.remove(body.playerId);
          if (frame.command === "haptic" && typeof body.playerId === "string")
            return this.output(body.playerId, "haptic", body);
          this.notify("command", { command: frame.command, payload: body });
          return;
        }
        if (frame.type === "pong") return;
        if (frame.type === "ping")
          return this.sendOwned(ws, { type: "pong", at: frame.at });
        this.error(ws, "forbidden", "Unsupported message for this role.");
      } catch (e) {
        // A phone that sends something invalid is disconnected; a game host's invalid command
        // (a bad view or instruments patch) is answered with an error but keeps its connection.
        this.error(ws, e instanceof ProtocolError || e instanceof WireError ? e.code : "handler_error", e instanceof ProtocolError || e instanceof WireError ? e.message : "The game could not process this controller message.", ws.role !== "host");
      }
    });
    ws.on("close", () => {
      clearTimeout(auth);
      this.sockets.delete(ws);
      this.hosts.delete(ws);
      this.outputs.get(ws)?.close(); this.outputs.delete(ws); socketOutput.delete(ws);
      this.hostReports.get(ws)?.close(); this.hostReports.delete(ws);
      const p = this.players.get(ws.playerId);
      if (p?.socket === ws) {
        this.viewUpdates.forget(p.id);
        this.release(p);
        p.socket = null;
        p.reserveUntil = Math.min(this.expires, this.now() + 300000);
        p.reservedUntil = p.reserveUntil;
        p.connection = playerConnection(false, p.connection);
        this.connectionUpdates.update(p.id, p.connection, true);
        this.hostFrame({ type: "device-left", playerId: p.id, reason: "reserved", reservedUntil: p.reserveUntil });
        this.notify("leave", { playerId: p.id, name: p.name });
        this.notify("disconnected", { playerId: p.id });
        this.notify("disconnect", { playerId: p.id, name: p.name, reservedUntil: p.reserveUntil });
      }
      this.broadcast();
    });
  }
  setView(playerId, view) {
    const p = this.players.get(playerId);
    if (!p) return false;
    view = viewFor(view, p.app, { viewResults: p.features.has("view-result") });
    view = privateView(view, { onWarning: this.viewWarning });
    this.instrumentUpdates.cancelPending(playerId);
    this.surfaceUpdates.cancelPending(playerId);
    this.viewUpdates.forget(playerId);
    p.view = view;
    // An unchanged full surface would replace the renderer's held reveal target. Keep the
    // delivered surface alive; a different receipt ID or any content change still goes out.
    if (view.kind === "surface" && view.surface.id && p.sentViewJSON === JSON.stringify(view)) return true;
    this.sendView(p);
    return true;
  }
  sendView(p) {
    if (p.view.kind === "surface" && p.view.surface.id && p.sentViewJSON === JSON.stringify(p.view)) {
      this.viewUpdates.forget(p.id);
      return !!p.socket;
    }
    return !!p.socket && this.viewUpdates.update(p.id);
  }
  setDefaultView(view) {
    this.defaultView = privateView(view, { onWarning: this.viewWarning });
    for (const p of this.players.values()) this.setView(p.id, view);
  }
  patchSurface(playerId, patch) {
    patch = validateSurfacePatch(patch);
    const p = this.players.get(playerId);
    if (!p) return false;
    const merged = mergeSurfacePatch(p.view, patch);
    if (!merged) return false;
    const next = privateView(merged, { onWarning: this.viewWarning });
    if (JSON.stringify(p.view) === JSON.stringify(next)) return true;
    if (this.viewUpdates.has(playerId)) {
      p.view = next;
      this.surfaceUpdates.cancelPending(playerId);
      this.viewUpdates.update(playerId);
      return true;
    }
    this.surfaceUpdates.update(playerId, patch, () => { p.view = next; });
    return true;
  }
  instruments(playerId, patch) {
    // Reject malformed patches even if the seat is unknown or showing another kind of view.
    mergeInstruments(null, patch);
    const p = this.players.get(playerId);
    if (!p || p.view.kind !== "gamepad") return false;
    const instruments = mergeInstruments(p.view.instruments, patch);
    const next = privateView({ ...p.view, instruments });
    if (JSON.stringify(p.view.instruments ?? {}) === JSON.stringify(instruments)) return true;
    p.view = next;
    if (this.viewUpdates.has(playerId)) this.viewUpdates.update(playerId);
    else this.instrumentUpdates.update(playerId);
    return true;
  }
  registerFeedbackCatalog(entries) {
    this.feedbackCatalog = validateCatalog(entries, this.origin);
    for (const p of this.players.values())
      this.sendOwned(p.socket, {
        type: "feedback-catalog",
        entries: this.feedbackCatalog,
      });
  }
  // Each returns true when the request went to a connected phone (false: unknown or offline).
  // With an id, the phone answers with a feedback-result event.
  playFeedback(playerId, cue, options = {}) {
    return this.feedback(playerId, { ...options, mode: "cue", cue });
  }
  rumble(playerId, options) {
    return this.feedback(playerId, { ...options, mode: "rumble" });
  }
  stopFeedback(playerId, channel = "all") {
    return this.feedback(playerId, { mode: "stop", channel });
  }
  feedback(playerId, frame) {
    const clean = validateFeedback(frame),
      p = this.players.get(playerId);
    if (!p?.socket) return false;
    return send(p.socket, { type: "feedback", ...clean });
  }
  publish(state) {
    if (Buffer.byteLength(JSON.stringify(state)) > 180000)
      throw new Error("Public state exceeds the budget.");
    this.publicState = structuredClone(state);
    this.broadcast();
  }
  output(playerId, type, payload = {}) {
    if (!["haptic", "capability-request"].includes(type))
      throw new Error("Unsupported phone output");
    const p = this.players.get(playerId);
    return !!p?.socket && send(p.socket, { ...payload, type });
  }
  remove(playerId) {
    const p = this.players.get(playerId);
    if (!p) return;
    const online = !!p.socket;
    p.resume = null;
    // A connected phone lets go and leaves. An offline seat already let go when its phone left:
    // its input again would look like a join to engine adapters.
    if (online) {
      this.release(p);
      this.hostFrame({ type: "device-left", playerId: p.id, reason: "removed", reservedUntil: null });
      p.socket.close(4003, "Removed");
    } else {
      // Only new engines need a final reason for an already offline seat. Legacy engines
      // already heard device-left when the socket dropped and keep their original stream.
      for (const host of this.hosts) if (host.features.has("seat-lifecycle"))
        this.sendOwned(host, { type: "device-left", playerId: p.id, reason: "removed", reservedUntil: null });
    }
    this.players.delete(playerId);
    this.connectionUpdates.forget(playerId);
    for (const reports of this.hostReports.values()) reports.forget(playerId);
    this.viewUpdates.forget(playerId);
    this.instrumentUpdates.forget(playerId);
    this.surfaceUpdates.forget(playerId);
    const joinURL = this.newJoinToken();
    this.broadcast();
    if (online) {
      this.notify("leave", { playerId: p.id, name: p.name });
      this.notify("disconnected", { playerId: p.id });
    }
    this.notify("removed", { playerId: p.id, name: p.name, reason: "removed" });
    // The current link: a 'removed' listener may have removed another phone or rotated the link
    // already, and the last invitation a game shows must still admit phones.
    const current = this.credentials().joinURL;
    if (current === joinURL) this.notify("invitation", { joinURL });
  }
  /** A new join link: links already shared stop admitting phones; seated players keep their
   * resume tickets. The game shows the new QR (the invitation event carries the link). */
  rotateInvitation() {
    const joinURL = this.newJoinToken();
    this.notify("invitation", { joinURL });
    return joinURL;
  }
  newJoinToken() {
    this.joinToken = credential();
    const { joinURL } = this.credentials();
    this.hostFrame({ type: "join-token", token: this.joinToken, joinURL });
    return joinURL;
  }
  sweep() {
    for (const ws of this.sockets) {
      if (this.now() - ws.lastTraffic > 8000) {
        ws.terminate();
        continue;
      }
      if (ws.readyState === 1 && this.now() - ws.lastProbe > 2000) {
        ws.lastProbe = this.now();
        ws.ping();
      }
    }
    const expired = [];
    for (const p of this.players.values()) {
      if (p.socket && this.now() - p.lastSeen > 5000) {
        p.socket.terminate();
        continue;
      }
      if (!p.neutral && this.now() - p.lastInput > 1000) this.release(p);
      if (!p.socket && p.reserveUntil <= this.now()) {
        this.players.delete(p.id);
        this.connectionUpdates.forget(p.id);
        for (const reports of this.hostReports.values()) reports.forget(p.id);
        this.viewUpdates.forget(p.id);
        this.instrumentUpdates.forget(p.id);
        this.surfaceUpdates.forget(p.id);
        expired.push(p);
      }
    }
    if (expired.length) this.broadcast();
    if (this.now() > this.expires)
      for (const ws of this.sockets)
        this.error(ws, "room_expired", "The session ended.", true);
    for (const p of expired) this.notify("removed", { playerId: p.id, name: p.name, reason: "expired" });
  }
  async close() {
    this.closing = true;
    clearInterval(this.timer);
    this.instrumentUpdates.close();
    this.surfaceUpdates.close();
    this.connectionUpdates.close();
    this.viewUpdates.close();
    for (const queue of this.outputs.values()) queue.close();
    for (const reports of this.hostReports.values()) reports.close();
    this.outputs.clear(); this.hostReports.clear();
    this.server.removeListener("upgrade", this.upgrade);
    for (const p of this.players.values()) this.release(p);
    for (const socket of this.sockets) socket.terminate();
    await new Promise((resolve) => this.wss.close(resolve));
  }
}

// Mount the included browser controller without copying an application website.
export async function serveControllerAssets(req, res, { supportEmail, practice } = {}) {
  if (supportEmail !== undefined && (typeof supportEmail !== "string" || supportEmail.length > 254 || !/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/.test(supportEmail))) throw new TypeError("Invalid support email address");
  const { default: fs } = await import("node:fs/promises");
  const { default: path } = await import("node:path");
  const { fileURLToPath } = await import("node:url");
  let pathname;
  try {
    pathname = decodeURIComponent(
      new URL(req.url, "http://localhost").pathname,
    );
  } catch {
    res.writeHead(400);
    res.end("Invalid address.");
    return true;
  }
  if (pathname !== "/join" && !pathname.startsWith("/sdk/")) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    res.writeHead(405);
    res.end();
    return true;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const resource =
    pathname === "/join" ? "web/controller.html" : pathname.slice(5);
  try {
    const prefixes = ["web/", "src/", "assets/", "vendor/", "examples/games/"];
    if (
      !prefixes.some((prefix) => resource.startsWith(prefix)) ||
      resource
        .split("/")
        .some(
          (part) =>
            part.startsWith(".") || part.includes(String.fromCharCode(92)),
        )
    )
      throw new Error("Invalid asset");
    const real = await fs.realpath(path.join(root, resource));
    if (!real.startsWith(root + path.sep)) throw new Error("Invalid asset");
    const types = {
      ".html": "text/html; charset=utf-8",
      ".mjs": "text/javascript",
      ".js": "text/javascript",
      ".css": "text/css",
      ".json": "application/json",
      ".png": "image/png",
      ".webp": "image/webp",
      ".svg": "image/svg+xml",
      ".ttf": "font/ttf",
      ".wav": "audio/wav",
      ".wasm": "application/wasm",
    };
    res.writeHead(200, {
      "Content-Type": types[path.extname(real)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    });
    let body;
    if (req.method !== "HEAD") {
      body = await fs.readFile(real);
      if (resource === "web/controller.html" && practice === false) {
        body = body.toString().replace("</head>", '<meta name="controller-plus-practice" content="false"></head>');
      }
      if (resource === "web/controller.html" && supportEmail) {
        const escaped = supportEmail.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
        body = body.toString().replace("</head>", `<meta name="controller-plus-support" content="${escaped}"></head>`);
      }
    }
    res.end(body);
  } catch {
    res.writeHead(404);
    res.end("Not found.");
  }
  return true;
}
