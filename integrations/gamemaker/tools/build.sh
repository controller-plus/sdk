#!/bin/sh
# Build the desktop library for this machine into a scratch folder.
# Usage: build.sh <scratch-folder>   -> <scratch>/libcontroller_plus_gm.dylib (macOS) or .so (Linux)
set -e
here=$(cd "$(dirname "$0")/.." && pwd)
mkdir -p "$1"
case "$(uname -s)" in
  Darwin) out="$1/libcontroller_plus_gm.dylib"; flags="-dynamiclib" ;;
  Linux)  out="$1/libcontroller_plus_gm.so"; flags="-shared -fPIC" ;;
  *) echo "Build on Windows with CMake: cmake -S native -B <scratch> && cmake --build <scratch> --config Release" >&2; exit 1 ;;
esac
${CC:-cc} -std=c99 -O2 -Wall -Wextra -Wno-unused-function -fvisibility=hidden $flags -o "$out" \
  "$here/native/controller_plus_gm.c" -I"$here/../native/include" -lm
echo "$out"
