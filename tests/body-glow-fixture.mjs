// Browser side of tests/body-glow.test.mjs: mounts each real controller view full screen, as the
// controller page does, and describes the body it draws, so testing/body-glow.mjs can measure a
// screenshot of it. `sdk` is the URL prefix the SDK is served under.

export const PAD_LAYOUTS = {
  "classic": {}, "two-sticks": { complete: true }, "two-sticks-stacked": { complete: true, triggerStyle: "stacked" },
  "two-sticks-no-triggers": { complete: true, triggerStyle: "off" }, "one-stick": { analog: true }, "two-buttons": { twoButtons: true },
  "compact-dpad": { compact: { move: "dpad", buttons: [{ id: "face.south", label: "A" }, { id: "face.east", label: "B" }], start: true } },
  "compact-stick": { compact: { move: "stick", buttons: [{ id: "face.south", label: "JUMP" }], start: true } },
  "compact-buttons": { compact: { move: "none", buttons: [{ id: "face.south", label: "A" }, { id: "face.east", label: "B" }, { id: "face.west", label: "X" }, { id: "face.north", label: "Y" }], start: false } },
};
export const SHAPES = [...Object.keys(PAD_LAYOUTS), "console", "wheel", "flight", "remote-right", "remote-left", "trackpad", "keyboard", "deck", "remote-console"];

const none = () => ({ left: 0, right: 0, bottom: 0 });
const frames = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise(r => requestAnimationFrame(r)); };

/** Mount `shape` in `finish`. Returns { setFinish(id, mix?), press(down), geometry(), destroy() }. */
export async function mountShape(sdk, shape, finish = "classic", { animation = false } = {}) {
  const [paint, layout, glow, mix] = await Promise.all(["gamepad-paint", "gamepad-layout", "body-glow", "look-mix"].map(name => import(`${sdk}/web/${name}.mjs`)));
  const dpr = devicePixelRatio, scaled = (scale, x = 0, y = 0) => ({ a: dpr * scale, b: 0, c: 0, d: dpr * scale, e: dpr * x, f: dpr * y });
  // The page gives the look as the controller does: a matched finish through mixTheme.
  const themeOf = (id, look) => mix.mixTheme(look || mix.matchedLook(id));
  let theme = themeOf(finish), view, describe, press = () => {};
  const root = document.getElementById("play"); root.replaceChildren();
  document.documentElement.className = shape.startsWith("remote") ? "playing-remote" : ["trackpad", "keyboard", "deck"].includes(shape) ? "playing-surface" : "playing-pad";
  const add = (tag, id, className) => { const e = document.createElement(tag); e.id = id; e.className = className; root.append(e); return e; };
  const rows = [{ section: "LOOK", title: "Finish", value: "Classic", change() {}, help: "Choose how the controller looks." }, { section: "LOOK", title: "Layout", value: "Two sticks", change() {} }, { section: "PLAY", title: "Button sounds", value: "Click", change() {} }];

  if (shape in PAD_LAYOUTS || shape === "console") {
    const element = add("div", shape === "console" ? "console-pad" : "pad", shape === "console" ? "pad console-pad" : "pad");
    if (shape === "console") {
      const { createConsoleMenu } = await import(`${sdk}/web/console-menu.mjs`);
      view = createConsoleMenu({ element, rows: () => rows, onClose() {}, insets: none, theme: () => theme, animation: () => animation });
      view.setTheme = () => view.refresh();
    } else {
      const { createGamepad } = await import(`${sdk}/web/gamepad.mjs`), { NEUTRAL } = await import(`${sdk}/src/controls.mjs`);
      view = createGamepad({ element, ...PAD_LAYOUTS[shape], theme, animation, insets: none });
      press = down => { const input = NEUTRAL(); if (down) for (const i of [4, 5, 6, 7]) input.buttons[i] = 1; view.update(input); };
    }
    describe = () => { const l = view.layout, v = layout.padViewport(innerWidth, innerHeight, l); return { silhouette: layout.padSilhouette(l), matrix: scaled(v.scale, v.x, v.y), unit: dpr * v.scale }; };
  } else if (shape === "wheel" || shape === "flight") {
    const canvas = add("canvas", "surface", "surface"), { createSurface } = await import(`${sdk}/web/surfaces.mjs`), hardware = await import(`${sdk}/web/wheel-flight-paint.mjs`);
    view = createSurface({ canvas, mode: shape, theme, animation, insets: none });
    describe = () => {
      const L = view.layout, modules = hardware.hardwareModules(L), bodies = [...modules];
      if (shape === "flight") bodies.push(new Path2D(`M${L.plate.x + 34} ${L.plate.y}h${L.plate.w - 68}a34 34 0 0 1 34 34v${L.plate.h - 68}a34 34 0 0 1 -34 34h${-(L.plate.w - 68)}a34 34 0 0 1 -34 -34v${-(L.plate.h - 68)}a34 34 0 0 1 34 -34z`));
      const ignore = [];
      if (shape === "wheel") {
        // What stands outside the wheel's ring: its paddles, and inside it the hub, the spokes,
        // the rim's flat bar and the tilt key.
        const { cx, cy, R, innerR, hubR, thick } = L, flat = cy + R * .8, part = build => { const p = new Path2D(); build(p); ignore.push(p); };
        for (const i of [0, 1]) ignore.push(hardware.wheelPaddlePath(L, i));
        part(p => p.arc(cx, cy, hubR, 0, 7));
        for (const [degrees, reach] of [[166, innerR + 14], [14, innerR + 14], [90, flat - thick - cy + 14]]) part(p => {
          const a = degrees * Math.PI / 180, d = [Math.cos(a), Math.sin(a)], n = [-d[1], d[0]];
          [[0, 23], [reach, 17], [reach, -17], [0, -23]].forEach(([r, w], k) => p[k ? "lineTo" : "moveTo"](cx + d[0] * r + n[0] * w, cy + d[1] * r + n[1] * w)); p.closePath();
        });
        part(p => p.rect(cx - R, flat - thick, 2 * R, cy + R - flat + thick));
        part(p => p.roundRect(cx - 76, cy + R * .6 - 16, 152, 32, 16));
        part(p => p.rect(cx - 8, cy - R - 1, 16, thick + 2));            // the rim's top mark stands a point proud of the circle
      }
      return { silhouette: hardware.hardwareSilhouette(L), bodies, ignore, matrix: scaled(L.scale), unit: dpr * L.scale };
    };
  } else if (shape === "remote-right" || shape === "remote-left") {
    const element = add("section", "remote", ""), { createRemote } = await import(`${sdk}/web/remote.mjs`), geometry = await import(`${sdk}/web/remote-layout.mjs`);
    const preferences = { "controller-remote-buttons": "2", "controller-remote-stick": "on", "controller-remote-hand": shape.slice(7) };
    view = createRemote({ element, read: key => preferences[key], onChange() {}, onEvent() {}, onMotion() {}, onStatus() {}, onMenu() {}, onDetails() {}, onMotionHelp() {} });
    view.setTheme(theme, animation); view.setVisible(true); view.setPaused(false);
    describe = () => {
      const w = element.clientWidth, h = element.clientHeight, box = element.getBoundingClientRect();
      const l = geometry.remoteLayout(w, h, { hand: preferences["controller-remote-hand"], buttons: 2, stick: true });
      // The Remote's glass and key row are wider than its waist: they stand on the glow there.
      const ignore = [l.header, l.keys, l.aim, l.deck].map(r => { const p = new Path2D(); p.rect(r.x, r.y, r.width, r.height); return p; });
      // The Remote paints its body at two device pixels per point at most (remote.mjs). On a
      // sharper screen the browser stretches it, and its antialiased edge with it: one body pixel
      // and the stretch's own blending reach three screen pixels past the outline at 3x.
      return { silhouette: [geometry.remoteBodyPath(w, h)], ignore, matrix: scaled(1, box.left, box.top), unit: dpr * l.scale, edge: dpr > 2 ? 4 : 2 };
    };
  } else if (shape === "remote-console") {
    const element = add("div", "console-pad", "pad console-pad"), { createConsoleMenu } = await import(`${sdk}/web/console-menu.mjs`);
    view = createConsoleMenu({ element, rows: () => rows, onClose() {}, remote: true, theme: () => theme, animation: () => animation });
    view.setTheme = () => view.refresh();
    describe = () => {
      const shell = element.querySelector(".remote-menu-shell"), box = shell.getBoundingClientRect(), style = getComputedStyle(shell), body = new Path2D();
      body.roundRect(box.left, box.top, box.width, box.height, ["TopLeft", "TopRight", "BottomRight", "BottomLeft"].map(c => parseFloat(style["border" + c + "Radius"])));
      return { silhouette: [body], matrix: scaled(1), unit: dpr };
    };
  } else {
    const element = add("div", "drawn", "drawn"), { createSurfaceView } = await import(`${sdk}/web/surface.mjs`), S = await import(`${sdk}/src/surface.mjs`), painter = await import(`${sdk}/web/surface-paint.mjs`);
    view = createSurfaceView({ element, theme, animation, insets: none });
    // The desktop's own trackpad, keyboard and deck descriptions.
    const key = (id, label, more = {}) => ({ id, label, event: "key", ...more });
    view.show({
      trackpad: () => S.surface({ id: "desktop/trackpad", accent: "#5ee08a", root: S.column([S.lcd({ size: 60, title: "Trackpad", sub: "Tap to click · two fingers scroll · hold to drag" }), S.row([S.trackpad({ weight: 3, touchEvent: "trackpad-touch" }), S.keys([key("left", "Click"), key("right", "Right"), key("esc", "Esc"), key("enter", "Enter", { color: "#2f9b55" })], { size: 150, shape: "square", columns: 1 })])]) }),
      keyboard: () => S.surface({ id: "desktop/keyboard", accent: "#5ee08a", root: S.column([S.row([S.lcd({ entry: true, sub: "Type, then SEND types it on your computer", weight: 3 }), S.keys([key("backspace", "Delete"), key("tab", "Tab"), key("esc", "Esc"), key("enter", "Enter", { color: "#2f9b55" })], { shape: "tile", columns: 4, weight: 2 })], { size: 96 }), S.keyboard({ charset: "text", language: "auto", maxLength: 64, submit: { event: "type-text", label: "SEND" } })]) }),
      deck: () => S.surface({ id: "deck/demo/page", accent: "#5ee08a", root: S.column([S.lcd({ size: 70, text: "Button deck" }), S.keys(["Back", "Next", "Play", "Mute", "Find", "Tab", "Mic", "Cam", "Chat", "Star"].map((label, i) => key("k" + i, label, { color: ["#22b46b", "#ff8a3d", "#a855f7", "#3b82f6", "#ec4899", "#14b8a6", "#1b8fd8", "#64748b", "#ef4444", "#f59e0b"][i], fill: true })), { columns: 5 })]) }),
    }[shape]());
    describe = () => {
      const fit = S.surfaceFit(innerWidth, innerHeight, none()), x = (innerWidth - fit.size[0] * fit.scale) / 2, y = (innerHeight - fit.size[1] * fit.scale) / 2;
      return { silhouette: [painter.surfaceOutline(fit)], matrix: scaled(fit.scale, x, y), unit: dpr * fit.scale };
    };
  }
  await Promise.all(["400 12px Pixel", "800 12px Pixel"].map(font => document.fonts.load(font)));
  await document.fonts.ready; await frames(6);
  return {
    async setFinish(id, look = null) { theme = themeOf(id, look); view.setTheme(theme, animation); await frames(3); },
    async press(down) { press(down); await frames(3); },
    glowColor: () => glow.bodyGlowColor(theme),
    seeThrough: () => glow.seeThroughBody(theme),
    geometry: () => ({ width: Math.round(innerWidth * dpr), height: Math.round(innerHeight * dpr), ...describe() }),
    view,
    destroy() { view.destroy?.(); root.replaceChildren(); },
  };
}
