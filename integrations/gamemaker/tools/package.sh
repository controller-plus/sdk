#!/bin/sh
# Zip a staged copy of the Phone Dots project with the Desktop library built for this machine.
# Usage: package.sh <scratch-folder>   -> <scratch>/ControllerPlus-GameMaker.zip
#
# Optional: with GameMaker's own ProjectTool it also exports the importable Local Package
# (Tools > Import Local Package) holding only the SDK: the ControllerPlus extension and the ControllerPlusAPI script.
#   PROJECT_TOOL=/path/to/ProjectTool package.sh <scratch-folder>   -> <scratch>/ControllerPlus.yymps
# If PROJECT_TOOL is unset, the standard GameMaker.app locations are tried; without a tool only the zip is made.
# ProjectTool ships with GameMaker (Contents/MacOS/<arch>/packages/project-tool-osx-<arch>/ProjectTool). It is not
# redistributed here and needs no sign-in, but it is slow (a minute or two).
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
out=$(cd "$1" && pwd)
lib=$("$here/tools/build.sh" "$out")
"$here/tools/stage.sh" "$out/stage" "$lib"
cp "$here/LICENSE.md" "$here/README.md" "$out/stage/"
(cd "$out/stage" && rm -f ../ControllerPlus-GameMaker.zip && zip -qr ../ControllerPlus-GameMaker.zip .)
echo "$out/ControllerPlus-GameMaker.zip"

tool=${PROJECT_TOOL:-}
if [ -z "$tool" ]; then
  for c in "$HOME/Applications/GameMaker.app" /Applications/GameMaker.app; do
    for a in arm64 x86_64; do
      p="$c/Contents/MacOS/$a/packages/project-tool-osx-$([ "$a" = arm64 ] && echo arm64 || echo x64)/ProjectTool"
      [ -x "$p" ] && { tool=$p; break 2; }
    done
  done
fi
if [ -z "$tool" ] || [ ! -x "$tool" ]; then
  echo "No ProjectTool found: skipped the .yymps (set PROJECT_TOOL to GameMaker's ProjectTool)." >&2
  exit 0
fi
version=$(node -p "require('$here/extension/version.json').version")
# ProjectTool's loader sometimes crashes outright (a .NET access violation); the same input works on a retry.
n=0
while :; do
  n=$((n + 1))
  rm -f "$out/ControllerPlus.yymps"
  if "$tool" EXPORT "SOURCE=$out/stage/PhoneDots/PhoneDots.yyp" "DESTINATION=$out/ControllerPlus.yymps" \
    PACKAGETYPE=Package PACKAGEID=plus.controller.gamepad PACKAGENAME=ControllerPlus "PACKAGEVERSION=$version" \
    'PUBLISHERNAME=All Blue LLC' 'INCLUDERESOURCES=ControllerPlus,ControllerPlusAPI' INCLUDEPREFABS=False > "$out/projecttool.log" 2>&1 \
    && [ -s "$out/ControllerPlus.yymps" ]; then break; fi
  [ "$n" -ge 4 ] && { tail -20 "$out/projecttool.log" >&2; echo "ProjectTool failed $n times." >&2; exit 1; }
  echo "ProjectTool failed (attempt $n), retrying." >&2
done
echo "$out/ControllerPlus.yymps"
