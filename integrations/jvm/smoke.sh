#!/bin/sh
# End-to-end smoke run with no IDE: a real Node ControllerHost, the Cli watching it, and one real SDK Session
# phone that joins, taps, holds and leaves. The host token travels only through a pipe; nothing secret is stored.
#   Needs: node 22+, the jar and sample built by ./build.sh sample, GSON_JAR, OUT (same as build.sh).
#   PORT  a free port for the host (default 49030)
# Usage: ./smoke.sh [cli|sample]   cli (default) watches with the command-line tool; sample plays Phone Dots.
set -eu
mode=${1:-cli}
here=$(cd "$(dirname "$0")" && pwd)
JAVA=${JAVA_HOME:+$JAVA_HOME/bin/}java
GSON_JAR=${GSON_JAR:-$HOME/.m2/repository/com/google/code/gson/gson/2.15.0/gson-2.15.0.jar}
OUT=${OUT:-${TMPDIR:-/tmp}/controller-plus-jvm-build}
PORT=${PORT:-49030}
[ -f "$OUT/main/plus/controller/host/Cli.class" ] || { echo "Run ./build.sh sample first (OUT=$OUT)." >&2; exit 1; }
tmp=$(mktemp -d)
hostpid=
# The Node host stops when its stdin ends. A background job gets an empty stdin, so give it a pipe that stays open
# until this script ends, and stop the host by its process id.
cleanup() { trap - EXIT INT TERM; [ -n "$hostpid" ] && kill "$hostpid" 2>/dev/null; [ -n "$hostpid" ] && wait "$hostpid" 2>/dev/null; rm -rf "$tmp"; return 0; }
trap cleanup EXIT INT TERM
mkfifo "$tmp/pipe" "$tmp/stdin"
cd "$here"
PORT=$PORT node node/host.mjs < "$tmp/stdin" > "$tmp/pipe" & hostpid=$!
exec 3> "$tmp/stdin"
if [ "$mode" = sample ]; then
  "$JAVA" -cp "$OUT/main:$OUT/sample:$GSON_JAR" plus.controller.sample.PhoneDots 9 < "$tmp/pipe" > "$tmp/cli.log" 2>&1 & clipid=$!
else
  "$JAVA" -cp "$OUT/main:$GSON_JAR" plus.controller.host.Cli watch --credentials-stdin --seconds 9 < "$tmp/pipe" > "$tmp/cli.log" 2>&1 & clipid=$!
fi
i=0; url=
while [ $i -lt 150 ]; do
  url=$(tr -d '\033' < "$tmp/cli.log" 2>/dev/null | sed -n 's/^.*Players open: //p' | head -1)
  [ -n "$url" ] && break
  i=$((i+1)); sleep 0.1
done
[ -n "$url" ] || { echo "The game never printed its join link:"; cat "$tmp/cli.log"; exit 1; }
{
  printf '{"cmd":"join","id":"a","name":"Ada","join":"%s"}\n' "$url"; sleep 1
  echo '{"cmd":"input","id":"a","buttons":[0]}'; echo '{"cmd":"release","id":"a"}'; sleep 1
  echo '{"cmd":"input","id":"a","buttons":[1]}'; sleep 1
  echo '{"cmd":"leave","id":"a"}'; sleep 1
  echo '{"cmd":"quit"}'
} | node src/test/node/phones.mjs > /dev/null
wait "$clipid" || true
if [ "$mode" = sample ]; then
  # The board is redrawn with screen-clear codes; show only the event lines.
  grep -a -E "^(host |join |leave |resume |feedback )" "$tmp/cli.log" | sed 's/\x1b\[[0-9;]*[A-Za-z]//g'
  grep -a -q "^join   p1 Ada" "$tmp/cli.log" && grep -a -q "feedback p1 dash0 played" "$tmp/cli.log" && grep -a -q "^leave  p1" "$tmp/cli.log" \
    && echo "SMOKE OK (sample)" || { echo "SMOKE FAILED"; exit 1; }
else
  grep -v "^Players open:" "$tmp/cli.log"
  grep -q "^join " "$tmp/cli.log" && grep -q "press  p1 SOUTH" "$tmp/cli.log" && grep -q "press  p1 EAST" "$tmp/cli.log" && grep -q "^leave " "$tmp/cli.log" \
    && echo "SMOKE OK" || { echo "SMOKE FAILED"; exit 1; }
fi
