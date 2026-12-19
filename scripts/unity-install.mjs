#!/usr/bin/env node
// Opt-in installer for the Controller+ Unity package. It adds one line to a Unity project's Packages/manifest.json
// and nothing else. It never opens Unity, never touches Assets, scenes, input settings or other manifest content.
//
//   node scripts/unity-install.mjs --project <Unity project folder> --tarball <controller-plus-unity-X.Y.Z.tgz>
//   node scripts/unity-install.mjs --project <Unity project folder> --source <folder that holds package.json>
//
// Options:
//   --dry-run              print what would change and write nothing
//   --unpin-input-system   remove a "com.unity.inputsystem" line from the manifest when it names a 1.x version and the
//                          Editor is Unity 6000.7 or newer, which ships its own Input System (6.7.0). A registry pin is
//                          ignored there; a local file: copy of 1.x overrides the built-in one and does not compile.
//                          Without this flag the line is only reported.
//   --remove               take the package line out again
//
// The line written is "plus.controller.input": "file:<path relative to the Packages folder>", which is what Unity
// itself writes for a local tarball or folder. Run it with the Editor closed: the Editor re-reads the manifest when it
// regains focus, but a closed Editor avoids a half-applied state. Safe to run again.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const NAME = "plus.controller.input";
const TESTED = ["6000.7.0f1"];

export function parseEditorVersion(text) {
  const m = /m_EditorVersion:\s*(\d+)\.(\d+)\.(\d+)([a-z]+\d+)?/.exec(text);
  return m ? { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), suffix: m[4] || "", text: `${m[1]}.${m[2]}.${m[3]}${m[4] || ""}` } : null;
}

// The Input System ships inside the Editor from 6000.7 on (version 6.7.0 there). Older versions of the package
// (1.x) do not compile against that Editor, so a pin to one of them breaks the project.
export function inputSystemShipsInEditor(editor) {
  return !!editor && (editor.major > 6000 || (editor.major === 6000 && editor.minor >= 7));
}
// "1.7.0" is a registry pin. "file:../x/com.unity.inputsystem-1.7.0.tgz" is a local copy. Returns the major version
// when it can be read from the value, or null.
export function describePin(value) {
  const text = String(value);
  const local = /^file:/i.test(text);
  const m = local ? /(\d+)\.\d+\.\d+/.exec(path.basename(text)) : /^(\d+)\.\d+\.\d+/.exec(text);
  return { local, major: m ? Number(m[1]) : null };
}

export function relativeManifestPath(packagesDir, target) {
  const rel = path.relative(packagesDir, target);
  if (path.isAbsolute(rel) || /^[A-Za-z]:/.test(rel)) return target.split(path.sep).join("/");
  return rel.split(path.sep).join("/");
}

export function planInstall({ project, tarball, source, remove = false, unpinInputSystem = false }) {
  const notes = [], warnings = [];
  const manifestFile = path.join(project, "Packages", "manifest.json");
  const versionFile = path.join(project, "ProjectSettings", "ProjectVersion.txt");
  if (!fs.existsSync(manifestFile) || !fs.existsSync(versionFile))
    throw new Error(`${project} is not a Unity project folder (needs Packages/manifest.json and ProjectSettings/ProjectVersion.txt). Open the project in Unity once first, or pass the folder that contains Assets.`);
  const raw = fs.readFileSync(manifestFile, "utf8");
  let manifest;
  try { manifest = JSON.parse(raw); } catch (e) { throw new Error(`Packages/manifest.json is not valid JSON (${e.message}). Nothing was changed.`); }
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error("Packages/manifest.json has an unexpected shape. Nothing was changed.");
  manifest.dependencies = manifest.dependencies && typeof manifest.dependencies === "object" ? manifest.dependencies : {};
  const editor = parseEditorVersion(fs.readFileSync(versionFile, "utf8"));
  const deps = manifest.dependencies;
  const before = deps[NAME];

  if (remove) {
    if (before === undefined) notes.push(`${NAME} is not in the manifest. Nothing to remove.`);
    else delete deps[NAME];
  } else {
    let target;
    if (tarball) {
      target = path.resolve(tarball);
      if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile() || !/\.(tgz|tar\.gz)$/.test(target)) throw new Error(`${target} is not a .tgz file.`);
    } else if (source) {
      target = path.resolve(source);
      if (!fs.existsSync(path.join(target, "package.json"))) throw new Error(`${target} has no package.json. Pass the integrations/unity folder.`);
      const pkg = JSON.parse(fs.readFileSync(path.join(target, "package.json"), "utf8"));
      if (pkg.name !== NAME) throw new Error(`${target}/package.json is the package "${pkg.name}", not ${NAME}.`);
    } else throw new Error("Pass --tarball <file.tgz> or --source <folder>.");
    const value = "file:" + relativeManifestPath(path.join(project, "Packages"), target);
    if (before === value) notes.push(`${NAME} already points at ${value}. Nothing to change.`);
    else {
      if (before !== undefined) notes.push(`${NAME} was ${JSON.stringify(before)}; it will be ${JSON.stringify(value)}.`);
      const keys = Object.keys(deps);
      const sorted = keys.every((k, i) => i === 0 || keys[i - 1].localeCompare(k) <= 0);
      if (before !== undefined || !sorted) deps[NAME] = value; // keep an existing position, or append when the file is not alphabetical
      else { const next = {}; let placed = false; for (const k of keys) { if (!placed && k.localeCompare(NAME) > 0) { next[NAME] = value; placed = true; } next[k] = deps[k]; } if (!placed) next[NAME] = value; manifest.dependencies = next; }
    }
  }

  const pin = manifest.dependencies["com.unity.inputsystem"];
  if (pin !== undefined && inputSystemShipsInEditor(editor)) {
    const { local, major } = describePin(pin);
    if (major !== null && major < 6) {
      if (unpinInputSystem) { delete manifest.dependencies["com.unity.inputsystem"]; notes.push(`Removed the "com.unity.inputsystem": ${JSON.stringify(pin)} line. Unity 6000.7 and newer use the Input System that ships inside the Editor (6.7.0).`); }
      else if (local) warnings.push(`Your manifest points com.unity.inputsystem at an old local copy (${pin}). A local copy overrides the Input System inside Unity ${editor.text}, and Input System 1.x does not compile there (its Editor code uses APIs this Editor removed). Remove the line (or run again with --unpin-input-system).`);
      else warnings.push(`Your manifest pins com.unity.inputsystem to ${pin}. Unity ${editor.text} ignores a registry pin that old and uses the Input System inside the Editor (6.7.0), so the line has no effect. You can remove it (--unpin-input-system).`);
    }
  }
  if (!editor) warnings.push("Could not read the Editor version from ProjectSettings/ProjectVersion.txt.");
  else if (!TESTED.includes(editor.text)) warnings.push(`Unity ${editor.text} has not been tested with this package. The package asks for Unity 2021.3 or newer; only ${TESTED.join(", ")} has been run.`);
  const settings = path.join(project, "ProjectSettings", "ProjectSettings.asset");
  if (fs.existsSync(settings)) {
    const handler = /^\s*activeInputHandler:\s*(\d)/m.exec(fs.readFileSync(settings, "utf8"))?.[1];
    if (handler === "0") warnings.push("Active Input Handling is Input Manager (Old). Phone gamepads need Input System Package (New) or Both: Edit > Project Settings > Player > Other Settings > Active Input Handling. This installer does not change it.");
  }
  const out = JSON.stringify(manifest, null, /^\{\n\t/.test(raw) ? "\t" : 2) + (raw.endsWith("\n") ? "\n" : "");
  return { manifestFile, changed: out !== raw, output: out, editor, notes, warnings };
}

function main(argv) {
  const get = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
  const has = n => argv.includes(n);
  const project = get("--project");
  if (!project || has("--help")) {
    console.log("Usage: node scripts/unity-install.mjs --project <Unity project> (--tarball <file.tgz> | --source <folder>) [--dry-run] [--unpin-input-system] [--remove]");
    return project ? 0 : 2;
  }
  try {
    const plan = planInstall({ project: path.resolve(project), tarball: get("--tarball"), source: get("--source"), remove: has("--remove"), unpinInputSystem: has("--unpin-input-system") });
    for (const n of plan.notes) console.log(n);
    for (const w of plan.warnings) console.log("Warning: " + w);
    if (!plan.changed) { console.log("Manifest unchanged."); return 0; }
    if (has("--dry-run")) { console.log("Dry run. Would write " + plan.manifestFile); return 0; }
    const tmp = plan.manifestFile + ".controller-plus.tmp";
    fs.writeFileSync(tmp, plan.output);
    fs.renameSync(tmp, plan.manifestFile);
    console.log("Updated " + plan.manifestFile + ". Open the project in Unity; Package Manager installs the package.");
    return 0;
  } catch (e) { console.error("Error: " + e.message); return 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
