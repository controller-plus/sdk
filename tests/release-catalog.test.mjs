// Release catalogue checks: one version across every engine package, the npm archive's file list,
// the Unity package metadata and the links in the catalogue pages. Source checkout only: the pack
// and git checks skip themselves when there is no .git folder (an installed archive).
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const read = file => readFile(path.join(root, file), "utf8");
const json = async file => JSON.parse(await read(file));
const isCheckout = existsSync(path.join(root, ".git"));
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }).split("\n").filter(Boolean);
const pkg = await json("package.json");
const version = pkg.version;

test("every engine package declares the SDK version, or a documented exception", async () => {
  const same = async (file, pattern) => {
    const match = (await read(file)).match(pattern);
    assert.ok(match, `${file}: version not found`);
    assert.equal(match[1], version, file);
  };
  await same("integrations/haxe/haxelib.json", /"version":\s*"([^"]+)"/);
  await same("integrations/jvm/pom.xml", /<artifactId>controller-plus-host<\/artifactId>\s*<version>([^<]+)</);
  await same("integrations/jvm/build.sh", /^VERSION=(\S+)/m);
  await same("integrations/lua/controller_plus/init.lua", /version = "([^"]+)"/);
  await same("integrations/dotnet/src/ControllerPlus.Host/ControllerPlus.Host.csproj", /<Version>([^<]+)</);
  await same("integrations/dotnet/tests/package-consumer/PackageConsumer.csproj", /<ControllerPlusVersion[^>]*>([^<]+)</);
  await same("integrations/python/pyproject.toml", /^version\s*=\s*"([^"]+)"/m);
  await same("integrations/godot/addons/controller_plus/plugin.cfg", /^version="([^"]+)"/m);
  assert.equal((await json("integrations/unity/package.json")).version, version);
  assert.equal((await json("integrations/unreal/ControllerPlus/ControllerPlus.uplugin")).VersionName, version);
  // Construct versions have four parts: the SDK version plus a revision. The build refuses anything else.
  assert.match((await json("integrations/construct/addon/addon.json")).version, new RegExp(`^${version.replaceAll(".", "\\.")}\\.\\d+$`));
  assert.match(await read("integrations/construct/sample/build-project.mjs"), new RegExp(`version: "${version.replaceAll(".", "\\.")}\\.\\d+"`));
  // GameMaker's extension is its own package with its own number, set in one file.
  assert.match((await json("integrations/gamemaker/extension/version.json")).version, /^\d+\.\d+\.\d+$/);
  assert.match(await read("integrations/gamemaker/README.md"), /PACKAGEVERSION=0\.1\.0/);
  for (const file of ["integrations/haxe/README.md", "integrations/jvm/README.md", "integrations/dotnet/README.md"]) {
    const stale = (await read(file)).match(/\b0\.\d+\.\d+\b/g)?.filter(v => v !== version && /^0\.2\d\./.test(v));
    assert.deepEqual(stale || [], [], `${file} names another SDK version`);
  }
});

test("the Unity package keeps its identity, dependency, links and .meta inventory", async () => {
  const unity = await json("integrations/unity/package.json");
  assert.equal(unity.name, "plus.controller.input");
  assert.equal(unity.dependencies["com.unity.inputsystem"], "1.7.0");
  assert.equal(unity.documentationUrl, "https://controller.plus/docs/unity.html");
  assert.equal(unity.changelogUrl, "https://controller.plus/docs/changelog.html");
  if (!isCheckout) return;
  const tracked = new Set(git("ls-files", "integrations/unity"));
  for (const file of tracked) {
    if (file.endsWith(".meta") || file.includes("~/")) continue;
    // Unity needs a .meta for every file and folder it imports; folders ending in ~ are hidden from it.
    const parts = file.split("/");
    for (let i = 3; i <= parts.length; i++) assert.ok(tracked.has(parts.slice(0, i).join("/") + ".meta"), `${parts.slice(0, i).join("/")} has no .meta`);
  }
});

const REQUIRED = [
  "package.json", "README.md", "CHANGELOG.md", "LICENSE.md", "SECURITY.md",
  "docs/index.md", "docs/integrations.md", "docs/agents.md", "docs/dotnet.md", "docs/unity.md",
  "docs/practice.md", "web/practice.mjs", "web/pocket.mjs",
  "scripts/unity-smoke.mjs", "scripts/unity-webgl-smoke.mjs",
  "integrations/unity/package.json", "integrations/unity/Runtime/ControllerPlusInput.cs",
  "integrations/unity/Tests~/SmokeFixture/Assets/Editor/ControllerPlusSmokeEntry.cs",
  "integrations/unity/Tests~/WebGLFixture/Assets/Editor/ControllerPlusWebGLBuild.cs",
  "integrations/dotnet/src/ControllerPlus.Host/ControllerPlus.Host.csproj", "integrations/dotnet/adapters/Xna/PhoneGamePads.cs",
  "integrations/dotnet/tests/node/driver.mjs", "integrations/dotnet/Directory.Build.props",
  "integrations/construct/addon/addon.json", "integrations/construct/scripts/build.mjs", "integrations/construct/sample/build-project.mjs",
  "integrations/gamemaker/extension/version.json", "integrations/gamemaker/tools/launch.mjs", "integrations/gamemaker/native/controller_plus_gm.c",
  "integrations/gamemaker/PhoneDots/PhoneDots.yyp",
  "integrations/haxe/haxelib.json", "integrations/haxe/src/controllerplus/Sdk.hx",
  "integrations/jvm/build.sh", "integrations/jvm/pom.xml", "integrations/jvm/node/host.mjs",
  "integrations/lua/controller_plus/init.lua", "integrations/lua/CMakeLists.txt",
  "integrations/native-session/CMakeLists.txt", "integrations/native-session/include/controller_plus_session.h",
  "examples/native-session/README.md", "examples/love-dots/main.lua",
];

test("the npm archive carries every distributable file and no build output, unintended binaries or secrets", { skip: !isCheckout, timeout: 120000 }, () => {
  const packed = JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--json", "--ignore-scripts"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 }))[0];
  const files = packed.files.map(f => f.path);
  const set = new Set(files);
  assert.equal(packed.version, version);
  for (const file of REQUIRED) assert.ok(set.has(file), `archive is missing ${file}`);
  // The browser loads this one runtime module on demand. No engine builds belong here.
  assert.deepEqual(files.filter(f => f.endsWith(".wasm")), ["web/pocket.wasm"]);
  // Every tracked file under the engine packages, samples and the Unity scripts ships. The only
  // deliberate gaps are the demo-game PNGs and the root pictures, which the site serves itself, and .gitignore files, which npm never packs.
  const roots = /^(integrations\/|examples\/|scripts\/unity-|docs\/)/;
  const deliberate = /^(examples\/games\/assets\/|assets\/.*\.png$|.*\/\.gitignore$)/; // npm never packs .gitignore files
  const missing = git("ls-files").filter(f => roots.test(f) && !deliberate.test(f) && !set.has(f));
  assert.deepEqual(missing, [], "tracked distributable files missing from the archive");
  // Nothing in those trees ships unless git tracks it, so build output cannot creep in.
  const tracked = new Set(git("ls-files"));
  const untracked = files.filter(f => /^(integrations|examples|scripts|docs|tests)\//.test(f) && !tracked.has(f));
  assert.deepEqual(untracked, [], "archive files git does not track");
  const forbidden = /(^|\/)(\.git|\.env(\..*)?|node_modules\/node_modules|obj|bin)(\/|$)|\.(dylib|so|dll|jar|nupkg|c3addon|yymps|class|pdb|pem|key|p12|jks|keystore|pyc|log)$/;
  const nested = files.filter(f => /^(integrations|examples|scripts|docs|tests|src|web|adapters)\//.test(f) && (forbidden.test(f) || /\/(build|dist|node_modules)\//.test(f)));
  assert.deepEqual(nested, [], "build output, binaries or secrets in the archive");
  // The runtime dependencies are bundled, as real files.
  for (const dep of pkg.bundleDependencies) assert.ok(set.has(`node_modules/${dep}/package.json`), `bundled ${dep}`);
  assert.ok(!files.some(f => f.startsWith(".github/") || f === "AGENTS.md" || f === "CLAUDE.md" || f.startsWith(".githooks/")), "repository-only files ship");
});

test("package.json files keeps the exclusions that stop generated output shipping", () => {
  const files = pkg.files;
  for (const rule of ["!integrations/dotnet/**/bin", "!integrations/dotnet/**/obj", "!**/node_modules/**", "!**/.env", "!**/.env.*", "!**/*.dylib", "!**/*.jar", "!**/*.nupkg", "!**/*.c3addon", "!**/*.yymps"]) {
    assert.ok(files.includes(rule), `files lacks ${rule}`);
  }
  for (const rule of ["integrations/dotnet", "integrations/construct", "integrations/gamemaker", "integrations/unity/Tests~", "scripts/unity-*.mjs"]) {
    assert.ok(files.includes(rule), `files lacks ${rule}`);
  }
});

// Documentation. The site serves SDK files at /sdk/ from a fixed set of folders, and a link to a
// file git does not track stops its build, so the pages may only link to tracked files.
const slug = heading => heading.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*]/g, "").replace(/[^\p{L}\p{N}\s_-]/gu, "").trim().replace(/\s/g, "-");
// The site's own anchors replace every run of punctuation with one hyphen ("Python 3.10+" is #python-3-10); GitHub drops it.
const siteSlug = heading => heading.toLowerCase().replace(/<[^>]+>/g, "").replace(/[`*]/g, "").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "");
async function anchors(file) {
  const text = await read(file);
  const headings = [...text.replace(/```[\s\S]*?```/g, "").matchAll(/^#{1,6}\s+(.+)$/gm)].map(m => m[1]);
  return new Set([...headings.map(slug), ...headings.map(siteSlug), ...[...text.matchAll(/<a id="([^"]+)"/g)].map(m => m[1])]);
}
const OWNED = ["README.md", "docs/index.md", "docs/integrations.md", "docs/agents.md", "docs/sdk-protocol.md", "docs/compatibility.md"];

test("catalogue pages link only to files that exist and anchors that exist", { skip: !isCheckout }, async () => {
  const tracked = new Set(git("ls-files"));
  const served = /^(?:(?:src|web|assets|vendor|adapters|schema|examples|integrations|testing)\/|(?:LICENSE|README|CHANGELOG)\.md$)/;
  const problems = [];
  for (const page of OWNED) {
    const dir = path.posix.dirname(page);
    const text = (await read(page)).replace(/```[\s\S]*?```/g, "");
    for (const [, target] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(https?:|mailto:)/.test(target)) continue;
      const [file, anchor] = target.split("#");
      const resolved = file ? path.posix.normalize(path.posix.join(dir, file)) : page;
      if (!tracked.has(resolved)) { problems.push(`${page} -> ${target}: no such tracked file`); continue; }
      if (page.startsWith("docs/") && file.startsWith("../") && !served.test(resolved)) problems.push(`${page} -> ${target}: the site does not serve it`);
      if (anchor && resolved.endsWith(".md") && !(await anchors(resolved)).has(anchor)) problems.push(`${page} -> ${target}: no such heading`);
    }
  }
  assert.deepEqual(problems, []);
});

test("catalogue pages have no duplicate headings, the agents heading and one entry per engine", async () => {
  for (const page of ["docs/index.md", "docs/integrations.md", "docs/agents.md", "README.md"]) {
    const headings = [...(await read(page)).replace(/```[\s\S]*?```/g, "").matchAll(/^(#{1,6})\s+(.+)$/gm)].map(m => m[0]);
    assert.deepEqual(headings.filter((h, i) => headings.indexOf(h) !== i), [], `${page} repeats a heading`);
  }
  assert.equal((await read("docs/agents.md")).split("\n## Pick the integration\n").length, 2, "the site generator inserts its Unity section before this heading");

  const index = await read("docs/index.md");
  const engines = {
    Unity: "](unity.md)", Godot: "](godot.md)", Unreal: "unreal-engine-5", Python: "](python.md)", "C/C++ session": "integrations/native-session/README.md",
    Lua: "integrations/lua/README.md", JVM: "integrations/jvm/README.md", ".NET": "](dotnet.md)", Haxe: "integrations/haxe/README.md",
    GameMaker: "integrations/gamemaker/README.md", Construct: "integrations/construct/README.md",
  };
  for (const [name, link] of Object.entries(engines)) assert.equal(index.split(link).length - 1, 1, `docs/index.md links ${name} once`);
  // Unity is the first engine route on the start page.
  const lines = index.split("\n").filter(l => l.startsWith("- ["));
  const firstEngine = lines.findIndex(l => /\]\((unity\.md|godot\.md|python\.md|\.\.\/integrations)/.test(l) || l.includes("unreal"));
  assert.match(lines[firstEngine], /\[Unity\]\(unity\.md\)/);
  assert.doesNotMatch(index, /no Editor or build validation|never exported|no export\./i);

  const integrations = await read("docs/integrations.md");
  const readiness = integrations.slice(integrations.indexOf("## Engine readiness"), integrations.indexOf("## Shared setup"));
  for (const label of ["Phaser", "Godot", "Python / pygame", "C/C++", "Unity", "Unreal", "C/C++ session", "Lua, LuaJIT and LÖVE", "JVM", ".NET", "Haxe", "GameMaker", "Construct 3"]) {
    assert.ok(readiness.includes(`- **${label}`), `readiness has no entry for ${label}`);
  }
  assert.doesNotMatch(readiness, /never tested|were recorded on 6–7 November 2026, with SDK 0\.2\.3 and 0\.3\.0, and have not been repeated in the engines/);
});

test("catalogue prose has no em dash, and the changelog opens with this release", async () => {
  for (const page of [...OWNED, "CHANGELOG.md"]) {
    const text = await read(page);
    const scope = page === "CHANGELOG.md" ? text.slice(0, text.indexOf("\n## 0.22.0")) : text;
    assert.ok(!scope.includes("—"), `${page} has an em dash`);
  }
  const changelog = await read("CHANGELOG.md");
  assert.match(changelog.split("\n").find(l => l.startsWith("## ")), new RegExp(`^## ${version.replaceAll(".", "\\.")} \\(\\d+ \\w+ 20\\d\\d\\)$`));
  assert.ok(!/^## Unreleased/m.test(changelog), "the Unreleased section was folded into the release");
  for (const engine of ["Unity", "Native C/C++", "Lua", "JVM", ".NET", "Haxe", "GameMaker", "Construct 3"]) {
    assert.ok(changelog.slice(0, changelog.indexOf("\n## 0.22.0")).includes(`**${engine}`), `changelog covers ${engine}`);
  }
});
