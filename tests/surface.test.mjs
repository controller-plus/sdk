import test from "node:test";
import assert from "node:assert/strict";
import { normalizeSurface, layoutSurface, keyGrid, keyTray, viewFor, supportsSurfaces, surface, column, row, lcd, keys, canvas, keyboard, drawingTools } from "../src/surface.mjs";
import { screenFit } from "../web/gamepad-layout.mjs";
import { GAMES } from "../examples/games/index.mjs";

// Phones in landscape, in CSS pixels, with their safe areas: island, notch, home bar, square.
const SCREENS = [[874, 402, 62, 21], [956, 440, 62, 21], [844, 390, 47, 21], [667, 375, 0, 0], [915, 412, 0, 0], [1180, 820, 0, 20], [740, 360, 24, 0]];
const within = ([x, y, w, h], [cx, cy, cw, ch]) => x >= cx - 0.01 && y >= cy - 0.01 && x + w <= cx + cw + 0.01 && y + h <= cy + ch + 0.01;
const overlap = ([ax, ay, aw, ah], [bx, by, bw, bh]) => ax < bx + bw - 0.01 && bx < ax + aw - 0.01 && ay < by + bh - 0.01 && by < ay + ah - 0.01;

function inkHeistSurfaces() {
  const game = GAMES["ink-heist"], state = game.create([{ id: "a", name: "Ana" }, { id: "b", name: "Ben" }, { id: "c", name: "Cy" }], 3);
  const out = [];
  const artist = state.public.artist, guesser = state.public.players.find((p) => p.id !== artist).id;
  out.push(game.view(state, artist), game.view(state, guesser));
  game.event(state, artist, "pick", { index: 0 });
  out.push(game.view(state, artist), game.view(state, guesser));
  game.event(state, guesser, "guess", { text: "nope" });
  out.push(game.view(state, guesser));
  game.event(state, guesser, "guess", { text: state.secret.prompt });
  out.push(game.view(state, guesser));
  for (let i = 0; i < 30 * 60 && state.public.phase === "play"; i++) game.step(state, {}, 1 / 30);
  out.push(game.view(state, guesser));
  return out;
}

test("Ink Heist sends a surface for every phase, and every one validates", () => {
  for (const view of inkHeistSurfaces()) {
    assert.equal(view.kind, "surface");
    assert.ok(normalizeSurface(view.surface), "valid: " + view.surface.id);
    assert.ok(view.legacy?.kind, "carries an older view for older apps");
  }
});

test("surfaces fill every phone screen without spilling: nothing ever scrolls", () => {
  for (const view of inkHeistSurfaces()) {
    const desc = normalizeSurface(view.surface);
    for (const [w, h, side, bottom] of SCREENS) {
      const fit = screenFit(w, h, { left: side, right: side, bottom });
      const { content, parts } = layoutSurface(desc, fit);
      assert.ok(content[2] > 0 && content[3] > 0);
      for (const p of parts) {
        assert.ok(within(p.rect, content), `${desc.id} ${p.node.type} fits ${w}x${h}`);
        assert.ok(p.rect[2] >= 40 && p.rect[3] >= 40, `${desc.id} ${p.node.type} keeps a usable size on ${w}x${h}`);
      }
      for (let i = 0; i < parts.length; i++) for (let j = i + 1; j < parts.length; j++) assert.ok(!overlap(parts[i].rect, parts[j].rect), `${desc.id}: parts do not overlap on ${w}x${h}`);
      for (const p of parts.filter((x) => x.node.type === "keys")) {
        const grid = keyGrid(p.node, p.rect), tray = keyTray(p.node, p.rect);
        assert.ok(within(tray, p.rect), "the tray stays in its slot");
        for (const k of grid) {
          assert.ok(within(k.rect, tray), `key ${k.key.id} sits in its tray on ${w}x${h}`);
          assert.ok(Math.min(k.rect[2], k.rect[3]) >= 30, `key ${k.key.id} is big enough to press on ${w}x${h}`);
        }
        for (let i = 0; i < grid.length; i++) for (let j = i + 1; j < grid.length; j++) assert.ok(!overlap(grid[i].rect, grid[j].rect), "keys do not overlap");
      }
      for (const p of parts.filter((x) => x.node.type === "canvas")) assert.ok(Math.abs(p.rect[2] / p.rect[3] - p.node.aspect) < 0.01, "the paper keeps the game's shape");
    }
  }
});

test("descriptions are checked before they are drawn", () => {
  assert.equal(normalizeSurface(null), null);
  assert.equal(normalizeSurface({ v: 2, root: lcd({}) }), null, "unknown versions are not drawn");
  assert.equal(normalizeSurface({ v: 1, root: { type: "iframe" } }), null, "unknown parts are dropped");
  const clean = normalizeSurface(surface({ id: "x", root: column([lcd({ title: "T".repeat(500), size: 99999 }), keys([{ id: "a", color: "red", event: "go", button: 99 }]), { type: "script" }]) }).surface);
  assert.equal(clean.root.children.length, 2);
  assert.equal(clean.root.children[0].title.length, 80);
  assert.equal(clean.root.children[0].size, 2000);
  assert.equal(clean.root.children[1].keys[0].color, undefined, "colours must be hex");
  assert.equal(clean.root.children[1].keys[0].button, undefined, "buttons must be 0..15");
  const tools = drawingTools({ colors: ["#112233"], widths: [2, 4, 8] });
  assert.equal(tools.filter((k) => k.toggle === "width" && k.selected).length, 1, "one brush starts selected");
  const deep = normalizeSurface(surface({ id: "deep", root: row([row([row([row([row([row([row([lcd({})])])])])])])]) }).surface);
  assert.equal(deep, null, "deep trees are refused");
  assert.ok(normalizeSurface(surface({ id: "k", root: column([lcd({ entry: true }), keyboard({ slots: 99, charset: "emoji" })]) }).surface).root.children[1].slots === 24);
  assert.ok(canvas({}).type === "canvas");
});

test("each phone gets what it can draw: surfaces for browsers and new apps, the older view for old apps", () => {
  const view = { kind: "surface", surface: { v: 1, id: "s", root: lcd({}) }, legacy: { kind: "drawing" } };
  assert.equal(viewFor(view, { platform: "web", version: "0.1.0" }).kind, "surface");
  assert.equal(viewFor(view, null).legacy, undefined, "the older view is not sent along");
  assert.equal(viewFor(view, { platform: "ios", version: "0.1.11" }).kind, "drawing");
  assert.equal(viewFor(view, { platform: "ios", version: "0.1.12" }).kind, "drawing");
  assert.equal(viewFor(view, { platform: "ios", version: "1.0.0" }).kind, "surface");
  assert.equal(viewFor(view, { platform: "android", version: "1.2.0" }).kind, "surface");
  assert.equal(viewFor(view, { platform: "android", version: "0.1.10" }).kind, "drawing");
  assert.equal(viewFor({ kind: "surface", surface: view.surface }, { platform: "ios", version: "0.1.0" }).kind, "waiting", "no older view: a plain update note");
  assert.equal(viewFor({ kind: "gamepad" }, { platform: "ios", version: "0.1.0" }).kind, "gamepad");
  assert.equal(supportsSurfaces({ platform: "tvos", version: "9.0.0" }), false);
});

test("older waiting and choices views are drawn as surfaces for phones that can", () => {
  const quiz = { kind: "choices", title: "Quiz", text: "Capital of Peru?", choices: [{ id: "a", label: "Lima" }, { id: "b", label: "Cusco" }], submitted: false };
  const drawn = viewFor(quiz, { platform: "web" });
  assert.equal(drawn.kind, "surface");
  assert.ok(normalizeSurface(drawn.surface));
  assert.deepEqual(drawn.surface.root.children[1].keys.map((k) => k.payload.target), ["a", "b"]);
  assert.equal(viewFor(quiz, { platform: "ios", version: "0.1.11" }).kind, "choices", "old apps keep the older view");
  assert.equal(viewFor({ ...quiz, submitted: true }, null).surface.root.type, "lcd");
  assert.equal(viewFor({ kind: "waiting", title: "Ink Heist", text: "You join the next round." }, null).kind, "surface");
  assert.equal(viewFor({ kind: "gamepad", labels: "classic" }, null).kind, "gamepad");
});

test("drawing tools keep typed values: colours as colours, widths as numbers", () => {
  const tools = normalizeSurface(surface({ id: "t", root: keys(drawingTools({ colors: ["#e7604e"], widths: [2, 5, 9] })) }).surface).root.keys;
  assert.deepEqual(tools.filter((k) => k.tool === "width").map((k) => k.value), [2, 5, 9]);
  assert.equal(tools.find((k) => k.tool === "color").value, "#e7604e");
  const plain = normalizeSurface(surface({ id: "p", root: keys([{ id: "a", label: "A", toggle: "pick", value: 7 }]) }).surface).root.keys[0];
  assert.equal(plain.value, "7", "other keys' values stay strings");
});


test("deck keys: fill needs a colour; badges are short and toned; gestures are only hold and double", () => {
  const view = normalizeSurface({ v: 1, id: "deck", root: { type: "keys", shape: "screen", keys: [
    { id: "a", fill: true, color: "#22b46b", badge: "  LIVE 1:02:11  ", badgeTone: "alert", gestures: ["hold", "double", "triple", "hold"], event: "deck-key" },
    { id: "b", fill: true, badge: "a much longer badge than fits", badgeTone: "neon", gestures: "hold", event: "deck-key" },
    { id: "c", badge: "   ", gestures: [] },
  ] } });
  const [a, b, c] = view.root.keys;
  assert.equal(a.fill, true);
  assert.equal(a.badge, "LIVE 1:02:11");
  assert.equal(a.badgeTone, "alert");
  assert.deepEqual(a.gestures, ["hold", "double"]);
  assert.equal(b.fill, undefined, "fill without a colour is dropped");
  assert.equal(b.badge.length, 12);
  assert.equal(b.badgeTone, undefined);
  assert.equal(b.gestures, undefined);
  assert.equal(c.badge, undefined);
  assert.equal(c.gestures, undefined);
});
