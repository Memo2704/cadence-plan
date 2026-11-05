#!/usr/bin/env sh
# Downloads the pinned build/runtime jars listed in tools/deps.txt into .tools/<dir>/
# and verifies their SHA-1. Idempotent: files already present and valid are skipped.
set -eu
ROOT=$(cd "$(dirname "$0")/.." && pwd)
REPO=${MAVEN_REPO_URL:-https://repo1.maven.org/maven2}

sha1() {
  if command -v sha1sum >/dev/null 2>&1; then sha1sum "$1" | cut -c1-40
  else shasum -a 1 "$1" | cut -c1-40; fi
}

grep -v '^#' "$ROOT/tools/deps.txt" | while read -r dir coord sum; do
  [ -z "$dir" ] && continue
  g=$(echo "$coord" | cut -d: -f1); a=$(echo "$coord" | cut -d: -f2); v=$(echo "$coord" | cut -d: -f3)
  dest="$ROOT/.tools/$dir/$a-$v.jar"
  if [ -f "$dest" ] && [ "$(sha1 "$dest")" = "$sum" ]; then continue; fi
  mkdir -p "$ROOT/.tools/$dir"
  url="$REPO/$(echo "$g" | tr . /)/$a/$v/$a-$v.jar"
  echo "bootstrap: $coord"
  curl -sSfL -o "$dest.part" "$url"
  if [ "$(sha1 "$dest.part")" != "$sum" ]; then
    rm -f "$dest.part"; echo "bootstrap: checksum mismatch for $coord" >&2; exit 1
  fi
  mv "$dest.part" "$dest"
done
