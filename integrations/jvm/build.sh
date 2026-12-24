#!/bin/sh
# No-IDE build for the JVM host client. Needs JDK 11+ (tests need 21) and the Gson jar.
#   GSON_JAR   path to gson-2.15.0.jar   (default: the Maven local repository copy)
#   OUT        build directory           (default: a new folder under the system temp directory)
#   JAVA_HOME  optional JDK to use
# Usage: ./build.sh jar | sample | test | all
set -eu
here=$(cd "$(dirname "$0")" && pwd)
JAVAC=${JAVA_HOME:+$JAVA_HOME/bin/}javac
JAVA=${JAVA_HOME:+$JAVA_HOME/bin/}java
JAR=${JAVA_HOME:+$JAVA_HOME/bin/}jar
GSON_JAR=${GSON_JAR:-$HOME/.m2/repository/com/google/code/gson/gson/2.15.0/gson-2.15.0.jar}
OUT=${OUT:-${TMPDIR:-/tmp}/controller-plus-jvm-build}
VERSION=0.36.0
[ -f "$GSON_JAR" ] || { echo "Gson 2.15.0 not found at $GSON_JAR. Set GSON_JAR (Maven coordinates com.google.code.gson:gson:2.15.0)." >&2; exit 1; }
mkdir -p "$OUT"
step=${1:-all}

build_main() {
  rm -rf "$OUT/main" && mkdir -p "$OUT/main"
  # -proc:none: no annotation processors are loaded or run. One javac process, one thread.
  "$JAVAC" --release 11 -proc:none -Xlint:all,-classfile -encoding UTF-8 -cp "$GSON_JAR" -d "$OUT/main" $(find "$here/src/main/java" -name '*.java')
  "$JAR" --create --file "$OUT/controller-plus-host-$VERSION.jar" -C "$OUT/main" .
  echo "built $OUT/controller-plus-host-$VERSION.jar"
}
build_sample() {
  rm -rf "$OUT/sample" && mkdir -p "$OUT/sample"
  "$JAVAC" --release 11 -proc:none -Xlint:all,-classfile -encoding UTF-8 -cp "$OUT/main:$GSON_JAR" -d "$OUT/sample" $(find "$here/src/sample/java" -name '*.java')
  echo "built sample in $OUT/sample"
}
build_test() {
  rm -rf "$OUT/test" && mkdir -p "$OUT/test"
  "$JAVAC" --release 21 -proc:none -Xlint:all,-classfile -encoding UTF-8 -cp "$OUT/main:$OUT/sample:$GSON_JAR" -d "$OUT/test" $(find "$here/src/test/java" -name '*.java')
}
run_test() {
  "$JAVA" -Dcp.jvm.dir="$here" -Dcp.out="$OUT" -cp "$OUT/test:$OUT/main:$OUT/sample:$GSON_JAR" plus.controller.host.TestMain "$@"
}
case "$step" in
  jar) build_main ;;
  sample) build_main; build_sample ;;
  test) build_main; build_sample; build_test; shift; run_test "$@" ;;
  all) build_main; build_sample; build_test; run_test ;;
  *) echo "Usage: $0 jar | sample | test | all" >&2; exit 2 ;;
esac
