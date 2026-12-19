// Controller+ bridge for the Construct 3 plugin.
//
// This file has no Construct or DOM dependency. It runs unchanged on Construct's main thread, in its
// runtime Web Worker and in Node (the tests). It only needs `WebSocket` and `fetch`, which both browser
// contexts provide. The SDK modules come in through `sdk`, so a build can ship a pinned copy.
//
// Host credentials stay in this closure and in the SDK session. No expression or error message returns them.

import { evaluateActions } from "./sdk/actions.js";
import { qrMatrix, qrSVG, qrPNGDataURL } from "./qrimage.js";

export const BUTTONS = ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right",
  "trigger.left", "trigger.right", "menu.select", "menu.start", "stick.left.press", "stick.right.press",
  "dpad.up", "dpad.down", "dpad.left", "dpad.right"];
export const AXES = ["stick.left.x", "stick.left.y", "stick.right.x", "stick.right.y"];
// Boolean actions of the SDK's DEFAULT_BINDINGS, in the order the Construct combo lists them.
export const ACTIONS = ["primary", "secondary", "extra", "special", "pause", "back", "leftTrigger", "rightTrigger"];
export const PRESS_AT = 0.5;
const REPLAY_WINDOW_MS = 600;
const MAX_CREDENTIAL_BYTES = 4096;
const LOOPBACK = new Set(["127.0.0.1", "[::1]", "localhost"]);
const neutral = () => ({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) });
const text = (value, max) => String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").slice(0, max);

function parseURL(value, protocols, what) {
  let url;
  try { url = new URL(String(value)); } catch { throw new Error(`${what} is not a valid address.`); }
  if (!protocols.includes(url.protocol) || url.username || url.password) throw new Error(`${what} must be ${protocols.join(" or ")} without a login.`);
  return url;
}

/** Throws a plain error for credentials a local host could not have issued. */
export function validateCredentials(value) {
  if (!value || typeof value !== "object") throw new Error("Host credentials must be an object.");
  const { endpoint, room, hostToken, joinURL } = value;
  const url = parseURL(endpoint, ["ws:", "wss:"], "The host endpoint");
  if (url.protocol === "ws:" && !LOOPBACK.has(url.hostname)) throw new Error("Use wss:// for a host that is not on this computer.");
  if (typeof room !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(room)) throw new Error("The room code is not valid.");
  if (typeof hostToken !== "string" || !/^[A-Za-z0-9_.~-]{16,256}$/.test(hostToken)) throw new Error("The host token is not valid.");
  parseURL(joinURL, ["http:", "https:"], "The join link");
  return { endpoint: url.href, room, hostToken, joinURL };
}

export class ControllerPlusBridge {
  #sdk; #WebSocket; #fetch; #emit; #room = null; #token = ""; #generation = 0;
  #players = new Map(); #order = []; #views = new Map(); #defaultView = null; #offs = [];
  #qr = null; #qrFor = ""; #lastError = ""; #status = "idle"; #online = true; #replayUntil = 0; #raw = new Map();

  constructor({ sdk, WebSocketImpl = globalThis.WebSocket, fetchImpl = globalThis.fetch?.bind(globalThis), emit = () => {} } = {}) {
    this.#sdk = sdk; this.#WebSocket = WebSocketImpl; this.#fetch = fetchImpl; this.#emit = emit;
  }

  get status() { return this.#status; }
  get lastError() { return this.#lastError; }
  get roomCode() { return this.#room?.code ?? this.#room?.room ?? ""; }
  get joinCode() { return this.#room?.joinCode ?? ""; }
  get joinURL() { return this.#room?.joinURL ?? ""; }
  get online() { return this.#online && this.#status === "open"; }
  get playerIds() { return this.#order.filter((id) => this.#players.has(id)); }
  player(id) { return this.#players.get(String(id)) ?? null; }

  // Opening ---------------------------------------------------------------------------------------------

  /** A room on the hosted Controller+ relay. The host token never leaves the SDK session. */
  async openHosted({ gameId, gameName, maxPlayers = 8, relay = "" } = {}) {
    this.#begin();
    try {
      const options = { game: { id: text(gameId, 48) || "construct-game", name: text(gameName, 80) || "Construct game" },
        maxPlayers: Math.min(16, Math.max(1, Math.trunc(maxPlayers) || 8)), peer: false, localControllers: false,
        WebSocketImpl: this.#WebSocket, fetchImpl: this.#fetch };
      if (relay) options.relay = parseURL(relay, ["https:", "http:"], "The relay").origin;
      await this.#attach(await this.#sdk.createRoom(options));
    } catch (error) { this.#fail(error); throw this.#safe(error); }
  }

  /** A room on your own Node `ControllerHost`: pass its `credentials()` (see the sample server). */
  async openLocal(credentials) {
    this.#begin();
    try {
      const c = validateCredentials(credentials);
      this.#token = c.hostToken;
      const room = new this.#sdk.RelayRoom({ room: c.room, endpoint: c.endpoint, hostToken: c.hostToken, joinURL: c.joinURL },
        this.#WebSocket, { peer: false, localControllers: false });
      try { await room.session.connect(); } catch (error) { try { room.close(); } catch {} throw error; }
      await this.#attach(room);
    } catch (error) { this.#fail(error); throw this.#safe(error); }
  }

  /** Reads the credentials from the game's own host on this computer, then opens the room. */
  async openLocalFromURL(address) {
    let credentials;
    try {
      const url = parseURL(address, ["http:", "https:"], "The credentials address");
      if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) throw new Error("Host credentials only travel over http:// on this computer. Use https:// otherwise.");
      const response = await this.#fetch(url.href, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
      if (!response.ok) throw new Error("The host did not give out credentials (" + response.status + ").");
      const raw = await response.text();
      if (raw.length > MAX_CREDENTIAL_BYTES) throw new Error("The host credentials are too large.");
      credentials = JSON.parse(raw);
    } catch (error) { this.#begin(); this.#fail(error); throw this.#safe(error); }
    return this.openLocal(credentials);
  }

  #begin() {
    this.close();
    this.#status = "opening"; this.#lastError = ""; this.#generation++;
  }

  async #attach(room) {
    const generation = this.#generation;
    if (generation !== this.#generation || this.#status !== "opening") { try { room.close(); } catch {} return; }
    this.#room = room; this.#online = true; this.#expectReplay();
    const on = (target, type, fn) => { const off = target.on(type, (payload) => this.#guard(() => fn(payload ?? {}))); this.#offs.push(typeof off === "function" ? off : () => {}); };
    on(room, "join", (e) => this.#join(e));
    // RelayRoom's JSON path does not pass the host's `recovered` flag on. The raw frame does, and it is handled
    // right after RelayRoom's own listener in the same dispatch, so the input is applied one microtask later.
    on(room.session, "device-input", (f) => { if (f.playerId !== undefined) this.#raw.set(String(f.playerId), f.recovered === true); });
    on(room, "input", (e) => queueMicrotask(() => this.#guard(() => this.#input(e))));
    on(room, "leave", (e) => this.#gone(e.playerId, "left"));
    on(room, "disconnect", (e) => this.#gone(e.playerId, "left"));
    on(room, "removed", (e) => this.#removed(e));
    on(room, "event", (e) => this.#playerEvent(e));
    on(room, "feedback-result", (e) => this.#emit("feedback-result", { playerId: e.playerId, id: e.id, status: e.status }));
    on(room, "player-connection", (e) => { const p = this.#players.get(e.playerId); if (p) p.connection = e.connection ?? p.connection; });
    on(room, "error", (e) => this.#problem(e?.message || "The host reported an error."));
    on(room.session, "join-token", (f) => { if (typeof f.joinURL === "string") { room.joinURL = f.joinURL; this.#qr = null; this.#emit("invitation", { joinURL: f.joinURL }); } });
    on(room.session, "disconnected", () => this.#lost());
    on(room.session, "state", () => this.#found(room));
    this.#status = "open";
    for (const remote of room.players?.values?.() ?? []) if (remote.connected) this.#join({ playerId: remote.id, name: remote.name, resumed: false });
    this.#emit("ready", {});
  }

  // Players ---------------------------------------------------------------------------------------------

  #record(id, name) {
    let p = this.#players.get(id);
    if (!p) {
      p = { id, name: text(name, 24) || id, connected: false, input: neutral(), buttons: new Set(), actions: new Set(), quiet: new Set(), baseline: false, connection: null };
      this.#players.set(id, p); this.#order.push(id);
    } else if (name) p.name = text(name, 24) || p.name;
    return p;
  }

  // When the game connects to a host, or gets its connection back, the host replays every seated phone's
  // current input at once, held buttons included. That replay is a state, not a press, so seats that show up
  // in this short window start from it. A new phone that joins and presses within the window loses that one
  // press; nobody scans a code that fast.
  #expectReplay() { this.#replayUntil = Date.now() + REPLAY_WINDOW_MS; }

  #join({ playerId, name, resumed }) {
    const id = String(playerId);
    if (this.#players.get(id)?.connected) return; // the same seat announced twice
    const p = this.#record(id, name);
    this.#settle(p);
    p.connected = true;
    p.baseline = Date.now() < this.#replayUntil;
    this.#emit(resumed ? "resumed" : "joined", { playerId: p.id, name: p.name, resumed: !!resumed });
    const view = this.#views.get(p.id) ?? (resumed ? null : this.#defaultView);
    if (view) this.#send(() => this.#room.view(p.id, view));
  }

  #input({ playerId, input, recovered }) {
    const raw = this.#raw.get(String(playerId)) === true;
    this.#raw.delete(String(playerId));
    const p = this.#players.get(String(playerId));
    if (!p || !p.connected || !input) return;
    recovered = recovered === true || raw;
    const down = new Set(), act = new Set();
    input.buttons.forEach((v, i) => { if (v >= PRESS_AT) down.add(i); });
    const values = evaluateActions(input);
    ACTIONS.forEach((name, i) => { const v = values[name]; if (v === true || (typeof v === "number" && v >= PRESS_AT)) act.add(i); });
    // A recovered input repeats a state the host had already released after silence. Treat what is held
    // now as already pressed, so only a real new press produces an event.
    const silent = recovered === true || p.baseline;
    p.baseline = false;
    p.input = { axes: input.axes.slice(0, 4), buttons: input.buttons.slice(0, 16) };
    this.#diff(p, "buttons", "button", down, silent);
    this.#diff(p, "actions", "action", act, silent);
  }

  #diff(p, key, kind, now, silent) {
    const before = p[key];
    for (const i of [...before]) {
      if (now.has(i)) continue;
      before.delete(i);
      // A press that was never announced has no release to announce either.
      if (!p.quiet.delete(kind + i)) this.#emit("released", { playerId: p.id, kind, index: i });
    }
    for (const i of now) {
      if (before.has(i)) continue;
      before.add(i);
      if (silent) p.quiet.add(kind + i);
      else this.#emit("pressed", { playerId: p.id, kind, index: i });
    }
  }

  /** Neutral input and a release for every held control. */
  #settle(p) {
    for (const i of [...p.buttons]) if (!p.quiet.has("button" + i)) this.#emit("released", { playerId: p.id, kind: "button", index: i });
    for (const i of [...p.actions]) if (!p.quiet.has("action" + i)) this.#emit("released", { playerId: p.id, kind: "action", index: i });
    p.buttons.clear(); p.actions.clear(); p.quiet.clear(); p.input = neutral();
  }

  #gone(id, type) {
    const p = this.#players.get(String(id));
    if (!p || !p.connected) return;
    this.#settle(p); p.connected = false;
    this.#emit(type, { playerId: p.id, name: p.name });
  }

  #removed({ playerId, reason }) {
    const id = String(playerId), p = this.#players.get(id);
    if (!p) return;
    this.#gone(id, "left");
    this.#players.delete(id); this.#views.delete(id);
    this.#order = this.#order.filter((x) => x !== id);
    this.#emit("removed", { playerId: id, name: p.name, reason });
  }

  #playerEvent({ playerId, event, payload }) {
    if (!this.#players.get(String(playerId))?.connected) return;
    const body = payload && typeof payload === "object" ? payload : {};
    this.#emit("player-event", { playerId: String(playerId), event: text(event, 48), target: text(body.target, 64) });
  }

  #lost() {
    if (this.#status !== "open" || !this.#online) return;
    this.#online = false;
    for (const p of this.#players.values()) this.#gone(p.id, "left");
    this.#emit("connection-lost", {});
  }

  #found(room) {
    if (this.#status !== "open" || this.#online) return;
    this.#online = true; this.#expectReplay();
    // A resumed seat arrives as a join; players that did not return stay away.
    for (const remote of room.players?.values?.() ?? []) {
      const p = this.#players.get(remote.id);
      if (p && !p.connected && remote.connected) this.#join({ playerId: remote.id, name: remote.name, resumed: true });
    }
    this.#emit("connection-restored", {});
  }

  // Output ----------------------------------------------------------------------------------------------

  #targets(playerId) {
    const id = String(playerId ?? "");
    if (id === "") return this.playerIds.filter((x) => this.#players.get(x).connected);
    return this.#players.get(id)?.connected ? [id] : [];
  }

  #send(fn) {
    try { return !!fn(); } catch (error) { this.#problem(error.message); return false; }
  }

  /** `view` is a plain SDK private view. An empty player id means every connected player. */
  setView(playerId, view) {
    if (!this.#room) return false;
    const ids = this.#targets(playerId);
    if (String(playerId ?? "") === "") this.#defaultView = view;
    let ok = true;
    for (const id of ids) { this.#views.set(id, view); ok = this.#send(() => this.#room.view(id, view)) && ok; }
    return ok;
  }

  gamepad(playerId, title, hint) {
    return this.setView(playerId, { kind: "gamepad", title: text(title, 48), hint: text(hint, 80), completeControls: true });
  }

  message(playerId, title, body, sub = "") {
    const view = { kind: "waiting", title: text(title, 48), text: text(body, 200) };
    if (sub) view.sub = text(sub, 80);
    return this.setView(playerId, view);
  }

  choices(playerId, title, body, labels) {
    const list = String(labels ?? "").split("|").map((s) => text(s.trim(), 40)).filter(Boolean).slice(0, 12);
    if (!list.length) { this.#problem("Give at least one choice, separated by |."); return false; }
    return this.setView(playerId, { kind: "choices", title: text(title, 48), text: text(body, 200),
      choices: list.map((label, i) => ({ id: "c" + (i + 1), label })) });
  }

  cue(playerId, cue, volume = 1) {
    if (!this.#room) return false;
    let ok = false;
    for (const id of this.#targets(playerId)) ok = this.#send(() => this.#room.feedback(id, text(cue, 64), { volume: Math.min(1, Math.max(0, Number(volume) || 0)) })) || ok;
    return ok;
  }

  rumble(playerId, low, high, durationMs) {
    if (!this.#room) return false;
    let ok = false;
    const options = { low: Math.min(1, Math.max(0, +low || 0)), high: Math.min(1, Math.max(0, +high || 0)), durationMs: Math.min(5000, Math.max(0, Math.trunc(+durationMs) || 0)) };
    for (const id of this.#targets(playerId)) ok = this.#send(() => this.#room.rumble(id, options)) || ok;
    return ok;
  }

  stopFeedback(playerId) {
    if (!this.#room) return false;
    for (const id of this.#targets(playerId)) this.#send(() => this.#room.stopFeedback(id));
    return true;
  }

  remove(playerId) {
    if (!this.#room || !this.#players.has(String(playerId))) return false;
    return this.#send(() => { this.#room.remove(String(playerId)); return true; });
  }

  // Invitation images -----------------------------------------------------------------------------------

  #matrix() {
    if (!this.joinURL) return null;
    if (this.#qrFor !== this.joinURL || !this.#qr) { this.#qr = qrMatrix(this.joinURL); this.#qrFor = this.joinURL; }
    return this.#qr;
  }
  get qrSize() { return this.#matrix()?.size ?? 0; }
  qrModule(x, y) { const m = this.#matrix(); return m && x >= 0 && y >= 0 && x < m.size && y < m.size ? m.data[y * m.size + x] : 0; }
  get qrSVG() { const m = this.#matrix(); return m ? qrSVG(m) : ""; }
  qrPNG(scale = 8) { const m = this.#matrix(); return m ? qrPNGDataURL(m, scale) : ""; }

  // Shutdown --------------------------------------------------------------------------------------------

  /** Ends the room (it frees its relay seat or host session) and forgets every player. */
  close() {
    const room = this.#room; this.#room = null;
    for (const off of this.#offs.splice(0)) try { off(); } catch {}
    for (const p of this.#players.values()) if (p.connected) this.#settle(p);
    this.#players.clear(); this.#order = []; this.#views.clear(); this.#defaultView = null;
    this.#qr = null; this.#token = ""; this.#raw.clear();
    const was = this.#status;
    this.#status = "closed"; this.#generation++;
    if (room) try { room.close(); } catch {}
    if (was !== "idle" && was !== "closed") this.#emit("closed", {});
  }

  // Errors ----------------------------------------------------------------------------------------------

  #guard(fn) { try { fn(); } catch (error) { this.#problem(error?.message || String(error)); } }
  #safe(error) {
    let message = String(error?.message || error || "Unknown error");
    if (this.#token) message = message.split(this.#token).join("[host token]");
    return Object.assign(new Error(message.slice(0, 300)), { code: error?.code });
  }
  #problem(message) { this.#lastError = this.#safe(new Error(message)).message; this.#emit("error", { message: this.#lastError }); }
  #fail(error) { this.#status = "error"; this.#lastError = this.#safe(error).message; this.#emit("error", { message: this.#lastError }); }
}
