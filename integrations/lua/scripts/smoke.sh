#!/bin/sh
# Reproducible local check of the Lua package: builds the native session library (one build
# process), compares the FFI declarations with the real headers, then plays against a real
# local ControllerHost with SDK Session phones. Needs luajit, node 22 (with `npm ci` done),
# cmake, a C/C++ compiler, OpenSSL 3 and Boost 1.80+ (headers, with the json library).
#
#   integrations/lua/scripts/smoke.sh [scratch dir]
#
# Environment:
#   NATIVE_SESSION_DIR   folder holding the native session source (default: integrations/native-session)
#   CONTROLLER_PLUS_LIBRARY  skip the build and use this built shared library
#   LUA_INCLUDE_DIR      also build and test the C module (for example a LuaJIT include folder)
set -eu
root=$(cd "$(dirname "$0")/../../.." && pwd)
scratch=${1:-${TMPDIR:-/tmp}/controller-plus-lua-smoke}
native=${NATIVE_SESSION_DIR:-$root/integrations/native-session}
mkdir -p "$scratch"
if [ -z "${CONTROLLER_PLUS_LIBRARY:-}" ]; then
  [ -f "$native/CMakeLists.txt" ] || { echo "No native session source at $native. Set NATIVE_SESSION_DIR." >&2; exit 2; }
  cmake -S "$native" -B "$scratch/native" -DCMAKE_BUILD_TYPE=Release >"$scratch/native-configure.log" 2>&1 || { tail -20 "$scratch/native-configure.log"; exit 1; }
  cmake --build "$scratch/native" --target controller_plus_session_shared -j1 >"$scratch/native-build.log" 2>&1 || { tail -30 "$scratch/native-build.log"; exit 1; }
  for ext in dylib so dll; do [ -f "$scratch/native/libcontroller_plus_session.$ext" ] && CONTROLLER_PLUS_LIBRARY="$scratch/native/libcontroller_plus_session.$ext"; done
  [ -n "${CONTROLLER_PLUS_LIBRARY:-}" ] || { echo "The native build produced no shared library." >&2; exit 1; }
fi
export CONTROLLER_PLUS_LIBRARY CONTROLLER_PLUS_LUA_TMP="$scratch"
cd "$root"
echo "== layout"; luajit integrations/lua/tests/check_layout.lua integrations/native/include "$native/include" "$scratch"
echo "== unit";   luajit integrations/lua/tests/unit.lua
echo "== real host (LuaJIT FFI)"
node --test --test-concurrency=1 integrations/lua/tests/session.test.mjs examples/love-dots/tests/game.test.mjs
if [ -n "${LUA_INCLUDE_DIR:-}" ]; then
  cmake -S integrations/lua -B "$scratch/luamod" -DCMAKE_BUILD_TYPE=Release -DLUA_INCLUDE_DIR="$LUA_INCLUDE_DIR" \
    -DCONTROLLER_PLUS_SESSION_INCLUDE="$native/include" -DCONTROLLER_PLUS_SESSION_LIBRARY="$CONTROLLER_PLUS_LIBRARY" >"$scratch/luamod.log" 2>&1 \
    && cmake --build "$scratch/luamod" -j1 >>"$scratch/luamod.log" 2>&1 || { tail -20 "$scratch/luamod.log"; exit 1; }
  echo "== real host (C module)"
  CP_BACKEND=module CP_MODULE_DIR="$scratch/luamod" node --test --test-concurrency=1 integrations/lua/tests/session.test.mjs
fi
echo "Lua smoke test passed."
