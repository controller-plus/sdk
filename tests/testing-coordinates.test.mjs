import test from "node:test";
import assert from "node:assert/strict";
import { testViewportPoint, testViewportRect } from "../web/surface.mjs";
import { padPoint } from "../web/gamepad-layout.mjs";

for (const [turn, width, height, point, rect] of [
  [0, 600, 300, [57, 99], [37, 59, 80, 50]],
  [90, 300, 600, [247, 69], [237, 49, 50, 80]],
  [-90, 300, 600, [87, 589], [47, 529, 50, 80]],
  [180, 600, 300, [577, 259], [517, 249, 80, 50]],
  [270, 300, 600, [87, 589], [47, 529, 50, 80]],
]) {
  test(`test coordinates include viewport offsets at ${turn} degrees`, () => {
    const bounds = { left: 17, top: 29, width, height };
    assert.deepEqual(testViewportPoint([40, 70], bounds, turn), point);
    assert.deepEqual(testViewportRect([20, 30, 80, 50], bounds, turn), rect);
    const center = testViewportPoint([60, 55], bounds, turn);
    assert.deepEqual(center, [rect[0] + rect[2] / 2, rect[1] + rect[3] / 2]);
  });
}

for (const turn of [0, 90, -90]) {
  test(`test points invert the real pad hit mapping at ${turn} degrees`, () => {
    const bounds = { left: 31.25, top: 19.5, width: turn ? 390 : 844, height: turn ? 844 : 390 };
    const viewport = { x: 7.3, y: 4.2, scale: .83 };
    for (const design of [[0, 0], [123.4, 55.6], [450, 210]]) {
      const css = design.map((v, i) => v * viewport.scale + (i ? viewport.y : viewport.x));
      const [x, y] = testViewportPoint(css, bounds, turn);
      const actual = padPoint(x, y, bounds, viewport, turn);
      actual.forEach((v, i) => assert.ok(Math.abs(v - design[i]) < 1e-10));
    }
  });
}
