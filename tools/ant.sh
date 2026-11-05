#!/usr/bin/env sh
# Minimal Ant wrapper: fetches pinned Ant jars (tools/bootstrap.sh) and runs Ant with them.
# Usage: tools/ant.sh -f <build.xml> <target...>
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
sh "$ROOT/tools/bootstrap.sh"
JAVA=java; [ -n "${JAVA_HOME:-}" ] && JAVA="$JAVA_HOME/bin/java"
T="$ROOT/.tools/ant"
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) T=$(cygpath -w "$T");; esac
# only the launcher on -cp: Ant itself and its optional tasks (junit) load from -lib
exec "$JAVA" -cp "$T/ant-launcher-1.10.15.jar" \
  org.apache.tools.ant.launch.Launcher -lib "$T" -noclasspath "$@"
