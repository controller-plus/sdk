import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import jsQR from "jsqr";
import { PNG } from "pngjs";
import { Session } from "../../../src/client.mjs";
import { NEUTRAL } from "../../../src/controls.mjs";
import { frameKind, KIND } from "../../../src/wire.mjs";
import { waitFor } from "../../../testing/index.mjs";
import { startHost } from "../sample/host.mjs";
import { builtAddon } from "./harness/build-once.mjs";
import { startRuntime } from "./harness/runtime-host.mjs";

const sheet = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../sample/event-sheet.mjs");
const held = (...i) => { const s = NEUTRAL(); for (const n of i) s.buttons[n] = 1; return s; };

async function phone(joinURL, name, { resume, log } = {}) {
  const session = Session.fromQR(joinURL, { name, resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
  const seen = { views: [], feedback: [] };
  session.on("view", (f) => seen.views.push(f));
  session.on("feedback", (f) => { seen.feedback.push(f); if (f.id) session.event("feedback-result", { id: f.id, status: "unavailable" }); });
  await session.connect();
  return { session, seen };
}

// Same scenario in both runtime modes: a real ControllerHost, the built add-on runtime, two Session phones.
for (const [mode, port] of [["main", 49071], ["worker", 49072]]) {
  test(`${mode} mode: real host, built add-on, two phones`, { timeout: 60000 }, async (t) => {
    const { stage } = builtAddon();
    const app = await startHost({ port });
    const rt = await startRuntime({ mode, stage, sheet });
    const phones = [];
    t.after(async () => { for (const p of phones) p.session.close(); await rt.call("act", "CloseRoom"); await rt.stop(); await app.close(); });
    const exp = (name, ...a) => rt.call("exp", name, ...a);
    const vars = () => rt.vars();

    assert.equal(await exp("Status"), "idle");
    assert.equal(await rt.hasPageHide(), true, "the runtime listens for the page closing");

    // Entry: credentials come from the host at run time.
    await rt.call("act", "OpenLocalRoomFromURL", `http://127.0.0.1:${port}/host-credentials`);
    assert.equal(await exp("Status"), "open", await exp("LastError"));
    assert.deepEqual((await vars()).errors, []);
    assert.equal(await rt.call("cnd", "IsRoomOpen"), true);
    const credentials = app.host.credentials();
    assert.equal(await exp("JoinURL"), credentials.joinURL);
    assert.equal(await exp("RoomCode"), credentials.room);
    assert.ok((await vars()).events.includes("ready code"));

    // QR: the PNG a Sprite loads decodes back to the join link; the module grid agrees with the SVG.
    const png = await exp("QRDataURL", 8);
    assert.match(png, /^data:image\/png;base64,/);
    const image = PNG.sync.read(Buffer.from(png.split(",")[1], "base64"));
    const decoded = jsQR(new Uint8ClampedArray(image.data), image.width, image.height);
    assert.equal(decoded?.data, credentials.joinURL);
    const size = await exp("QRSize");
    assert.equal((image.width / 8) - 8, size);
    assert.equal(await exp("QRModule", 0, 0), 1, "finder pattern corner");
    assert.match(await exp("QRSVG"), /^<svg /);

    // Overlay on the page side (works from the worker through the DOM messaging).
    await rt.call("act", "ShowQROverlay", 260);
    assert.equal(rt.dom.overlays().length, 1);
    await rt.call("act", "HideQROverlay");
    assert.equal(rt.dom.overlays().length, 0);

    // Two phones join, a moment after the room opened (the first 0.6 s is the host's replay window).
    await new Promise((r) => setTimeout(r, 700));
    const ada = await phone(credentials.joinURL, "Ada"), bo = await phone(credentials.joinURL, "Bo");
    phones.push(ada, bo);
    const [a, b] = [ada.session.playerId, bo.session.playerId];
    await waitFor(async () => Object.keys((await vars()).dots).length === 2, { timeoutMs: 10000 });
    assert.equal(await exp("PlayerCount"), 2);
    assert.equal(await exp("PlayerIDAt", 0), a);
    assert.equal(await exp("PlayerName", b), "Bo");
    await waitFor(() => ada.seen.views.length && bo.seen.views.length);
    assert.equal(ada.seen.views.at(-1).view.kind, "gamepad");

    // Per-player action: only Ada's phone presses primary and face.east.
    ada.session.input(held(0, 1), true);
    await waitFor(async () => (await vars()).presses === 1 && (await vars()).east === 1);
    assert.equal((await vars()).dots[a].score, 1);
    assert.equal((await vars()).dots[b].score, 0);
    assert.equal(await exp("Button", a, 0), 1);
    assert.equal(await exp("Button", b, 0), 0);
    assert.equal(await rt.call("cnd", "IsButtonHeld", a, 0), true);
    assert.equal(await rt.call("cnd", "IsButtonHeld", b, 0), false);
    await waitFor(() => ada.seen.feedback.some((f) => f.mode === "cue") && ada.seen.feedback.some((f) => f.mode === "rumble"));
    assert.equal(bo.seen.feedback.length, 0, "feedback goes to the player who pressed");

    // Axes: Bo moves right and down, Ada not at all.
    ada.session.input(NEUTRAL(), true);
    await waitFor(async () => (await vars()).releases === 1);
    const before = structuredClone((await vars()).dots);
    bo.session.input({ ...NEUTRAL(), axes: [1, 0.5, 0, 0] }, true);
    await waitFor(async () => (await exp("MoveX", b)) > 0.9);
    await rt.tick(0.1);
    const after = (await vars()).dots;
    assert.ok(after[b].x > before[b].x + 15 && after[b].y > before[b].y + 5);
    assert.equal(after[a].x, before[a].x);
    bo.session.input(NEUTRAL(), true);
    await waitFor(async () => (await exp("MoveX", b)) === 0);

    // Private choices (view) and the player's answer.
    await rt.call("act", "ShowChoices", b, "Pick", "Which door?", "Left|Right");
    // A capable phone receives the choices as a surface whose id starts with choices/.
    await waitFor(() => bo.seen.views.at(-1)?.view?.surface?.id?.startsWith("choices/"),
      { message: JSON.stringify([await exp("LastError"), bo.seen.views.at(-1)]).slice(0, 600) });
    assert.equal(ada.seen.views.at(-1)?.view?.kind, "gamepad", "other phones keep their controls");
    bo.session.event("choice", { target: "c2" });
    await waitFor(async () => (await vars()).choices.length === 1);
    assert.deepEqual((await vars()).choices[0], [b, "c2"]);

    // Loss: Ada holds a button and drops. Her control is released, neutral, and she resumes on the same seat.
    ada.session.input(held(0), true);
    await waitFor(async () => (await vars()).presses === 2);
    const releasesBefore = (await vars()).releases, resume = ada.session.resume;
    ada.session.close();
    await waitFor(async () => (await vars()).events.includes("left " + a));
    assert.equal((await vars()).releases, releasesBefore + 1, "a dropped phone releases what it held");
    assert.equal(await exp("PlayerConnected", a), 0);
    assert.equal(await exp("Button", a, 0), 0);
    assert.equal(await rt.call("cnd", "IsPlayerConnected", a), false);
    const back = await phone(credentials.joinURL, "Ada", { resume });
    phones.push(back);
    assert.equal(back.session.playerId, a, "same stable player ID");
    await waitFor(async () => (await vars()).events.includes("resumed " + a));
    assert.equal((await vars()).dots[a].score, 2, "score kept");
    assert.equal(Object.keys((await vars()).dots).length, 2);

    // Recovered held state is not a new press. Capture Ada's real input frame, let the host release it
    // after a second of silence, then deliver the same frame again.
    const sent = [];
    const send = back.session.socket.send.bind(back.session.socket);
    back.session.socket.send = (data, ...rest) => { sent.push(data); return send(data, ...rest); };
    back.session.input(held(0), true);
    await waitFor(async () => (await vars()).presses === 3);
    back.session.pacer.stop(); // the phone goes quiet but keeps its finger down
    const frame = sent.filter((d) => typeof d !== "string" && frameKind(d) === KIND.INPUT).at(-1);
    assert.ok(frame, "captured the phone's real compact input frame");
    await waitFor(async () => (await vars()).releases === releasesBefore + 2, { timeoutMs: 5000, message: "host releases the stale input" });
    send(frame);
    await waitFor(async () => (await exp("Button", a, 0)) === 1, { timeoutMs: 5000 });
    await new Promise((r) => setTimeout(r, 150));
    assert.equal((await vars()).presses, 3, "no phantom press when held input is recovered");
    back.session.pacer.stop();
    back.session.input(NEUTRAL(), true);
    await waitFor(async () => (await exp("Button", a, 0)) === 0);
    assert.equal((await vars()).presses, 3);
    back.session.input(held(0), true);
    await waitFor(async () => (await vars()).presses === 4, { message: "a genuine new press still counts" });
    back.session.input(NEUTRAL(), true);

    // Removal and a fresh invitation.
    const link = await exp("JoinURL");
    bo.session.close();
    await waitFor(async () => (await exp("PlayerConnected", b)) === 0);
    await rt.call("act", "RemovePlayer", b);
    await waitFor(async () => !(b in (await vars()).dots));
    assert.equal(await exp("PlayerCount"), 1);
    await waitFor(async () => (await exp("JoinURL")) !== link && (await vars()).events.includes("invitation"));
    assert.equal(await exp("JoinURL"), app.host.credentials().joinURL);

    // Page closing ends the room and releases everything.
    rt.dom.firePageHide();
    await waitFor(async () => (await exp("Status")) === "closed");
    assert.equal(await rt.call("cnd", "IsRoomOpen"), false);
    assert.equal(await exp("PlayerCount"), 0);

    // Privacy: no phone frame carried the host token.
    const token = app.host.credentials().hostToken;
    for (const p of phones) assert.ok(!JSON.stringify(p.seen).includes(token));
    assert.ok(!(await exp("LastError")).includes(token));
  });
}
