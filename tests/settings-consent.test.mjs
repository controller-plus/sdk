import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSettingsConsent, settingsPeer, originLine, connectionHost, gameLabel } from "../web/settings-consent.mjs";

const PEER = settingsPeer("ws://192.168.1.20:47123/ws?token=secret#frag", "ROOM1");

test("a game that is not a computer can never change saved settings", () => {
  const consent = createSettingsConsent();
  assert.deepEqual(consent.begin(PEER, { canAsk: false }), { allowed: false, needsConsent: false });
  assert.equal(consent.receive({ "game-sounds": "off", "game-rumble": "off" }), null);
  assert.equal(consent.allow(), null);
  assert.equal(consent.allowed, false);
});

test("a computer's welcome alone is not consent: settings wait for a local Allow", () => {
  const consent = createSettingsConsent();
  assert.deepEqual(consent.begin(PEER, { canAsk: true }), { allowed: false, needsConsent: true });
  assert.equal(consent.receive({ "button-sound": "off" }), null);
  assert.equal(consent.receive({ "game-sounds": "off" }), null);
  assert.deepEqual(consent.allow(), { "button-sound": "off", "game-sounds": "off" });
  assert.equal(consent.allowed, true);
  assert.deepEqual(consent.receive({ effects: "on" }), { effects: "on" });
});

test("Not now drops held settings and ends the request for that connection", () => {
  const consent = createSettingsConsent();
  consent.begin(PEER, { canAsk: true });
  consent.receive({ "game-rumble": "off" });
  consent.deny();
  assert.equal(consent.allowed, false);
  assert.equal(consent.needsConsent, false);
  assert.equal(consent.receive({ effects: "off" }), null);
  assert.equal(consent.allow(), null, "a late Allow cannot revive held or new settings after Not now");
  assert.equal(consent.allowed, false);
});

test("permission is session only: the same address and room ask again on every new connection", () => {
  const consent = createSettingsConsent();
  consent.begin(PEER, { canAsk: true }); consent.allow();
  assert.equal(consent.allowed, true);
  // A re-welcome on the same address and room (a reconnect or a replacement host) starts over.
  assert.deepEqual(consent.begin(PEER, { canAsk: true }), { allowed: false, needsConsent: true });
  consent.allow();
  consent.end();
  assert.equal(consent.allowed, false);
  assert.equal(consent.peer, null);
  assert.equal(consent.begin(PEER, { canAsk: true }).allowed, false);
  // Relay rooms are no different.
  const relay = settingsPeer("wss://relay.example.test/ws", "AB12");
  consent.begin(relay, { canAsk: true }); consent.allow(); consent.end();
  assert.equal(createSettingsConsent().begin(relay, { canAsk: true }).allowed, false);
  // Settings held for one connection never reach the next.
  consent.begin(PEER, { canAsk: true });
  consent.receive({ "game-sounds": "off" });
  consent.begin(PEER, { canAsk: true });
  assert.equal(consent.allow(), null);
  // An allowed connection cannot carry authority into one that may not ask.
  consent.begin(PEER, { canAsk: true }); consent.allow();
  assert.equal(consent.begin(PEER, { canAsk: false }).allowed, false);
});

test("the consent module keeps nothing in storage", () => {
  const source = readFileSync(new URL("../web/settings-consent.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|STORE_KEY|write\(/);
  assert.match(source, /^[\x00-\x7f·]*$/, "source stays plain ASCII (plus the separator dot) so no hidden characters can slip in");
});

test("the origin line leads with the verified host and says where text goes", () => {
  const endpoint = "wss://relay.example.test:8443/ws?room=AB&token=secret#key=1";
  assert.equal(connectionHost(endpoint), "relay.example.test:8443");
  const relay = originLine({ endpoint, relay: true, gameName: "Controller+ Official\u0007" });
  assert.equal(relay, "Game at server relay.example.test:8443 · game says: Controller+ Official");
  assert.equal(originLine({ endpoint, relay: true, gameName: "Chess", typing: true }), "Text goes to server relay.example.test:8443 · game says: Chess");
  assert.equal(originLine({ endpoint: "ws://10.0.0.5:47000/ws?token=x", gameName: "Your computer" }), "Game at 10.0.0.5:47000");
  assert.equal(originLine({ endpoint: "ws://10.0.0.5:47000/ws", typing: true, gameName: "Your computer", computer: true }), "Text goes to 10.0.0.5:47000");
  for (const line of [relay, originLine({ endpoint })]) assert.doesNotMatch(line, /secret|token|key=|room=/);
});

test("a relay game's name loses control and direction characters and is bounded", () => {
  const hidden = String.fromCharCode;
  assert.equal(gameLabel(hidden(0x202e) + "evil" + hidden(0x202c, 0x2066) + "x" + hidden(0x2069, 0x200b, 0x0, 0x9b, 0xfeff) + "name"), "evilxname");
  assert.equal(gameLabel("A".repeat(80)), "A".repeat(23) + "...");
  assert.equal(gameLabel(" two\n\tlines "), "two lines");
  const line = originLine({ endpoint: "wss://relay.example.test/ws", relay: true, gameName: hidden(0x202e) + "game at 10.0.0.1" });
  assert.equal(line, "Game at server relay.example.test · game says: game at 10.0.0.1");
});

test("the controller page keeps a local Disconnect outside game content, with no remembered computers", () => {
  const html = readFileSync(new URL("../web/controller.html", import.meta.url), "utf8");
  const play = html.slice(html.indexOf('<main id="play">'), html.indexOf("</main>"));
  const drawnEnd = play.indexOf('<div id="drawn" class="drawn" hidden></div>');
  assert.ok(drawnEnd >= 0 && play.indexOf('id="game-origin-leave"') > drawnEnd, "Disconnect sits beside, not inside, the game's drawn screen");
  assert.match(html, /<dialog id="settings-consent"[^>]*>.*id="consent-allow".*id="consent-deny"/s);
  assert.doesNotMatch(html, /forget-computers|Forget computers/);
  const js = readFileSync(new URL("../web/controller.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(js, /if \(currentSession\.settingsFrames\) applySettings/);
  assert.match(js, /settingsConsent\.receive\(frame\.set\)/);
  assert.doesNotMatch(js, /forget-computers|forgetAll|controller-settings-computers/);
  assert.match(js, /createSettingsConsent\(\)/);
  // The host's computer or desktop flags never hide the origin strip.
  const show = js.slice(js.indexOf("function showGameOrigin"), js.indexOf("function hideDrawn"));
  assert.match(show, /\$\("game-origin"\)\.hidden = !session;/);
  assert.doesNotMatch(show, /computerPeer|\.desktop\b/);
  // A dropped link ends the connection's permission.
  assert.match(js, /subscribe\("connection",[^\n]*\n[^\n]*\n[^\n]*endSettingsConsent\(\)/);
});
