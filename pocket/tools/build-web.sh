#!/bin/bash
# build-web.sh [file]: the core and all games as one small WebAssembly file, web/pocket.wasm if no other is named (zig is the compiler, nothing is downloaded).
OUT=web/pocket.wasm; [ -n "$1" ] && OUT="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"
cd "$(dirname "$0")/.." || exit 1; export ZIG_GLOBAL_CACHE_DIR="$PWD/build/zig" ZIG_LOCAL_CACHE_DIR="$PWD/build/zig"; mkdir -p build
zig cc -target wasm32-freestanding -std=c11 -O2 -nostdlib -fno-builtin -fno-stack-protector -Wl,--no-entry -Wl,--strip-all -Wl,-z,stack-size=65536 -o "$OUT" web/wasm.c pocket.c catalog.c games/*.c && ls -la "$OUT" | awk '{print $5, "bytes"}'
