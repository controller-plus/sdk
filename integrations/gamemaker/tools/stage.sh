#!/bin/sh
# Stage PhoneDots with a built native library and a regenerated extension descriptor.
# Usage: stage.sh <out-folder> [path-to-libcontroller_plus_gm.dylib]
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
rm -rf "$1/PhoneDots"; mkdir -p "$1"
cp -R "$here/PhoneDots" "$1/PhoneDots"
ext="$1/PhoneDots/extensions/ControllerPlus"
# Build-output ignore rules do not belong in the staged copy; the SDK license travels inside the extension folder
# so a package exported from this folder carries it.
rm -f "$ext/.gitignore"
cp "$here/LICENSE.md" "$ext/LICENSE.md"
[ -n "$2" ] && cp "$2" "$ext/"
node "$here/tools/generate-extension.mjs" "$ext" "$(node -p "require('$here/extension/version.json').version")"
