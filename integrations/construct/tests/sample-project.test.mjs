// The Phone Dots .c3p is built by sample/build-project.mjs. These checks need no editor: the file is a valid zip, the build is
// reproducible, and every Controller+ condition and action in its event sheet is one the add-on really declares, with every
// parameter present. (The real editor opening, exporting and saving the file is recorded in the QA report.)
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { files, eventSheet, buildProject } from "../sample/build-project.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const aces = JSON.parse(readFileSync(path.join(here, "../addon/aces.json"), "utf8"));
const addon = JSON.parse(readFileSync(path.join(here, "../addon/addon.json"), "utf8"));
const declared = (kind) => Object.fromEntries(Object.values(aces).flatMap((cat) => cat[kind].map((a) => [a.id, a])));

test("the sample project builds to the same bytes twice and is a valid zip", () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "cp-sample-"));
  try {
    const a = readFileSync(buildProject({ out: path.join(dir, "a") })), b = readFileSync(buildProject({ out: path.join(dir, "b") }));
    assert.ok(a.equals(b));
    execFileSync("unzip", ["-tq", path.join(dir, "a/controller-plus-phone-dots.c3p")]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the sample project names the add-on by its real id and version", () => {
  const project = JSON.parse(files().find(([n]) => n === "project.c3proj")[1]);
  const used = project.usedAddons.find((u) => u.id === "ControllerPlus_Phones");
  assert.equal(used.version, addon.version);
  assert.equal(used.author, addon.author);
  assert.equal(files().filter(([n]) => n.startsWith("objectTypes/") && JSON.parse(files().find(([m]) => m === n)[1])["plugin-id"] === addon.id).length, 1);
  const text = files().map(([, d]) => d.toString("latin1")).join("");
  assert.ok(!/hostToken|token=|Bearer|\/Users\//.test(text), "no credential or machine path in the project");
});

test("every Controller+ condition, action and parameter in the sample event sheet exists in the add-on", () => {
  const conditions = declared("conditions"), actions = declared("actions");
  const seen = { cond: 0, act: 0 };
  const walk = (events) => { for (const e of events) {
    for (const [kind, table, list] of [["cond", conditions, e.conditions || []], ["act", actions, e.actions || []]])
      for (const c of list) {
        if (c.objectClass !== "Phones") continue;
        const spec = table[c.id]; assert.ok(spec, `${c.objectClass}.${c.id} is declared in aces.json`);
        assert.deepEqual(Object.keys(c.parameters || {}).sort(), (spec.params || []).map((p) => p.id).sort(), `${c.id} parameters`);
        seen[kind]++;
      }
    walk(e.children || []);
  } };
  walk(eventSheet("http://127.0.0.1:49070").events);
  assert.ok(seen.cond >= 6 && seen.act >= 7, JSON.stringify(seen));
});

test("the sample opens the local room, shows players and input, and gives targeted feedback", () => {
  const used = new Set(), walk = (events) => { for (const e of events) { for (const x of [...(e.conditions || []), ...(e.actions || [])]) if (x.objectClass === "Phones") used.add(x.id); walk(e.children || []); } };
  walk(eventSheet("http://127.0.0.1:49070").events);
  for (const id of ["open-local-room-from-url", "on-room-ready", "show-qr-overlay", "on-player-joined", "on-action-pressed", "set-gamepad", "play-cue", "rumble", "show-choices", "show-message", "on-player-event"])
    assert.ok(used.has(id), id);
});
