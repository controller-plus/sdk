/* Controller+ for GameMaker: HTML5 bridge.
 *
 * The same function names, arguments and results as the desktop library
 * (controller_plus_gm.c), so one set of GML scripts runs on both. It uses the
 * browser's own WebSocket, so ws:// and wss:// follow the browser's rules: wss:// is
 * verified by the browser against the page's trust store and host name.
 *
 * Plain top-level functions on purpose: GameMaker loads extension JavaScript as a
 * classic script and calls its functions by name. Nothing here touches the
 * network except the one WebSocket the game opens, and the host token is never put
 * in an event, an error message or the console.
 */
var CPGM_VERSION = "0.1.0";
var CPGM_MAX_HOSTS = 4, CPGM_MAX_MESSAGE = 262144, CPGM_MAX_COMMAND = 16384, CPGM_MAX_QUEUE = 256, CPGM_MAX_PENDING = 128;
var CPGM_RETRY = 500, CPGM_HELLO_TIMEOUT = 5000, CPGM_SILENCE = 8000, CPGM_PING = 2000;
var cpgm_hosts = [], cpgm_global_error = "";

function cpgm_now() { return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now(); }
function cpgm_h(handle) { return (typeof handle === "number" && handle >= 1 && handle <= CPGM_MAX_HOSTS && Math.floor(handle) === handle) ? cpgm_hosts[handle - 1] || null : null; }
function cpgm_fatal_code(code) { return code === "unauthorized" || code === "invalid_resume" || code === "room_expired" || code === "version_mismatch"; }
function cpgm_text_ok(s, max) { return typeof s === "string" && s.length > 0 && s.length <= max && !/[\u0000-\u001f\u007f]/.test(s); }
function cpgm_feedback_id(s) { return typeof s === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(s); }
function cpgm_unit(v) { return typeof v === "number" && isFinite(v) && v >= 0 && v <= 1; }

function cpgm_push(h, event) {
    if (h.queue.length >= CPGM_MAX_QUEUE) {
        // Lost transitions cannot be guessed: drop the old queue and reconnect.
        h.queue.length = 0; cpgm_drop(h, "queue_overflow", "The game did not read events fast enough."); return;
    }
    h.queue.push(JSON.stringify(event));
}
function cpgm_seat_event(h, type, seat, resumed) {
    var e = { type: type, id: seat.id, name: seat.name, slot: seat.slot };
    if (resumed) e.resumed = true;
    cpgm_push(h, e);
}
function cpgm_claim(h, player) {
    var seat = h.seats.get(player.id);
    if (seat) return seat;
    var slot = 0; while (h.slots.has(slot)) slot++;
    if (h.seats.size >= 32) return null;
    h.slots.add(slot);
    seat = { id: player.id, name: player.name, slot: slot, connected: false, baseline: false, axes: [0, 0, 0, 0], buttons: new Array(16).fill(0), held: 0,
        pressed: new Array(16).fill(0), released: new Array(16).fill(0) };
    h.seats.set(player.id, seat); return seat;
}
function cpgm_apply_state(seat, axes, buttons) {
    var down = 0, i, bit;
    for (i = 0; i < 16; i++) if (buttons[i] >= 0.5) down |= (1 << i);
    for (i = 0; i < 4; i++) seat.axes[i] = axes[i];
    for (i = 0; i < 16; i++) seat.buttons[i] = buttons[i];
    for (i = 0; i < 16; i++) {
        bit = 1 << i;
        if (seat.baseline) continue;
        if ((down & bit) && !(seat.held & bit)) seat.pressed[i] = Math.min(4294967295, seat.pressed[i] + 1);
        if (!(down & bit) && (seat.held & bit)) seat.released[i] = Math.min(4294967295, seat.released[i] + 1);
    }
    seat.held = down; seat.baseline = false;
}
function cpgm_neutral(seat) { seat.baseline = false; cpgm_apply_state(seat, [0, 0, 0, 0], new Array(16).fill(0)); }

function cpgm_lose(h, emit) {
    var was = h.welcomed;
    if (h.socket) {
        var s = h.socket; h.socket = null; s.onopen = s.onmessage = s.onerror = s.onclose = null;
        try { s.close(); } catch (e) { /* already closed */ }
    }
    h.pending.length = 0; h.ready = false; h.welcomed = false; h.surface = h.viewResult = h.motion = false;
    if (was) {
        h.roster.forEach(function (p) { if (p.connected) { p.connected = false; var seat = h.seats.get(p.id); if (seat) { cpgm_neutral(seat); seat.connected = false; cpgm_seat_event(h, "leave", seat, false); } } });
        h.seats.forEach(function (seat) { cpgm_neutral(seat); seat.connected = false; });
        if (emit) cpgm_push(h, { type: "disconnected" });
    }
}
// Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of the wait is
// random: every game comes back, but not in the same instant.
function cpgm_retry_at(h) {
    var wait = Math.min(5000, CPGM_RETRY * Math.pow(1.5, Math.min(h.tries++, 10)));
    return cpgm_now() + wait * (0.5 + Math.random() / 2);
}
function cpgm_drop(h, code, detail) {
    cpgm_push(h, { type: "error", code: code, message: detail, fatal: false }); h.error = detail;
    cpgm_lose(h, true);
    if (!h.closing) { h.state = "wait"; h.retryAt = cpgm_retry_at(h); }
}
function cpgm_fail(h, code, detail) {
    cpgm_push(h, { type: "error", code: code, message: detail, fatal: true }); h.error = detail;
    cpgm_lose(h, true); h.state = "failed";
}
function cpgm_send(h, frame) {
    var text = typeof frame === "string" ? frame : JSON.stringify(frame);
    if (!h.socket || h.socket.readyState !== 1 || text.length > CPGM_MAX_COMMAND) return false;
    try { h.socket.send(text); return true; } catch (e) { cpgm_drop(h, "transport_error", "Could not write to the host."); return false; }
}
function cpgm_valid_roster(frame) {
    var room = frame && frame.room, list = room && room.players, ids = {};
    if (!Array.isArray(list) || list.length > 32) return null;
    var out = [];
    for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (!p || !cpgm_text_ok(p.id, 63) || typeof p.name !== "string" || p.name.length > 120 || typeof p.connected !== "boolean" || ids[p.id]) return null;
        ids[p.id] = 1; out.push({ id: p.id, name: p.name, connected: p.connected });
    }
    return out;
}
function cpgm_valid_vector(v, n, low, high) {
    if (!Array.isArray(v) || v.length !== n) return false;
    for (var i = 0; i < n; i++) if (typeof v[i] !== "number" || !isFinite(v[i]) || v[i] < low || v[i] > high) return false;
    return true;
}
function cpgm_sample(h, frame) {
    var id = frame.playerId, seat = h.seats.get(id), p = h.roster.get(id);
    if (!seat || !p || !p.connected) return;
    if (frame.type === "device-left") { cpgm_neutral(seat); return; }
    // recovered: a host refresh of held state. It restores the hold without counting a press.
    if (frame.recovered === true) seat.baseline = true;
    cpgm_apply_state(seat, frame.input.axes, frame.input.buttons);
}
function cpgm_roster(h, list) {
    var previous = h.roster, next = new Map(), i, old, p;
    for (i = 0; i < list.length; i++) next.set(list[i].id, list[i]);
    h.roster = next;
    previous.forEach(function (o) {
        var n = next.get(o.id), seat = h.seats.get(o.id);
        if (o.connected && (!n || !n.connected) && seat) { cpgm_neutral(seat); seat.connected = false; cpgm_seat_event(h, "leave", seat, false); }
        if (!n && seat) { h.slots.delete(seat.slot); h.seats.delete(o.id); cpgm_seat_event(h, "removed", seat, false); }
    });
    for (i = 0; i < list.length; i++) {
        p = list[i]; old = previous.get(p.id);
        if (!p.connected || (old && old.connected)) { if (h.seats.get(p.id)) h.seats.get(p.id).name = p.name; continue; }
        var seat = cpgm_claim(h, p); if (!seat) { cpgm_push(h, { type: "error", code: "too_many_players", message: "More than 32 seats are not supported.", fatal: false }); continue; }
        seat.name = p.name; cpgm_neutral(seat); seat.connected = true; seat.baseline = !!old;
        cpgm_seat_event(h, old ? "resumed" : "join", seat, !!old);
    }
    // A listed reserved seat that never connected still gets a stable slot.
    for (i = 0; i < list.length; i++) if (!list[i].connected) { var s2 = cpgm_claim(h, list[i]); if (s2) s2.name = list[i].name; }
}
function cpgm_message(h, raw) {
    var frame;
    if (typeof raw !== "string" || raw.length > CPGM_MAX_MESSAGE) { cpgm_fail(h, "protocol_error", "The host sent a message over 262,144 bytes or a binary frame."); return; }
    try { frame = JSON.parse(raw); } catch (e) { cpgm_fail(h, "protocol_error", "The host sent invalid JSON."); return; }
    if (!frame || typeof frame !== "object" || frame.v !== 1 || typeof frame.type !== "string") { cpgm_fail(h, "protocol_error", "The host sent an invalid frame."); return; }
    h.lastReceived = cpgm_now();
    var type = frame.type, i;
    if (type === "ping") { cpgm_send(h, typeof frame.at === "number" ? { v: 1, type: "pong", at: frame.at } : { v: 1, type: "pong" }); return; }
    if (type === "pong") return;
    if (type === "error") {
        var code = typeof frame.code === "string" ? frame.code.slice(0, 64) : "host_error", msg = typeof frame.message === "string" ? frame.message.slice(0, 160) : "The host reported an error.";
        if (cpgm_fatal_code(code)) cpgm_fail(h, code, msg); else cpgm_push(h, { type: "error", code: code, message: msg, fatal: false });
        return;
    }
    if (type === "welcome") {
        if (frame.role !== "host") { cpgm_fail(h, "protocol_error", "Expected host authority in the welcome."); return; }
        var features = Array.isArray(frame.features) ? frame.features : [];
        h.welcomed = true; h.tries = 0; h.surface = features.indexOf("surface-patch") >= 0; h.viewResult = features.indexOf("view-result") >= 0; h.motion = features.indexOf("motion-state") >= 0;
        cpgm_push(h, { type: "welcome" }); return;
    }
    if (!h.welcomed) { cpgm_fail(h, "protocol_error", "A host frame arrived before the welcome."); return; }
    if (type === "state") {
        var list = cpgm_valid_roster(frame);
        if (!list) { cpgm_fail(h, "protocol_error", "The host sent an invalid roster."); return; }
        cpgm_roster(h, list);
        if (!h.ready) {
            h.ready = true; cpgm_push(h, { type: "ready" });
            for (i = 0; i < h.pending.length; i++) cpgm_sample(h, h.pending[i]);
            h.pending.length = 0;
        }
        return;
    }
    if (type === "device-input" || type === "device-left") {
        if (!cpgm_text_ok(frame.playerId, 63) || (type === "device-input" && (!frame.input || !cpgm_valid_vector(frame.input.axes, 4, -1, 1) || !cpgm_valid_vector(frame.input.buttons, 16, 0, 1)))) { cpgm_drop(h, "protocol_error", "The host sent a malformed event."); return; }
        if (!h.ready) {
            if (h.pending.length >= CPGM_MAX_PENDING) { cpgm_drop(h, "queue_overflow", "Too many inputs before the first roster."); return; }
            h.pending.push(frame);
        } else cpgm_sample(h, frame);
        return;
    }
    if (type === "join-token" || type === "invitation") {
        var join = typeof frame.joinURL === "string" ? frame.joinURL.slice(0, 2048) : "";
        if (join) h.joinUrl = join;
        cpgm_push(h, { type: "invitation", joinURL: h.joinUrl }); return;
    }
    if (type === "player-event") {
        var p = h.roster.get(frame.playerId);
        if (!h.ready || !p || !p.connected || typeof frame.event !== "string" || frame.event.length > 48) return;
        var out = { type: "event", id: frame.playerId, name: frame.event, payload: frame.payload && typeof frame.payload === "object" ? frame.payload : {} };
        var pl = out.payload;
        if (frame.event === "feedback-result" && typeof pl.id === "string" && ["played", "fallback", "unavailable", "rate_limited"].indexOf(pl.status) >= 0 && cpgm_feedback_id(pl.id)) { out.receipt = pl.id; out.status = pl.status; }
        cpgm_push(h, out); return;
    }
    if (type === "view-result" && h.viewResult) { cpgm_push(h, { type: "view-result", id: frame.playerId, view: frame.id, status: frame.status }); }
}

function cpgm_connect(h) {
    var socket;
    try { socket = new WebSocket(h.endpoint); } catch (e) { h.error = "Could not open the WebSocket."; h.state = "wait"; h.retryAt = cpgm_retry_at(h); return; }
    h.socket = socket; h.state = "connecting"; h.openedAt = cpgm_now(); h.lastReceived = h.openedAt;
    socket.onopen = function () {
        if (h.socket !== socket) return;
        h.state = "open"; h.openedAt = h.lastReceived = h.lastPing = cpgm_now();
        cpgm_send(h, { v: 1, type: "hello", role: "host", room: h.room, token: h.token, features: ["input-time", "motion-state", "surface-patch", "view-result"] });
    };
    socket.onmessage = function (event) { if (h.socket === socket) cpgm_message(h, event.data); };
    socket.onerror = function () { if (h.socket === socket) h.error = "The WebSocket reported an error."; };
    socket.onclose = function () {
        if (h.socket !== socket) return;
        h.socket = null;
        if (h.state === "failed" || h.closing) return;
        if (h.welcomed) cpgm_drop(h, "closed", "The host connection ended.");
        else { h.state = "wait"; h.retryAt = cpgm_retry_at(h); if (!h.error) h.error = "The host refused the connection."; }
    };
}

function cpgm_version() { return CPGM_VERSION; }
function cpgm_create(endpoint, room, hostToken) {
    cpgm_global_error = "";
    if (!cpgm_text_ok(endpoint, 600) || !cpgm_text_ok(room, 120) || !cpgm_text_ok(hostToken, 500)) { cpgm_global_error = "Endpoint, room and host token are required."; return 0; }
    var url;
    try { url = new URL(endpoint); } catch (e) { cpgm_global_error = "The endpoint is not a valid URL."; return 0; }
    if ((url.protocol !== "ws:" && url.protocol !== "wss:") || url.username || url.password || url.hash) { cpgm_global_error = "The endpoint must be ws:// or wss:// with no credentials."; return 0; }
    var index = -1;
    for (var i = 0; i < CPGM_MAX_HOSTS; i++) if (!cpgm_hosts[i]) { index = i; break; }
    if (index < 0) { cpgm_global_error = "Too many host connections are open."; return 0; }
    cpgm_hosts[index] = { endpoint: url.href, room: room, token: hostToken, state: "wait", retryAt: 0, tries: 0, socket: null, ready: false, welcomed: false, closing: false, error: "",
        queue: [], pending: [], roster: new Map(), seats: new Map(), slots: new Set(), joinUrl: "", surface: false, viewResult: false, motion: false, lastReceived: 0, lastPing: 0, openedAt: 0 };
    return index + 1;
}
function cpgm_last_error(handle) { var h = cpgm_h(handle); return h ? h.error : cpgm_global_error; }
function cpgm_update(handle) {
    var h = cpgm_h(handle); if (!h) return -1;
    var now = cpgm_now();
    if (h.state === "wait" && !h.closing && now >= h.retryAt) cpgm_connect(h);
    else if (h.state === "connecting" && now - h.openedAt > 3000 + CPGM_HELLO_TIMEOUT) { h.error = "Connecting to the host timed out."; var s = h.socket; h.socket = null; if (s) { s.onopen = s.onmessage = s.onerror = s.onclose = null; try { s.close(); } catch (e) { /* ignore */ } } h.state = "wait"; h.retryAt = now + CPGM_RETRY; }
    else if (h.state === "open") {
        if (!h.welcomed && now - h.openedAt > CPGM_HELLO_TIMEOUT) cpgm_drop(h, "transport_error", "The host did not send a welcome.");
        else if (h.welcomed && now - h.lastReceived > CPGM_SILENCE) cpgm_drop(h, "transport_error", "The host stopped answering.");
        else if (h.welcomed && now - h.lastPing >= CPGM_PING) { h.lastPing = now; cpgm_send(h, { v: 1, type: "ping", at: Math.round(now) }); }
    }
    return h.queue.length;
}
// 0 closed, 1 connecting, 2 connected (no roster yet), 3 ready, -1 failed for good.
function cpgm_status(handle) { var h = cpgm_h(handle); if (!h) return 0; return h.state === "failed" ? -1 : h.ready ? 3 : h.welcomed ? 2 : 1; }
function cpgm_next_event(handle) { var h = cpgm_h(handle); return h && h.queue.length ? h.queue.shift() : ""; }
function cpgm_join_url(handle) { var h = cpgm_h(handle); return h ? h.joinUrl : ""; }
function cpgm_player_count(handle) { var h = cpgm_h(handle); return h ? h.seats.size : 0; }
function cpgm_player_at_slot(handle, slot) { var h = cpgm_h(handle), found = ""; if (!h) return ""; h.seats.forEach(function (s) { if (s.slot === slot) found = s.id; }); return found; }
function cpgm_seat(handle, id) { var h = cpgm_h(handle); return h && typeof id === "string" ? h.seats.get(id) || null : null; }
function cpgm_player_name(handle, id) { var s = cpgm_seat(handle, id); return s ? s.name : ""; }
function cpgm_player_slot(handle, id) { var s = cpgm_seat(handle, id); return s ? s.slot : -1; }
function cpgm_live(handle, id) { var s = cpgm_seat(handle, id), h = cpgm_h(handle); return s && s.connected && h.ready ? s : null; }
function cpgm_player_connected(handle, id) { return cpgm_live(handle, id) ? 1 : 0; }
function cpgm_axis(handle, id, index) { var s = cpgm_live(handle, id); return s && index >= 0 && index < 4 ? s.axes[index | 0] : 0; }
function cpgm_button_value(handle, id, button) { var s = cpgm_live(handle, id); return s && button >= 0 && button < 16 ? s.buttons[button | 0] : 0; }
function cpgm_button_held(handle, id, button) { var s = cpgm_live(handle, id); return s && button >= 0 && button < 16 && (s.held & (1 << (button | 0))) ? 1 : 0; }
function cpgm_pressed(handle, id, button) { var s = cpgm_seat(handle, id); if (!s || !(button >= 0 && button < 16)) return 0; var n = s.pressed[button | 0]; s.pressed[button | 0] = 0; return n; }
function cpgm_released(handle, id, button) { var s = cpgm_seat(handle, id); if (!s || !(button >= 0 && button < 16)) return 0; var n = s.released[button | 0]; s.released[button | 0] = 0; return n; }
function cpgm_clear_edges(handle, id) { var s = cpgm_seat(handle, id); if (!s) return 0; s.pressed.fill(0); s.released.fill(0); return 1; }

function cpgm_command(handle, id, command, payload, needSurface, needPlayer) {
    var h = cpgm_h(handle); if (!h || !h.ready || h.state !== "open") return 0;
    if (needPlayer) { var p = h.roster.get(id); if (!p || !p.connected) return 0; payload.playerId = id; }
    if (needSurface && !h.surface) return 0;
    return cpgm_send(h, { v: 1, type: "command", command: command, payload: payload }) ? 1 : 0;
}
// Feedback requests get an ID "gm-N". The return value is N (0 when nothing was sent).
var cpgm_feedback_counter = 0;
function cpgm_feedback(handle, id, payload) {
    payload.id = "gm-" + (cpgm_feedback_counter + 1);
    return cpgm_command(handle, id, "feedback", payload, false, true) ? ++cpgm_feedback_counter : 0;
}
function cpgm_cue(handle, id, cue, volume) {
    if (!cpgm_feedback_id(cue) || !cpgm_unit(volume)) return 0;
    return cpgm_feedback(handle, id, { mode: "cue", cue: cue, volume: volume });
}
// params is "low,high,milliseconds" as whole numbers: low and high in 0..1000, milliseconds in 0..5000.
function cpgm_rumble(handle, id, params) {
    var m = /^(\d{1,4}),(\d{1,4}),(\d{1,4})$/.exec(typeof params === "string" ? params : "");
    if (!m) return 0;
    var low = +m[1], high = +m[2], ms = +m[3];
    if (low > 1000 || high > 1000 || ms > 5000) return 0;
    return cpgm_feedback(handle, id, { mode: "rumble", low: low / 1000, high: high / 1000, durationMs: ms });
}
function cpgm_stop_feedback(handle, id, channel) {
    return cpgm_command(handle, id, "feedback", { mode: "stop", channel: channel === "sound" || channel === "vibration" ? channel : "all" }, false, true);
}
function cpgm_json_object(text) {
    if (typeof text !== "string" || !text.length || text.length > 15000) return null;
    try { var v = JSON.parse(text); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (e) { return null; }
}
function cpgm_set_view(handle, id, json) { var v = cpgm_json_object(json); return v && typeof v.kind === "string" ? cpgm_command(handle, id, "view", { view: v }, false, true) : 0; }
// The desktop library checks every surface field with the SDK C core; here the host does, and only the shape is checked.
function cpgm_patch_surface(handle, id, json) { var v = cpgm_json_object(json); return v && typeof v.surface === "string" && v.surface.length >= 1 && v.surface.length <= 60 ? cpgm_command(handle, id, "surface-patch", { patch: v }, true, true) : 0; }
function cpgm_instruments(handle, id, json) { var v = cpgm_json_object(json); return v ? cpgm_command(handle, id, "instruments", { patch: v }, false, true) : 0; }
function cpgm_publish(handle, json) { var v = cpgm_json_object(json); return v ? cpgm_command(handle, "", "state", { state: v }, false, false) : 0; }
function cpgm_remove(handle, id) { return cpgm_seat(handle, id) ? cpgm_command(handle, id, "remove", { playerId: id }, false, false) : 0; }
function cpgm_supports(handle, feature) { var h = cpgm_h(handle); return h && ((feature === "surface-patch" && h.surface) || (feature === "view-result" && h.viewResult) || (feature === "motion-state" && h.motion)) ? 1 : 0; }
function cpgm_close(handle) {
    var h = cpgm_h(handle); if (!h) return 0;
    h.closing = true;
    if (h.socket && h.socket.readyState === 1) { try { h.socket.close(1000); } catch (e) { /* ignore */ } }
    cpgm_lose(h, false); cpgm_hosts[handle - 1] = null; return 1;
}
/* Credentials come from window.cpgm_launch, which tools/launch.mjs writes into the page it serves, or
 * for a page you host yourself from the address fragment, for example
 * index.html#endpoint=ws%3A%2F%2F127.0.0.1%3A49080%2Fws&room=...&token=...
 * Both are removed after the first read (the global is deleted, the fragment is dropped from the address bar). The launcher's
 * page never has a credential in its address, so none can appear in history or in a message quoting it. */
var cpgm_fragment = null;
function cpgm_credential(name) {
    var keys = { CONTROLLER_PLUS_ENDPOINT: "endpoint", CONTROLLER_PLUS_ROOM: "room", CONTROLLER_PLUS_HOST_TOKEN: "token", CONTROLLER_PLUS_ORIGIN: "origin" };
    if (!Object.prototype.hasOwnProperty.call(keys, name)) return "";
    if (cpgm_fragment === null) {
        cpgm_fragment = {};
        try {
            var launch = typeof window !== "undefined" ? window.cpgm_launch : null;
            if (launch && typeof launch === "object") {
                ["endpoint", "room", "token", "origin"].forEach(function (key) { if (typeof launch[key] === "string") cpgm_fragment[key] = launch[key]; });
                try { delete window.cpgm_launch; } catch (e) { window.cpgm_launch = undefined; }
            }
            var params = new URLSearchParams((location.hash || "").replace(/^#/, ""));
            params.forEach(function (value, key) { if (!(key in cpgm_fragment)) cpgm_fragment[key] = value; });
            if (location.hash && history && history.replaceState) history.replaceState(null, "", location.pathname + location.search);
        } catch (e) { /* not in a browser */ }
    }
    return cpgm_fragment[keys[name]] || "";
}
