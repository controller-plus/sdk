// Build-your-own controllers: ids, default targets, and the layout of every combination on every
// body and screen shape. Geometry here is worked out independently of the module under test.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {
  PART_IDS, SHOULDER_IDS, SECOND_IDS, FIRST_IDS, PART_NAMES, PART_SHORT, SHOULDER_NAMES, SHOULDER_SHORT, NAMED_PARTS, PART_HELP,
  normalizeParts, sameParts, namedLayout, partsOfLayout, partsControls, partsExtras, controlName, nearestLayout, partsView, partRows, partsFromRows,
  partsLayout, partsFit, partScaleFloor, under, pairPart, sideParts, sideChoice, withSide, knowsTwoParts, needsTwoParts, RUBBER,
} from "../web/gamepad-parts.mjs";
import { rubberButtons } from "../web/gamepad-parts-paint.mjs";
import { isLight } from "../web/gamepad-paint.mjs";
import { FINISHES, padTheme } from "../web/finish-catalogue.mjs";
import { mixTheme, contrast } from "../web/look-mix.mjs";
import {
  PILL_ANGLE, PLASTIC_CLEARANCE, BODY_MARGIN, padLayout, padTargets, dpadTargets, padCaptionBoxes, hitPad, screenFit, traceBody, traceShoulder, innerTrigger, dpadDirections,
} from "../web/gamepad-layout.mjs";
import { BUTTONS, STANDARD_LABELS, CLASSIC_LABELS } from "../src/controls.mjs";
import { samplePath, inside, edgeDistance, boundedScreens, screenInsets } from "./layout-geometry.mjs";

const SIDES = ["left", "right"], FACES = ["face.south", "face.east", "face.west", "face.north"];
// The nine parts every phone that knows parts has, and the eight that are two parts on a side.
const OLD_IDS = PART_IDS.slice(0, 9), TWO_PART_IDS = PART_IDS.slice(9);
const combinations = OLD_IDS.flatMap(left => OLD_IDS.flatMap(right => SHOULDER_IDS.map(shoulders => ({ left, right, shoulders }))));
const label = p => `${p.left} + ${p.right} + ${p.shoulders}`;
/** Every combination in which at least one side is one of the eight. */
const stacked = PART_IDS.flatMap(left => PART_IDS.flatMap(right => OLD_IDS.includes(left) && OLD_IDS.includes(right) ? [] : SHOULDER_IDS.map(shoulders => ({ left, right, shoulders }))));
const summary = { layouts: 0, scaled: 0, smallest: 1, targets: 0, pairs: 0, byScreen: {} };

test("there are seventeen parts (nine, and eight that are two parts on a side), three shoulder rows, each with plain names", () => {
  assert.deepEqual(OLD_IDS, ["dpad", "stick", "stick-dpad", "buttons-2", "buttons-4", "buttons-6", "buttons-9", "stick-buttons", "none"]);
  assert.deepEqual(TWO_PART_IDS, ["dpad-over-stick", "buttons-2-over-stick", "buttons-2-over-dpad", "buttons-4-over-dpad", "buttons-6-over-stick", "buttons-6-over-dpad", "buttons-9-over-stick", "buttons-9-over-dpad"]);
  assert.deepEqual(SHOULDER_IDS, ["none", "lr", "lr-triggers"]);
  assert.equal(combinations.length, 243); assert.equal(stacked.length, (17 * 17 - 81) * 3);
  for (const id of PART_IDS) { assert.ok(PART_NAMES[id].length <= 48 && PART_SHORT[id].length <= 10, id); assert.equal(id.length <= 32, true); }
  assert.equal(new Set(Object.values(PART_NAMES)).size, 17); assert.equal(new Set(Object.values(PART_SHORT)).size, 17);
  for (const id of SHOULDER_IDS) assert.ok(SHOULDER_NAMES[id].length <= 48 && SHOULDER_SHORT[id].length <= 10, id);
  // Words a player reads: none of ours.
  for (const text of [...Object.values(PART_NAMES), ...Object.values(SHOULDER_NAMES), ...Object.values(PART_HELP)]) assert.doesNotMatch(text, /preset|surface|seat|wire|HID|slot|pod/i);
});

test("today's layouts are named combinations and the very same layout as before", () => {
  assert.deepEqual(NAMED_PARTS, {
    classic: { left: "dpad", right: "buttons-4", shoulders: "lr" }, full: { left: "stick-dpad", right: "stick-buttons", shoulders: "lr-triggers" },
    stick: { left: "stick", right: "buttons-4", shoulders: "lr" }, two: { left: "dpad", right: "buttons-2", shoulders: "lr" },
  });
  const flags = { classic: {}, full: { complete: true }, stick: { analog: true }, two: { twoButtons: true } };
  let compared = 0;
  for (const [id, parts] of Object.entries(NAMED_PARTS)) {
    assert.equal(namedLayout(parts), id); assert.deepEqual(partsOfLayout(id), parts);
    for (const size of boundedScreens) for (const insets of screenInsets(size)) for (const triggerStyle of ["inner", "stacked"]) {
      const screen = screenFit(...size, insets), before = padLayout({ ...flags[id], triggerStyle, screen });
      // Asked for as parts, the built-in layout is returned untouched: no pods, same numbers.
      const asked = padLayout({ parts, triggerStyle, screen });
      assert.deepEqual(asked, before, `${id} on ${size}`);
      assert.equal(asked.parts, undefined);
      assert.deepEqual(padTargets(asked), padTargets(before));
      compared++;
    }
  }
  assert.equal(compared, 4 * 15 * 2);
  assert.equal(namedLayout({ left: "buttons-4", right: "dpad", shoulders: "lr" }), null, "a left-hander's mirror is its own combination");
});

test("the general layout gives the built-in layouts' own numbers for the four named combinations", () => {
  // The same engine that lays out every other combination, forced onto the named ones.
  let compared = 0;
  for (const [id, parts] of Object.entries(NAMED_PARTS)) for (const size of boundedScreens) for (const insets of screenInsets(size)) for (const triggerStyle of ["inner", "stacked"]) {
    const screen = screenFit(...size, insets);
    const a = partsLayout(parts, { screen, triggerStyle, exact: true }), b = partsLayout(parts, { screen, triggerStyle, engine: true });
    const numbers = l => [...l.pods.flatMap(e => [...e.center, e.radius, ...(e.caps || []).flatMap(c => c.center)]), ...l.lcd, ...l.select, ...l.start, ...l.menu, l.waist, l.topDip,
      ...l.grips.flatMap(g => [...g.peak, ...g.side, ...g.base]), ...(l.partTriggers || []).flatMap(t => [...t.center, t.angle])];
    const x = numbers(a), y = numbers(b);
    assert.equal(x.length, y.length);
    x.forEach((value, i) => assert.ok(Math.abs(value - y[i]) < 1e-6, `${id} on ${size} (${insets.left ? "notch" : "plain"}, ${triggerStyle}): number ${i} is ${y[i]}, built-in ${value}`));
    assert.deepEqual(b.fit, { left: 1, right: 1, scaled: false, tight: false, why: {}, dropped: [] });
    assert.deepEqual(padTargets(a).map(t => t.id).sort(), padTargets(b).map(t => t.id).sort());
    compared++;
  }
  assert.equal(compared, 120);
});

test("a built-in combination with its own names keeps the built-in layout and gains its pods", () => {
  for (const [id, parts] of Object.entries(NAMED_PARTS)) for (const triggerStyle of ["inner", "stacked"]) {
    const screen = screenFit(874, 402, { left: 62, right: 62, bottom: 21 });
    const before = padLayout({ complete: id === "full", analog: id === "stick", twoButtons: id === "two", triggerStyle, screen });
    const named = padLayout({ parts: { ...parts, names: { "part.right.1": "OK" } }, triggerStyle, screen });
    assert.ok(named.parts && named.pods.length, id);
    const old = padTargets(before), now = padTargets(named);
    assert.deepEqual(now.map(t => t.id).sort(), old.map(t => t.id).sort(), id + " has the same controls");
    for (const t of old) {
      const twin = now.find(o => o.id === t.id);
      assert.deepEqual(twin.center, t.center, id + " " + t.id);
      assert.deepEqual([twin.radius, twin.rect, twin.width, twin.height, twin.angle], [t.radius, t.rect, t.width, t.height, t.angle], id + " " + t.id + " target");
    }
    // The One stick layout has no D-pad (its built-in dpadTargets name the spot the stick took).
    assert.deepEqual(dpadTargets(named).map(d => [d.id, d.center, d.width]), before.hasDpad ? dpadTargets(before).map(d => [d.id, d.center, d.width]) : []);
    assert.deepEqual(samplePath(p => traceBody(named, p)), samplePath(p => traceBody(before, p)), id + " shell");
    assert.equal(named.controls.find(c => c.id === "part.right.1").name, "OK");
  }
});

test("a parts request is checked as a whole, and its names and colours one by one", () => {
  assert.deepEqual(normalizeParts({ left: "dpad", right: "buttons-6", shoulders: "none" }), { left: "dpad", right: "buttons-6", shoulders: "none" });
  assert.deepEqual(normalizeParts({ left: "dpad", right: "buttons-6" }), { left: "dpad", right: "buttons-6", shoulders: "lr" }, "shoulders may be left out");
  for (const bad of [null, undefined, "dpad", [], { left: "dpad" }, { left: "dpad", right: "wheel", shoulders: "lr" }, { left: "dpad", right: "buttons-4", shoulders: "triggers" },
    { left: "__proto__", right: "dpad", shoulders: "lr" }, { left: "toString", right: "dpad", shoulders: "lr" }, { left: ["dpad"], right: "dpad", shoulders: "lr" }])
    assert.equal(normalizeParts(bad), null, JSON.stringify(bad));
  const kept = normalizeParts({ left: "buttons-9", right: "buttons-6", shoulders: "lr", extra: 1,
    names: { "part.right.3": "RB", "part.right.9": "NO", "part.left.9": "Esc", "part.left.1": "four", "part.left.2": "a b", "part.left.3": "", "part.left.4": 7, "part.left.stick": "X", "part.left.5": "é" },
    colors: { "part.right.3": 1, "part.left.1": 4, "part.left.2": -1, "part.left.3": 1.5, "part.left.4": "2", "part.left.9": 0, "face.south": 2 } });
  assert.deepEqual(kept, { left: "buttons-9", right: "buttons-6", shoulders: "lr", names: { "part.right.3": "RB", "part.left.9": "Esc" }, colors: { "part.right.3": 1, "part.left.9": 0 } });
  assert.equal(normalizeParts({ left: "dpad", right: "dpad", shoulders: "lr", names: { "part.right.1": "A" } }).names, undefined, "a D-pad has no buttons to name");
  assert.ok(sameParts({ left: "dpad", right: "stick" }, { right: "stick", left: "dpad", shoulders: "lr", junk: true }));
  assert.ok(!sameParts({ left: "dpad", right: "stick" }, { left: "stick", right: "dpad" }));
  // A request is data: prototype keys in names never reach the result.
  const hostile = JSON.parse('{"left":"buttons-4","right":"buttons-4","shoulders":"lr","names":{"__proto__":"X","constructor":"Y","part.left.1":"Z"}}');
  assert.deepEqual(normalizeParts(hostile).names, { "part.left.1": "Z" });
});

test("default targets: the contract's examples", () => {
  const sends = (left, right, shoulders = "none", body) => Object.fromEntries(partsControls({ left, right, shoulders }, { body }).map(c => [c.id, c.sends]));
  // The six: A B X Y are the gamepad buttons of those letters; C and Z take what the body lacks.
  assert.deepEqual(sends("dpad", "buttons-6"), { "part.left.dpad": "dpad", "part.right.1": "face.south", "part.right.2": "face.east", "part.right.3": "shoulder.left", "part.right.4": "face.west", "part.right.5": "face.north", "part.right.6": "shoulder.right" });
  assert.deepEqual([sends("dpad", "buttons-6", "lr")["part.right.3"], sends("dpad", "buttons-6", "lr")["part.right.6"]], ["trigger.left", "trigger.right"]);
  assert.deepEqual([sends("dpad", "buttons-6", "lr-triggers")["part.right.3"], sends("dpad", "buttons-6", "lr-triggers")["part.right.6"]], ["stick.left.press", "stick.right.press"]);
  // The nine: the first four are the face buttons, then shoulders, triggers and stick clicks.
  assert.deepEqual(Object.values(sends("dpad", "buttons-9")).slice(1), ["face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "trigger.left", "trigger.right", "stick.left.press"]);
  // Nine and nine: the right side chooses first; the left gets what is left, then nothing.
  const both = sends("buttons-9", "buttons-9");
  assert.equal(both["part.left.1"], "stick.right.press");
  for (let n = 2; n <= 9; n++) assert.equal(both["part.left." + n], null);
  assert.deepEqual(partsExtras({ left: "buttons-9", right: "buttons-9", shoulders: "none" }), [2, 3, 4, 5, 6, 7, 8, 9].map(n => "part.left." + n));
  assert.equal(partsExtras({ left: "buttons-9", right: "buttons-9", shoulders: "lr-triggers" }).length, 12);
  // A left-hander: the buttons on the left are the face buttons, the D-pad on the right is the D-pad.
  assert.deepEqual(sends("buttons-4", "dpad", "lr"), { "part.left.1": "face.south", "part.left.2": "face.east", "part.left.3": "face.west", "part.left.4": "face.north", "part.right.dpad": "dpad" });
  // Two sticks: nothing left over, and both sticks click.
  const full = partsControls(NAMED_PARTS.full);
  assert.deepEqual(full.map(c => [c.id, c.sends, c.press]), [["part.left.stick", "stick.left", "stick.left.press"], ["part.left.dpad", "dpad", null], ["part.right.stick", "stick.right", "stick.right.press"],
    ["part.right.1", "face.south", null], ["part.right.2", "face.east", null], ["part.right.3", "face.west", null], ["part.right.4", "face.north", null]]);
  // One stick on the right is still the left stick; it does not click.
  assert.deepEqual(partsControls({ left: "buttons-4", right: "stick", shoulders: "lr" }).find(c => c.kind === "stick"), { id: "part.right.stick", side: "right", part: "stick", kind: "stick", sends: "stick.left", press: null });
  // A second D-pad steers the right stick unless a part already is the right stick.
  assert.equal(sends("dpad", "dpad")["part.right.dpad"], "stick.right");
  assert.equal(sends("stick-dpad", "dpad")["part.right.dpad"], "stick.right");
  assert.equal(sends("stick-dpad", "stick-dpad")["part.right.dpad"], "dpad");
  // The compact body has no shoulder keys: they are free whatever the request says.
  assert.equal(sends("dpad", "buttons-6", "lr-triggers", "compact")["part.right.3"], "shoulder.left");
  // Two button parts: the second keeps its natural face buttons where they are still free.
  assert.deepEqual(sends("buttons-4", "buttons-2", "lr"), { "part.right.1": "face.south", "part.right.2": "face.east", "part.left.3": "face.west", "part.left.4": "face.north", "part.left.1": "trigger.left", "part.left.2": "trigger.right" });
});

test("default targets hold their rules for every combination on both bodies", () => {
  let checked = 0;
  for (const parts of [...combinations, ...stacked]) for (const body of ["grip", "compact"]) {
    const controls = partsControls(parts, { body }), where = label(parts) + " on " + body, shoulders = body === "compact" ? "none" : parts.shoulders;
    for (const c of controls) assert.match(c.id, /^part\.(left|right)\.(stick|dpad|[1-9])$/, where);
    assert.equal(new Set(controls.map(c => c.id)).size, controls.length, where);
    // Left side first, each side: stick, D-pad, buttons in slot order.
    assert.deepEqual(controls.map(c => c.side), [...controls.filter(c => c.side === "left").map(() => "left"), ...controls.filter(c => c.side === "right").map(() => "right")]);
    const buttons = controls.filter(c => c.kind === "button"), sent = buttons.map(c => c.sends).filter(Boolean);
    assert.equal(new Set(sent).size, sent.length, where + ": no two buttons share a gamepad button");
    // Nothing a button sends is already on the body.
    const taken = new Set([...(shoulders !== "none" ? ["shoulder.left", "shoulder.right"] : []), ...(shoulders === "lr-triggers" ? ["trigger.left", "trigger.right"] : []), ...controls.map(c => c.press).filter(Boolean), "menu.select", "menu.start"]);
    for (const id of sent) { assert.ok(BUTTONS.includes(id), where + " " + id); assert.ok(!taken.has(id), where + ": " + id + " is on the body"); assert.ok(!id.startsWith("dpad."), where); }
    // A button without a target only exists when every free gamepad button is used.
    const free = 4 + (shoulders === "none" ? 2 : 0) + (shoulders !== "lr-triggers" ? 2 : 0) + 2 - controls.filter(c => c.press).length;
    assert.equal(sent.length, Math.min(buttons.length, free), where);
    assert.equal(partsExtras(parts, { body }).length, Math.max(0, buttons.length - free), where);
    // The first four face buttons as today: the first button part has its natural face buttons.
    const first = ["right", "left"].find(side => buttons.some(c => c.side === side));
    if (first) {
      const natural = { "buttons-2": [0, 1], "buttons-4": [0, 1, 2, 3], "buttons-6": [0, 1, null, 2, 3, null], "buttons-9": [0, 1, 2, 3] }[sideParts(parts, first).find(id => id.startsWith("buttons-"))];
      natural.forEach((face, slot) => { if (face !== null) assert.equal(buttons.find(c => c.side === first && c.slot === slot + 1).sends, FACES[face], where); });
    }
    // Sticks: the first is the left stick, the second the right; a stick that shares its side clicks.
    const sticks = controls.filter(c => c.kind === "stick");
    assert.deepEqual(sticks.map(c => c.sends), ["stick.left", "stick.right"].slice(0, sticks.length), where);
    for (const c of sticks) assert.equal(c.press, sideParts(parts, c.side).length === 2 ? c.sends + ".press" : null, where);
    for (const c of controls) assert.equal(c.part, parts[c.side], where + ": " + c.id + " names its side's part");
    const dpads = controls.filter(c => c.kind === "dpad");
    assert.deepEqual(dpads.map(c => c.sends), dpads.length === 2 ? ["dpad", sticks.length > 1 ? "dpad" : "stick.right"] : dpads.length ? ["dpad"] : [], where);
    for (const c of buttons) {
      // The nine and the six's C and Z are dark rubber, every other button has one of the four colours.
      const grid = sideParts(parts, c.side).find(id => id.startsWith("buttons-")), rubber = grid === "buttons-9" || grid === "buttons-6" && c.slot % 3 === 0;
      assert.ok(Number.isInteger(c.color) && c.color >= 0 && c.color <= RUBBER && (c.color === RUBBER) === rubber, `${where}: ${c.id} is ${c.color}`);
      assert.ok(c.name === null || /^[!-~]{1,3}$/.test(c.name), where);
    }
    checked++;
  }
  assert.equal(checked, 486 + stacked.length * 2);
});

test("names: six reads A B C over X Y Z, nine reads 1 to 9, the rest show what they send", () => {
  const names = (parts, labels) => partsControls(parts).filter(c => c.kind === "button").map(c => controlName(c, labels));
  assert.deepEqual(names({ left: "none", right: "buttons-6", shoulders: "lr" }), ["A", "B", "C", "X", "Y", "Z"]);
  assert.deepEqual(names({ left: "none", right: "buttons-9", shoulders: "lr" }), ["1", "2", "3", "4", "5", "6", "7", "8", "9"]);
  // The four's letters follow the player's Button letters choice, as today.
  assert.deepEqual(names({ left: "dpad", right: "buttons-4", shoulders: "lr" }, STANDARD_LABELS), ["A", "B", "X", "Y"]);
  assert.deepEqual(names({ left: "dpad", right: "buttons-4", shoulders: "lr" }, CLASSIC_LABELS), ["B", "A", "Y", "X"]);
  // A second four shows the gamepad button each of its buttons sends, and nothing where it sends nothing.
  assert.deepEqual(names({ left: "buttons-4", right: "buttons-4", shoulders: "none" }), ["L", "R", "L2", "R2", "A", "B", "X", "Y"]);
  assert.deepEqual(names({ left: "buttons-4", right: "buttons-4", shoulders: "lr-triggers" }), ["L3", "R3", "", "", "A", "B", "X", "Y"]);
  assert.deepEqual(names({ left: "none", right: "buttons-6", shoulders: "lr", names: { "part.right.3": "RB" } })[2], "RB");
  // The six's A, B, X and Y have the gamepad's own colours; C, Z and the nine numbers are dark rubber.
  const colors = part => partsControls({ left: "none", right: part, shoulders: "lr" }).map(c => c.color);
  assert.deepEqual(colors("buttons-6"), [1, 2, RUBBER, 0, 3, RUBBER]);
  assert.deepEqual(colors("buttons-9"), Array(9).fill(RUBBER));
  assert.deepEqual(colors("buttons-4"), [2, 1, 3, 0], "bottom, right, left, top take their face button's colour");
  assert.equal(partsControls({ left: "none", right: "buttons-4", shoulders: "lr", colors: { "part.right.1": 0 } })[0].color, 0);
});

test("a dark rubber button's letter can be read in every finish, also where the D-pad is light", () => {
  for (const id of FINISHES) {
    const own = rubberButtons(padTheme(id));
    assert.equal(own.buttons.length, 4);
    assert.ok(contrast(own.labels[0], own.buttons[0]) >= 3, `${id}: ${own.labels[0]} on ${own.buttons[0]}`);
    assert.equal(own.labels[0], isLight(own.buttons[0]) ? "#26232c" : "#f3efe6", `${id}: the ink every app uses there`);
    const mixed = rubberButtons(mixTheme({ body: "cobalt", buttons: id, screen: "night", effect: "none" }));
    assert.ok(contrast(mixed.labels[0], mixed.buttons[0]) >= 4.5, `mixed with ${id}: ${mixed.labels[0]} on ${mixed.buttons[0]}`);
  }
});

test("fallback: the nearest built-in layout has every default target, and views carry the old fields", () => {
  const classic = new Set([...FACES, "dpad", "shoulder.left", "shoulder.right"]);
  for (const parts of combinations) {
    const nearest = nearestLayout(parts), used = partsControls(parts).flatMap(c => [c.sends, c.press]).filter(Boolean);
    assert.ok(["classic", "full", "stick", "two"].includes(nearest), label(parts));
    if (namedLayout(parts)) { assert.equal(nearest, namedLayout(parts)); continue; }
    assert.ok(["classic", "full"].includes(nearest), label(parts));
    if (nearest === "classic") { for (const id of used) assert.ok(classic.has(id), label(parts) + " " + id); assert.notEqual(parts.shoulders, "lr-triggers"); }
    const view = partsView(parts);
    assert.deepEqual(view.parts, parts); assert.equal(view.completeControls, nearest === "full");
  }
  assert.equal(nearestLayout({ left: "dpad", right: "buttons-6", shoulders: "none" }), "classic", "C and Z are L and R: all on the D-pad layout");
  assert.equal(nearestLayout({ left: "dpad", right: "buttons-9", shoulders: "none" }), "full");
  assert.equal(nearestLayout({ left: "buttons-4", right: "dpad", shoulders: "lr" }), "classic");
  assert.equal(partsView(NAMED_PARTS.stick).completeControls, true, "an old phone needs the stick");
  assert.equal(partsView(NAMED_PARTS.two).completeControls, false);
  assert.throws(() => partsView({ left: "wheel", right: "dpad" }), TypeError);
  // The compact body: old phones read layout, move, buttons and start.
  assert.deepEqual(partsView({ left: "stick", right: "buttons-2", shoulders: "none" }, { compact: true, start: true }),
    { parts: { left: "stick", right: "buttons-2", shoulders: "none" }, completeControls: true, layout: "compact", move: "stick", start: true, buttons: [{ id: "face.south", label: "A" }, { id: "face.east", label: "B" }] });
  assert.equal(partsView({ left: "dpad", right: "buttons-6", shoulders: "none" }, { compact: true }).move, "dpad");
  assert.deepEqual(partsView({ left: "dpad", right: "buttons-6", shoulders: "none" }, { compact: true }).buttons.map(b => b.label), ["A", "B", "X", "Y"]);
});

test("settings rows: three rows inside the report's limits, read back as a combination", () => {
  const rows = partRows({ left: "buttons-9-over-stick", right: "stick-buttons", shoulders: "none" });
  assert.deepEqual(rows.map(r => [r.id, r.title, r.value]), [["part-left", "Left side", "buttons-9-over-stick"], ["part-right", "Right side", "stick-buttons"], ["part-shoulders", "Shoulders", "none"]]);
  for (const row of rows) {
    assert.match(row.id, /^[a-z][a-z0-9-]{0,31}$/); assert.ok(row.title.length <= 32 && row.help.length <= 160);
    assert.ok(row.options.length <= 96 && row.options.some(o => o[0] === row.value));
    for (const [value, title] of row.options) assert.ok(value.length <= 32 && title.length <= 48);
  }
  assert.deepEqual(rows[0].options.map(o => o[0]), PART_IDS); assert.deepEqual(rows[2].options.map(o => o[0]), SHOULDER_IDS);
  assert.deepEqual(partsFromRows(rows), { left: "buttons-9-over-stick", right: "stick-buttons", shoulders: "none" });
  assert.equal(partsFromRows([{ id: "layout", value: "full" }]), null, "a phone without the rows does not know parts");
  assert.equal(partsFromRows(null), null);
  // A phone whose side rows list the eight knows them; one with the nine does not, and a
  // combination that needs them says so.
  assert.equal(knowsTwoParts(rows), true);
  assert.equal(knowsTwoParts(rows.map(r => ({ ...r, options: r.options.filter(o => !TWO_PART_IDS.includes(o[0])) }))), false);
  assert.equal(knowsTwoParts([{ id: "layout", value: "full" }]), false); assert.equal(knowsTwoParts(null), false);
  assert.deepEqual(stacked.map(needsTwoParts).filter(v => !v), []); assert.deepEqual(combinations.map(needsTwoParts).filter(Boolean), []);
});

test("two parts on a side: a stick or a D-pad under buttons, or one of those two under the other", () => {
  assert.deepEqual(SECOND_IDS, ["stick", "dpad"]);
  assert.deepEqual(FIRST_IDS, ["dpad", "stick", "buttons-2", "buttons-4", "buttons-6", "buttons-9", "none"]);
  // What a picker offers under each first part, and the part each choice is.
  assert.deepEqual(FIRST_IDS.map(id => [id, under(id)]), [["dpad", ["stick"]], ["stick", ["dpad"]], ["buttons-2", ["stick", "dpad"]], ["buttons-4", ["stick", "dpad"]],
    ["buttons-6", ["stick", "dpad"]], ["buttons-9", ["stick", "dpad"]], ["none", []]]);
  const pairs = FIRST_IDS.flatMap(first => under(first).map(second => pairPart(first, second)));
  assert.deepEqual([...pairs].sort(), ["stick-dpad", "stick-buttons", ...TWO_PART_IDS].sort(), "the ten two-part sides, each offered once");
  for (const id of PART_IDS) assert.deepEqual(under(id).length > 0, FIRST_IDS.includes(id) && id !== "none", id);
  assert.equal(pairPart("buttons-9", "stick"), "buttons-9-over-stick"); assert.equal(pairPart("stick", "buttons-9"), "buttons-9-over-stick", "buttons always sit on top");
  assert.equal(pairPart("stick", "dpad"), "stick-dpad"); assert.equal(pairPart("dpad", "stick"), "dpad-over-stick"); assert.equal(pairPart("buttons-4", "stick"), "stick-buttons");
  for (const [first, second] of [["stick", "stick"], ["buttons-9", "buttons-2"], ["buttons-6", "none"], ["buttons-6", undefined], ["none", "stick"], ["dpad", "wheel"]]) assert.equal(pairPart(first, second), first, first + " with " + second);
  assert.equal(pairPart("wheel", "stick"), null); assert.equal(pairPart("stick-dpad", "stick"), null, "a side that already has two");
  // A side as its two parts, the upper one first.
  const full = normalizeParts(NAMED_PARTS.full), keypad = { left: "none", right: "buttons-9-over-dpad", shoulders: "lr" };
  assert.deepEqual([sideParts(full, "left"), sideParts(full, "right"), sideParts(keypad, "left"), sideParts(keypad, "right"), sideParts({ left: "dpad-over-stick" }, "left"), sideParts({ left: "buttons-6" }, "left")],
    [["stick", "dpad"], ["buttons-4", "stick"], [], ["buttons-9", "dpad"], ["dpad", "stick"], ["buttons-6"]]);
  for (const id of PART_IDS) { const { first, second } = sideChoice({ left: id }, "left"); assert.equal(pairPart(first, second), id, id + " reads back"); }
  assert.deepEqual(sideChoice(full, "left"), { first: "stick", second: "dpad" }); assert.deepEqual(sideChoice(keypad, "left"), { first: "none", second: "none" });
  // The combination a new choice gives: the other side and the shoulders stay.
  assert.deepEqual(withSide(full, "right", "buttons-9", "stick"), { left: "stick-dpad", right: "buttons-9-over-stick", shoulders: "lr-triggers" });
  assert.deepEqual(withSide(full, "left", "stick"), { left: "stick", right: "stick-buttons", shoulders: "lr-triggers" });
  assert.deepEqual(withSide(full, "left", "buttons-2", "dpad"), { left: "buttons-2-over-dpad", right: "stick-buttons", shoulders: "lr-triggers" });
  assert.deepEqual(withSide(keypad, "right", "stick", "stick"), { left: "none", right: "stick", shoulders: "lr" }, "a second part that cannot go under the new first is left out");
  assert.equal(withSide(full, "left", "wheel"), null);
  // Requests: checked as a whole, as before. An unknown side ignores the request.
  assert.deepEqual(normalizeParts({ left: "buttons-9-over-stick", right: "buttons-4" }), { left: "buttons-9-over-stick", right: "buttons-4", shoulders: "lr" });
  assert.equal(normalizeParts({ left: "buttons-9-over-buttons-2", right: "none" }), null); assert.equal(normalizeParts({ left: "stick-over-dpad", right: "none" }), null);
  assert.deepEqual(normalizeParts({ left: "buttons-6-over-stick", right: "none", names: { "part.left.3": "RB", "part.right.1": "X" } }).names, { "part.left.3": "RB" });
  assert.equal(sameParts({ left: "buttons-6-over-stick", right: "none" }, { left: "buttons-6-over-stick", right: "none", shoulders: "lr" }), true);
  assert.equal(namedLayout({ left: "dpad-over-stick", right: "buttons-4", shoulders: "lr" }), null);
  for (const id of ["part-left-2", "part-right-2"]) assert.ok(PART_HELP[id].length <= 160);
  // Views: a phone that does not know the part ignores the request and shows every standard control.
  for (const id of TWO_PART_IDS) assert.equal(partsView({ left: id, right: "buttons-4", shoulders: "lr" }).completeControls, true, id);
  assert.equal(nearestLayout({ left: "none", right: "buttons-2-over-dpad", shoulders: "lr" }), "classic", "everything it sends is on the D-pad layout");
});

test("default targets with two parts on a side: the contract's examples", () => {
  const sends = parts => Object.fromEntries(partsControls(normalizeParts(parts)).map(c => [c.id, c.press ? [c.sends, c.press] : c.sends]));
  // Nine buttons over a stick, and six over a stick: both sticks click; the six (right) chooses first.
  assert.deepEqual(sends({ left: "buttons-9-over-stick", right: "buttons-6-over-stick", shoulders: "lr" }), {
    "part.left.stick": ["stick.left", "stick.left.press"], "part.left.1": null, "part.left.2": null, "part.left.3": null, "part.left.4": null, "part.left.5": null, "part.left.6": null, "part.left.7": null, "part.left.8": null, "part.left.9": null,
    "part.right.stick": ["stick.right", "stick.right.press"], "part.right.1": "face.south", "part.right.2": "face.east", "part.right.3": "trigger.left", "part.right.4": "face.west", "part.right.5": "face.north", "part.right.6": "trigger.right" });
  // A D-pad over a stick beside four buttons: the D-pad, the left stick with L3, the face buttons.
  assert.deepEqual(sends({ left: "dpad-over-stick", right: "buttons-4", shoulders: "lr" }), { "part.left.stick": ["stick.left", "stick.left.press"], "part.left.dpad": "dpad",
    "part.right.1": "face.south", "part.right.2": "face.east", "part.right.3": "face.west", "part.right.4": "face.north" });
  // Two D-pads and one stick: the second D-pad is the right stick; with both sticks it is the D-pad again.
  assert.equal(sends({ left: "dpad-over-stick", right: "buttons-2-over-dpad", shoulders: "lr" })["part.right.dpad"], "stick.right");
  assert.equal(sends({ left: "dpad-over-stick", right: "dpad-over-stick", shoulders: "lr" })["part.right.dpad"], "dpad");
});

// ---- Geometry, worked out here ----------------------------------------------------------------
const EPS = 1e-6;
/** A target as a disc or a leaning box. */
function shapeOf(t, l) {
  if (t.rect) {
    const [x, y, w, h] = t.rect, x0 = Math.max(0, x), y0 = Math.max(0, y), x1 = Math.min(l.width, x + w), y1 = Math.min(l.height, y + h);
    return { box: true, c: [(x0 + x1) / 2, (y0 + y1) / 2], hw: (x1 - x0) / 2, hh: (y1 - y0) / 2, a: 0 };
  }
  if (t.radius) return { c: t.center, r: t.radius };
  return { box: true, c: t.center, hw: t.width / 2, hh: t.height / 2, a: (t.angle || 0) * Math.PI / 180 };
}
const corners = s => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([i, j]) => [s.c[0] + i * s.hw * Math.cos(s.a) - j * s.hh * Math.sin(s.a), s.c[1] + i * s.hw * Math.sin(s.a) + j * s.hh * Math.cos(s.a)]);
/** How deep two shapes overlap (0 or less: they do not). */
function overlap(a, b) {
  if (!a.box && !b.box) return a.r + b.r - Math.hypot(a.c[0] - b.c[0], a.c[1] - b.c[1]);
  if (a.box && b.box) {
    // Separating axes of two boxes.
    let least = Infinity;
    for (const s of [a, b]) for (const angle of [s.a, s.a + Math.PI / 2]) {
      const axis = [Math.cos(angle), Math.sin(angle)], span = k => { const d = corners(k).map(p => p[0] * axis[0] + p[1] * axis[1]); return [Math.min(...d), Math.max(...d)]; };
      const [a0, a1] = span(a), [b0, b1] = span(b);
      least = Math.min(least, Math.min(a1, b1) - Math.max(a0, b0));
    }
    return least;
  }
  const [box, disc] = a.box ? [a, b] : [b, a], dx = disc.c[0] - box.c[0], dy = disc.c[1] - box.c[1];
  const u = dx * Math.cos(box.a) + dy * Math.sin(box.a), v = -dx * Math.sin(box.a) + dy * Math.cos(box.a);
  return disc.r - Math.hypot(Math.max(Math.abs(u) - box.hw, 0), Math.max(Math.abs(v) - box.hh, 0));
}
/** The outline of a part's recess, dish or plate (and a diamond's grooves, which pass its dish). */
function podOutline(e) {
  if (e.plate) {
    const { half, corner } = e.plate, inner = half - corner, points = [];
    for (let k = 0; k < 4; k++) for (let i = 0; i <= 18; i++) { const a = k * Math.PI / 2 + i * Math.PI / 36; points.push([e.center[0] + Math.sign(Math.cos(a + 1e-9)) * inner + Math.cos(a) * corner, e.center[1] + Math.sign(Math.sin(a + 1e-9)) * inner + Math.sin(a) * corner]); }
    return points;
  }
  const radius = e.shape === "diamond" ? Math.max(e.dish, e.spread + e.cap * 1.25) : e.radius;
  return Array.from({ length: 72 }, (_, i) => [e.center[0] + Math.cos(i * Math.PI / 36) * radius, e.center[1] + Math.sin(i * Math.PI / 36) * radius]);
}
const podShape = e => e.plate ? { box: true, c: e.center, hw: e.plate.half, hh: e.plate.half, a: 0 } : { c: e.center, r: e.radius };
/** A pill as two discs and the box between them. */
const pillShapes = (c, length, thickness, angle) => {
  const a = angle * Math.PI / 180, reach = (length - thickness) / 2;
  return [{ box: true, c, hw: reach, hh: thickness / 2, a }, ...[-1, 1].map(k => ({ c: [c[0] + k * reach * Math.cos(a), c[1] + k * reach * Math.sin(a)], r: thickness / 2 }))];
};

/** `dropped`: the sides whose second part this screen may leave out (none unless a test says so). */
function checkLayout(parts, l, where, { builtIn = false, dropped = [] } = {}) {
  const scale = l.screen.scale, floor = l.height - l.screen.bottom;
  assert.equal(l.fit.tight, false, where + ": fits without a target under 44 points");
  assert.deepEqual(l.fit.dropped, dropped, where + ": every part is drawn");
  for (const side of SIDES) {
    assert.equal(l.pods.filter(e => e.side === side).length, sideParts(parts, side).length - (dropped.includes(side) ? 1 : 0), where + ": " + side + " has its parts");
    assert.ok(l.fit[side] <= 1 + EPS && l.fit[side] >= partScaleFloor(parts[side], l.screen) - EPS, where + " " + side + " scale " + l.fit[side]);
    if (parts[side] === "none") assert.equal(l.pods.some(e => e.side === side), false);
  }
  // --- Targets: 44 points, reachable, no two overlapping.
  const targets = padTargets(l), directions = dpadTargets(l);
  assert.equal(new Set(targets.map(t => t.id)).size, targets.length, where + ": target ids are unique");
  for (const t of targets) {
    const s = shapeOf(t, l), size = s.box ? Math.min(s.hw, s.hh) * 2 : s.r * 2;
    if (t.control) assert.ok(size * scale >= 44 - EPS, `${where}: ${t.id} target is ${(size * scale).toFixed(1)} points`);
    else if (["options", "menu.select", "menu.start"].includes(t.id)) assert.ok(s.hh * 2 * scale >= 44 - EPS, where + ": " + t.id + " is 44 points tall");
    assert.equal(hitPad(l, t.center)?.id, t.id, where + ": " + t.id + " is reachable at its centre");
    assert.ok(t.center[0] >= 0 && t.center[0] <= l.width && t.center[1] >= 0 && t.center[1] <= l.height, where + ": " + t.id + " is on screen");
    summary.targets++;
  }
  // Today's four layouts stay exactly as they are: on notched phones their SELECT and START boxes
  // reach a few units into a face button or the right stick (gamepad-layout.test.mjs checks the
  // drawn keys, and hit order decides). The parts layouts never do.
  for (let i = 0; i < targets.length; i++) for (let j = i + 1; j < targets.length; j++) {
    if (builtIn && (!targets[i].control || !targets[j].control)) continue;
    const deep = overlap(shapeOf(targets[i], l), shapeOf(targets[j], l));
    assert.ok(deep <= 1e-4, `${where}: ${targets[i].id} and ${targets[j].id} targets overlap by ${deep.toFixed(2)}`);
    summary.pairs++;
  }
  // The four arrows of each D-pad: 44 points, disjoint, inside their own D-pad's target.
  for (const pad of targets.filter(t => t.kind === "dpad")) {
    const mine = directions.filter(d => d.pad === pad.id);
    assert.equal(mine.length, 4, where);
    for (let i = 0; i < 4; i++) {
      assert.ok(mine[i].width * scale >= 44 - EPS && mine[i].height * scale >= 44 - EPS, where + ": " + mine[i].id);
      assert.equal(hitPad(l, mine[i].center)?.id, pad.id, where + ": " + mine[i].id + " belongs to its D-pad");
      for (const other of mine.slice(i + 1)) assert.ok(Math.abs(mine[i].center[0] - other.center[0]) >= (mine[i].width + other.width) / 2 - EPS || Math.abs(mine[i].center[1] - other.center[1]) >= (mine[i].height + other.height) / 2 - EPS, where);
    }
    // The arrow a thumb lands on is the direction that is sent.
    const names = Object.fromEntries(mine.map(d => [d.id.split(".").at(-1), d]));
    for (const [name, button] of [["up", 12], ["down", 13], ["left", 14], ["right", 15]]) assert.deepEqual(dpadDirections(names[name].center, pad.center, pad.arm), [button], where + " " + name);
  }
  assert.equal(directions.length, targets.filter(t => t.kind === "dpad").length * 4);
  // --- Controls: what the layout says it has is what the two parts have.
  // A second part that is left out leaves its control out; the others send what the whole combination says.
  const expected = partsControls(parts, { body: l.body }).filter(c => !(dropped.includes(c.side) && c.id === `part.${c.side}.${sideParts(parts, c.side)[1]}`));
  assert.deepEqual(l.controls.map(c => c.id).sort(), expected.map(c => c.id).sort(), where);
  for (const c of l.controls) assert.equal(c.sends, expected.find(e => e.id === c.id).sends, where + ": " + c.id + " sends the same");
  for (const c of l.controls) assert.ok(targets.some(t => t.control === c.id && t.id === c.target), where + ": " + c.id + " has a target");
  const shoulderIds = targets.filter(t => /^(shoulder|trigger)\./.test(t.id) && !t.control).map(t => t.id).sort();
  assert.deepEqual(shoulderIds, l.body === "compact" || parts.shoulders === "none" ? [] : parts.shoulders === "lr" ? ["shoulder.left", "shoulder.right"] : ["shoulder.left", "shoulder.right", "trigger.left", "trigger.right"], where);
  assert.equal(targets.some(t => t.id === "menu.select"), l.body === "grip", where);
  // --- Bounds: on the shell with its plastic, inside the safe area, clear of the middle.
  const shell = samplePath(p => traceBody(l, p));
  for (const [x, y] of shell) assert.ok(x >= l.bounds.left - EPS && x <= l.bounds.right + EPS && y >= BODY_MARGIN - EPS && y <= l.bounds.bottom + EPS, where + ": shell stays inside the hardware bounds");
  if (l.body === "grip") for (const left of [true, false]) for (const trigger of l.triggers && l.triggerStyle === "stacked" ? [false, true] : [false]) {
    const flap = samplePath(p => traceShoulder(l, p, left, trigger));
    assert.equal(flap.length > 0, l.shoulderRow !== "none", where + ": shoulder keys are drawn only when the row has them");
    for (const [x, y] of flap) assert.ok(x >= l.bounds.left - EPS && x <= l.bounds.right + EPS && y >= BODY_MARGIN - EPS, where + ": shoulder inside the bounds");
  }
  const middle = [{ box: true, c: [l.lcd[0] + l.lcd[2] / 2, l.lcd[1] + l.lcd[3] / 2], hw: l.lcd[2] / 2, hh: l.lcd[3] / 2, a: 0 }, { c: l.menu, r: l.menuRadius },
    ...[l.select, l.start].filter(Boolean).flatMap(c => pillShapes(c, l.pillLength, l.pillThickness, PILL_ANGLE)),
    ...(l.triggers && l.triggerStyle === "inner" ? [true, false].flatMap(left => { const t = innerTrigger(l, left); return pillShapes(t.center, t.length, t.thickness, t.angle); }) : [])];
  for (const e of l.pods) {
    for (const point of podOutline(e)) {
      assert.ok(inside(shell, point), `${where}: ${e.part} leaves the shell at ${point.map(Math.round)}`);
      assert.ok(edgeDistance(shell, point) >= PLASTIC_CLEARANCE - .08, `${where}: ${e.part} has under 6 units of plastic at ${point.map(Math.round)}`);
      assert.ok(point[0] >= l.screen.side - EPS && point[0] <= l.width - l.screen.side + EPS && point[1] >= 0 && point[1] <= floor + EPS, where + ": " + e.part + " stays in the safe area");
    }
    for (const other of middle) assert.ok(overlap(podShape(e), other) <= 1e-4, where + ": " + e.part + " touches the screen, a small key or a trigger");
    for (const other of l.pods) if (other.side !== e.side) assert.ok(overlap(podShape(e), podShape(other)) <= 1e-4, where + ": the two sides touch");
    // The two parts of a side: the dish, recess, well or plate of one (a plate's rounded corners as
    // they are) stays out of the other's. (The diamond's grooves pass its dish and may reach the
    // stick's well under it, as on the Two sticks layout.)
    const rim = e.plate ? podOutline(e) : Array.from({ length: 72 }, (_, i) => [e.center[0] + Math.cos(i * Math.PI / 36) * e.radius, e.center[1] + Math.sin(i * Math.PI / 36) * e.radius]);
    for (const other of l.pods) if (other.side === e.side && other !== e) for (const point of rim)
      assert.ok(other.plate ? !inside(podOutline(other), point) : Math.hypot(point[0] - other.center[0], point[1] - other.center[1]) >= other.radius - 1e-4, where + ": the two parts of a side touch");
    // Every cap sits inside its dish or plate.
    for (const cap of e.caps || []) assert.ok(overlap({ c: cap.center, r: e.cap }, podShape(e)) >= e.cap * 2 - 1e-4 || e.plate, where);
  }
  // The screen is the built-in size or the room there is, never under 150 units.
  assert.ok(l.lcd[2] >= 150 - EPS, where + ": screen is " + l.lcd[2].toFixed(0) + " wide");
  // Captions: on screen, and never on a control of another part.
  for (const [id, [x, y, w, h]] of Object.entries(padCaptionBoxes(l))) assert.ok(x >= 0 && y >= 0 && x + w <= l.width && y + h <= l.height, where + ": caption " + id);
  summary.layouts++;
  if (l.fit.scaled) summary.scaled++;
  summary.smallest = Math.min(summary.smallest, l.fit.left, l.fit.right);
}

for (const body of ["grip", "compact"]) for (const size of boundedScreens) for (const insets of screenInsets(size)) {
  const name = `${body} body, ${size.join(" x ")}${insets.left ? ", notch" : ""}`;
  test(`every combination fits with 44 point targets, no overlap and inside the shell: ${name}`, () => {
    const screen = screenFit(...size, insets), stats = { layouts: 0, scaled: 0, smallest: 1 };
    for (const parts of combinations) for (const triggerStyle of body === "grip" && parts.shoulders === "lr-triggers" ? ["inner", "stacked"] : ["inner"]) {
      const l = padLayout({ parts, triggerStyle, screen, compact: body === "compact" ? { start: parts.left === "none" } : null }) ;
      const where = `${label(parts)} (${triggerStyle}) on ${name}`;
      if (!l.parts) {
        // A built-in combination: today's layout, covered by gamepad-layout.test.mjs. Check it as parts too.
        assert.ok(namedLayout(parts) && body === "grip", where);
        checkLayout(parts, partsLayout(parts, { screen, triggerStyle, exact: true }), where, { builtIn: true });
      } else {
        assert.equal(l.body, body, where);
        assert.deepEqual(l.parts, parts);
        checkLayout(parts, l, where);
      }
      stats.layouts++; if (l.fit?.scaled) stats.scaled++; stats.smallest = Math.min(stats.smallest, l.fit?.left ?? 1, l.fit?.right ?? 1);
    }
    assert.equal(stats.layouts, body === "grip" ? 243 + 81 : 243);
    summary.byScreen[name] = stats;
  });
}

for (const body of ["grip", "compact"]) for (const size of boundedScreens) for (const insets of screenInsets(size)) {
  const name = `${body} body, ${size.join(" x ")}${insets.left ? ", notch" : ""}`;
  test(`every combination with two parts on a side fits the same way: ${name}`, () => {
    const screen = screenFit(...size, insets), stats = { layouts: 0, scaled: 0, smallest: 1, dropped: 0 };
    for (const parts of stacked) for (const triggerStyle of body === "grip" && parts.shoulders === "lr-triggers" ? ["inner", "stacked"] : ["inner"]) {
      const l = padLayout({ parts, triggerStyle, screen, compact: body === "compact" ? { start: parts.left === "none" } : null }), where = `${label(parts)} (${triggerStyle}) on ${name}`;
      assert.equal(l.body, body, where);
      assert.deepEqual(l.parts, parts);
      assert.equal(l.kind, body === "compact" ? "compact" : "complete", where + ": the short screen");
      // The one case with no room: on the small body of a small or notched 800-wide screen, a
      // D-pad's 44 point arrows do not fit under nine buttons. That D-pad is left out.
      const dropped = body === "compact" ? l.fit.dropped : [];
      for (const side of dropped) { assert.equal(parts[side], "buttons-9-over-dpad", where); stats.dropped++; }
      checkLayout(parts, l, where, { dropped });
      stats.layouts++; if (l.fit.scaled) stats.scaled++; stats.smallest = Math.min(stats.smallest, l.fit.left, l.fit.right);
    }
    assert.equal(stats.layouts, body === "grip" ? stacked.length * 4 / 3 : stacked.length);
    assert.equal(stats.dropped > 0, body === "compact" && (size[0] === 667 || size[0] === 800 && !!insets.left), name + ": " + stats.dropped + " second parts left out");
    summary.byScreen[name + ", two parts on a side"] = stats;
  });
}

test("a second part sits where the Two sticks layout has its own, and is left out where a screen has no room", () => {
  const screen = screenFit(874, 402), full = partsLayout(NAMED_PARTS.full, { screen, engine: true }), near = (a, b, text) => assert.ok(Math.abs(a - b) < 1e-6, text + ": " + a + " and " + b);
  const dish = full.pods.find(e => e.side === "right" && e.type === "buttons"), stick = full.pods.find(e => e.side === "right" && e.type === "stick"), cross = full.pods.find(e => e.type === "dpad"), upperStick = full.pods.find(e => e.side === "left" && e.type === "stick");
  for (const first of ["buttons-2", "buttons-6", "buttons-9"]) {
    const [upper, lower] = partsLayout({ left: "none", right: first + "-over-stick", shoulders: "lr-triggers" }, { screen }).pods;
    assert.deepEqual([upper.role, lower.role, upper.type, lower.type], ["upper", "lower", "buttons", "stick"], first);
    // The buttons where the diamond's dish is, inside its circle; the stick where the right stick is.
    near(upper.center[0], dish.center[0], first + " x"); near(upper.center[1], dish.center[1], first + " y"); assert.ok(upper.radius <= dish.radius + .05 && upper.radius > dish.radius - 1, first + " fills the dish's circle: " + upper.radius);
    for (const cap of upper.caps) assert.ok(Math.hypot(cap.center[0] - dish.center[0], cap.center[1] - dish.center[1]) + upper.cap <= dish.radius, first + ": every cap is inside that circle");
    near(lower.center[0], stick.center[0], "stick x"); near(lower.center[1], stick.center[1], "stick y"); near(lower.well, stick.well, "well"); near(lower.cap, stick.cap, "cap");
  }
  // A D-pad over a stick on the left: the D-pad up and out, the stick where the Two sticks layout has its D-pad.
  const [pad, under] = partsLayout({ left: "dpad-over-stick", right: "none", shoulders: "lr" }, { screen }).pods;
  assert.deepEqual([pad.type, pad.role, under.type, under.role], ["dpad", "upper", "stick", "lower"]);
  near(pad.center[1], upperStick.center[1], "upper y"); near(pad.center[0], upperStick.center[0] - 4, "the smaller D-pad sits 4 units further out");
  near(under.center[0], cross.center[0] - 4, "lower x"); near(under.center[1], cross.center[1], "lower y"); near(pad.recess, cross.recess, "recess"); near(under.well, stick.well, "well");
  // Over a second part the nine's targets are the discs inside its cells; alone they are the cells.
  const paired = partsLayout({ left: "none", right: "buttons-9-over-stick", shoulders: "lr" }, { screen }).controls.find(c => c.id === "part.right.5");
  const single = partsLayout({ left: "none", right: "buttons-9", shoulders: "lr" }, { screen }).controls.find(c => c.id === "part.right.5");
  assert.ok(single.width > 0 && !single.radius); near(paired.radius, paired.element.pitch / 2, "disc"); assert.ok(paired.radius * 2 * screen.scale >= 44);
  // No room: on a small phone's small body, a D-pad's 44 point arrows do not fit under nine buttons.
  const small = screenFit(667, 375), parts = { left: "dpad", right: "buttons-9-over-dpad", shoulders: "none" };
  const l = partsLayout(parts, { screen: small, body: "compact" }), alone = partsLayout({ ...parts, right: "buttons-9" }, { screen: small, body: "compact" });
  assert.deepEqual(l.fit.dropped, ["right"]); assert.equal(l.fit.tight, false);
  assert.deepEqual(l.pods.map(e => [e.side, e.type, e.role]), [["left", "dpad", "single"], ["right", "buttons", "single"]]);
  // The side is laid out as its first part alone would be, and each control sends what the whole combination says.
  assert.deepEqual(l.pods.map(e => [e.center, e.radius]), alone.pods.map(e => [e.center, e.radius]));
  assert.deepEqual(l.controls.map(c => c.id), partsControls(parts, { body: "compact" }).map(c => c.id).filter(id => id !== "part.right.dpad"));
  for (const c of l.controls) assert.equal(c.sends, partsControls(parts, { body: "compact" }).find(e => e.id === c.id).sends, c.id);
  assert.deepEqual(partsFit(parts, 667, 375, { body: "compact" }).dropped, ["right"]);
  // The same phone draws both on the full body, and no ordinary phone leaves anything out there.
  assert.deepEqual(partsLayout(parts, { screen: small }).fit.dropped, []);
  for (const size of [[667, 375], [844, 390], [874, 402], [932, 430], [1180, 820]]) for (const p of stacked) assert.deepEqual(partsFit(p, ...size).dropped, [], label(p) + " on " + size);
  // The two pairs every phone has always had are never left out.
  assert.deepEqual(partsFit({ left: "stick-dpad", right: "stick-buttons", shoulders: "lr-triggers" }, 480, 320).dropped, []);
});

test("fitting: parts are drawn smaller before any target would drop under 44 points, and the layout says so", () => {
  // A phone with a notch and triggers beside the screen: the nine gives way to R2's target.
  const tight = partsLayout({ left: "dpad", right: "buttons-9", shoulders: "lr-triggers" }, { screen: screenFit(874, 402, { left: 62, right: 62, bottom: 21 }) });
  assert.equal(tight.fit.scaled, true); assert.equal(tight.fit.left, 1); assert.ok(tight.fit.right < 1 && tight.fit.right >= .9); assert.equal(tight.fit.why.right, "triggers"); assert.equal(tight.fit.tight, false);
  const nine = tight.pods.find(e => e.shape === "nine");
  assert.ok(Math.abs(nine.cap - 33 * tight.fit.right) < EPS && Math.abs(nine.pitch - 84 * tight.fit.right) < EPS, "caps and pitch shrink together");
  assert.ok(nine.pitch * tight.screen.scale >= 44, "the cells stay over 44 points");
  // The same parts with the triggers above the shoulders have room.
  assert.equal(partsLayout({ left: "dpad", right: "buttons-9", shoulders: "lr-triggers" }, { screen: screenFit(874, 402, { left: 62, right: 62, bottom: 21 }), triggerStyle: "stacked" }).fit.scaled, false);
  // Nothing is scaled on a plain phone, whatever the combination.
  for (const size of [[667, 375], [874, 402], [932, 430]]) for (const parts of combinations) assert.equal(partsFit(parts, ...size).scaled, false, label(parts) + " on " + size);
  // The floor: a scale below which one of the part's targets would be under 44 points.
  const small = screenFit(667, 375);
  assert.ok(Math.abs(partScaleFloor("buttons-9", small) * 84 * small.scale - 44) < EPS);
  assert.ok(Math.abs(partScaleFloor("buttons-6", small) * 85.12 * small.scale - 44) < EPS);
  assert.equal(partScaleFloor("dpad", small), .6);
  assert.equal(partScaleFloor("buttons-2", screenFit(1180, 820)), .5, "never under half size");
  // On a screen too small for 44 point targets at full size, a part is never drawn smaller.
  const tiny = screenFit(480, 320);
  assert.equal(partScaleFloor("buttons-9", tiny), 1);
  // partsFit reports the same thing without a layout in hand.
  assert.deepEqual(partsFit({ left: "dpad", right: "buttons-6", shoulders: "lr" }), { left: 1, right: 1, scaled: false, tight: false, why: {}, dropped: [] });
  assert.equal(partsFit({ left: "dpad", right: "buttons-9", shoulders: "lr-triggers" }, 874, 402, { insets: { left: 62, right: 62, bottom: 21 } }).scaled, true);
});

test("the six mirrors for the left thumb and keeps its names in reading order; the grid and diamond do not mirror", () => {
  const screen = screenFit(874, 402), l = partsLayout({ left: "buttons-6", right: "buttons-6", shoulders: "lr" }, { screen });
  const [left, right] = l.pods, mid = l.width / 2;
  for (let i = 0; i < 6; i++) {
    const a = left.caps[i].center, twin = right.caps[[2, 1, 0, 5, 4, 3][i]].center;
    assert.ok(Math.abs(a[0] - (2 * mid - twin[0])) < 1e-6 && Math.abs(a[1] - twin[1]) < 1e-6, "cap " + (i + 1) + " mirrors");
  }
  for (const pod of [left, right]) {
    // Two rows of three, each reading left to right, the top row above the bottom row.
    for (const row of [0, 3]) assert.ok(pod.caps[row].center[0] < pod.caps[row + 1].center[0] && pod.caps[row + 1].center[0] < pod.caps[row + 2].center[0]);
    for (let i = 0; i < 3; i++) assert.ok(pod.caps[i].center[1] < pod.caps[i + 3].center[1]);
    // Arched: the middle cap of a row is off the line between its ends, toward the top.
    for (const row of [0, 3]) { const [a, b, c] = pod.caps.slice(row, row + 3).map(k => k.center); assert.ok(b[1] < (a[1] + c[1]) / 2 - 4, "row is arched"); }
    // Neighbours in a row are 92 apart; the rows are 90 apart at their middles.
    for (const row of [0, 3]) for (const i of [0, 1]) assert.ok(Math.abs(Math.hypot(pod.caps[row + i].center[0] - pod.caps[row + i + 1].center[0], pod.caps[row + i].center[1] - pod.caps[row + i + 1].center[1]) - 92) < 1e-6);
    assert.ok(Math.abs(Math.hypot(pod.caps[1].center[0] - pod.caps[4].center[0], pod.caps[1].center[1] - pod.caps[4].center[1]) - 90) < 1e-6);
    for (const cap of pod.caps) assert.ok(Math.hypot(cap.center[0] - pod.center[0], cap.center[1] - pod.center[1]) + pod.cap <= pod.dish - 8, "caps sit inside the dish");
  }
  // Right side: the rows rise toward the outer edge. Left side: mirrored.
  assert.ok(right.caps[2].center[1] < right.caps[0].center[1] && left.caps[0].center[1] < left.caps[2].center[1]);
  assert.deepEqual(l.controls.filter(c => c.side === "left").map(c => controlName(c)), ["A", "B", "C", "X", "Y", "Z"]);
  // The nine and the four are the same on both sides.
  for (const part of ["buttons-9", "buttons-4"]) {
    const both = partsLayout({ left: part, right: part, shoulders: "none" }, { screen }).pods;
    both[0].caps.forEach((cap, i) => assert.ok(Math.abs((cap.center[0] - both[0].center[0]) - (both[1].caps[i].center[0] - both[1].center[0])) < 1e-6 && Math.abs(cap.center[1] - both[1].caps[i].center[1]) < 1e-6, part));
  }
  // Two buttons: the lower one inside, the upper one outside, on both sides.
  const two = partsLayout({ left: "buttons-2", right: "buttons-2", shoulders: "none" }, { screen }).pods;
  assert.ok(two[0].caps[0].center[0] > two[0].caps[1].center[0] && two[1].caps[0].center[0] < two[1].caps[1].center[0]);
  for (const pod of two) assert.ok(pod.caps[0].center[1] > pod.caps[1].center[1]);
  // The two-element parts put their upper element outside and their lower one inside.
  const dual = partsLayout({ left: "stick-buttons", right: "stick-dpad", shoulders: "lr" }, { screen }).pods;
  assert.deepEqual(dual.map(e => [e.side, e.type, e.role]), [["left", "buttons", "upper"], ["left", "stick", "lower"], ["right", "stick", "upper"], ["right", "dpad", "lower"]]);
  assert.ok(dual[0].center[0] < dual[1].center[0] && dual[2].center[0] > dual[3].center[0] && dual[0].center[1] < dual[1].center[1] && dual[2].center[1] < dual[3].center[1]);
});

test("frames: one element per side gets the large screen; two elements or triggers beside it get the short one", () => {
  const screen = screenFit(874, 402);
  const tall = partsLayout({ left: "buttons-9", right: "buttons-6", shoulders: "lr" }, { screen });
  assert.equal(tall.kind, "classic"); assert.deepEqual(tall.lcd.slice(2), [236, 160]); assert.equal(tall.triggers, false);
  const short = partsLayout({ left: "stick-dpad", right: "buttons-6", shoulders: "lr" }, { screen });
  assert.equal(short.kind, "complete"); assert.deepEqual(short.lcd.slice(2), [160, 93]); assert.equal(short.partTriggers, undefined);
  const beside = partsLayout({ left: "dpad", right: "buttons-6", shoulders: "lr-triggers" }, { screen });
  assert.equal(beside.kind, "complete"); assert.equal(beside.partTriggers.length, 2); assert.equal(beside.triggerStyle, "inner");
  assert.deepEqual(innerTrigger(beside, true), beside.partTriggers[0]);
  const above = partsLayout({ left: "dpad", right: "buttons-6", shoulders: "lr-triggers" }, { screen, triggerStyle: "stacked" });
  assert.equal(above.kind, "classic"); assert.equal(above.triggerStyle, "stacked"); assert.equal(above.triggers, true);
  // Without triggers nothing is drawn or hit beside the screen, also under the short screen.
  // (The six's C and Z send L2 and R2 here: those are its own buttons, not keys beside the screen.)
  assert.equal(padTargets(short).some(t => t.id.startsWith("trigger.") && !t.control), false);
  assert.deepEqual(padTargets(short).filter(t => t.id.startsWith("trigger.")).map(t => t.control), ["part.right.3", "part.right.6"]);
  // No shoulder keys: no shoulder shapes, no shoulder targets.
  const bare = partsLayout({ left: "dpad", right: "buttons-6", shoulders: "none" }, { screen });
  assert.equal(bare.shoulderRow, "none"); assert.equal(samplePath(p => traceShoulder(bare, p, true)).length, 0);
  assert.equal(padTargets(bare).some(t => t.kind === "shoulder"), false);
  assert.equal(hitPad(bare, [4, 20]), null, "the corner where L was is not a control");
  // The compact body: no shoulder row, no SELECT, START only when asked.
  const compact = padLayout({ parts: { left: "stick", right: "buttons-6", shoulders: "lr-triggers" }, compact: { start: true }, screen });
  assert.equal(compact.kind, "compact"); assert.equal(compact.shoulderRow, "none"); assert.equal(compact.select, null);
  assert.deepEqual(padTargets(compact).filter(t => !t.control).map(t => t.id), ["options", "menu.start"]);
  assert.deepEqual(padTargets(padLayout({ parts: { left: "stick", right: "buttons-6", shoulders: "none" }, compact: {}, screen })).filter(t => !t.control).map(t => t.id), ["options"]);
  assert.ok(Math.abs(compact.pods[1].cap - 38 * .9) < EPS, "parts are drawn at nine tenths on the compact body");
  // An unknown request is ignored: the other options decide, as before.
  assert.equal(padLayout({ parts: { left: "wheel", right: "dpad" }, complete: true, screen }).kind, "complete");
  assert.equal(padLayout({ parts: { left: "wheel", right: "dpad" }, complete: true, screen }).parts, undefined);
  // The settings console takes no parts.
  assert.equal(padLayout({ parts: { left: "dpad", right: "buttons-6", shoulders: "lr" }, console: true, screen }).kind, "console");
});

test("hit tests: a second D-pad, extras and sticks report their own controls", () => {
  const screen = screenFit(874, 402), l = partsLayout({ left: "dpad", right: "dpad", shoulders: "lr" }, { screen });
  const pads = padTargets(l).filter(t => t.kind === "dpad");
  assert.deepEqual(pads.map(t => [t.id, t.control, t.sends]), [["dpad", "part.left.dpad", "dpad"], ["part.right.dpad", "part.right.dpad", "stick.right"]]);
  assert.deepEqual(dpadTargets(l).map(d => d.id), ["dpad.up", "dpad.down", "dpad.left", "dpad.right", "part.right.dpad.up", "part.right.dpad.down", "part.right.dpad.left", "part.right.dpad.right"]);
  const nines = partsLayout({ left: "buttons-9", right: "buttons-9", shoulders: "none" }, { screen }), targets = padTargets(nines);
  assert.equal(targets.filter(t => t.control).length, 18);
  assert.deepEqual(targets.filter(t => t.control && !t.sends).map(t => t.id), [2, 3, 4, 5, 6, 7, 8, 9].map(n => "part.left." + n));
  for (const t of targets.filter(t => t.control)) assert.equal(hitPad(nines, [t.center[0] + 20, t.center[1] - 20])?.id, t.id, "the whole cell is the target");
  const sticks = padTargets(partsLayout({ left: "stick", right: "stick-buttons", shoulders: "lr" }, { screen })).filter(t => t.kind === "stick");
  assert.deepEqual(sticks.map(t => [t.id, t.press, t.travel > 0]), [["stick.left", null, true], ["stick.right", "stick.right.press", true]]);
});

test.after(async () => {
  console.log(JSON.stringify({ parts: summary }));
  if (process.env.PARTS_QA_DIR) await fs.writeFile(process.env.PARTS_QA_DIR + "/sdk-layout.json", JSON.stringify(summary, null, 2) + "\n");
});
