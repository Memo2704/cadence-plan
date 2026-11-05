# Shared helpers for dev.sh / run.sh (sourced, not executed).
JAVA=java
[ -n "${JAVA_HOME:-}" ] && JAVA="$JAVA_HOME/bin/java"

require_tools() {
  if ! "$JAVA" -version >/dev/null 2>&1; then
    echo "Falta Java 17 o superior (JDK). Instálalo o define JAVA_HOME." >&2; exit 1
  fi
  v=$("$JAVA" -version 2>&1 | head -1 | sed -E 's/.*version "([0-9]+).*/\1/')
  if [ "$v" -lt 17 ] 2>/dev/null; then echo "Se necesita Java 17+, encontrado $v" >&2; exit 1; fi
  if ! command -v node >/dev/null 2>&1; then echo "Falta Node.js 18 o superior." >&2; exit 1; fi
}

wait_for_backend() {
  i=0
  until curl -sf "http://127.0.0.1:$1/api/health" >/dev/null 2>&1; do
    i=$((i + 1))
    if [ $i -gt 60 ]; then echo "El backend no respondió en el puerto $1" >&2; exit 1; fi
    sleep 1
  done
}

open_browser() {
  [ -n "${CADENCE_NO_BROWSER:-}" ] && return 0
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then open "$1"
  elif command -v cmd.exe >/dev/null 2>&1; then cmd.exe /c start "" "$1"
  else echo "Abre $1 en el navegador"; fi
}
