#!/usr/bin/env bash
# Usage: wait-npm-tarballs.sh <package-dir>..., run at the repository root.
# Downloads the tarball of each package's name and version from the registry
# and waits until every one answers 200.
#
# npm lists a version in its metadata before its tarball downloads. On
# 2026-12-06 extension-develop-4.4.4.tgz answered 404 for six minutes after
# `latest` moved, so `npx extension@4.4.4 create` and pnpm installs failed.
# Each round asks for the tarball twice: once with a query that skips the
# CDN cache, which shows what the registry holds, and once at the plain URL
# npm and pnpm fetch, which shows what an install gets. Both must answer 200.
set -u

POLLS="${WAIT_TARBALL_POLLS:-80}"
INTERVAL="${WAIT_TARBALL_INTERVAL:-15}"
REGISTRY="${NPM_TARBALL_REGISTRY:-https://registry.npmjs.org}"
REGISTRY="${REGISTRY%/}"

if [ "$#" -eq 0 ]; then
  echo "No tarball to wait for."
  exit 0
fi

NAMES=()
URLS=()

for DIR in "$@"; do
  if ! SPEC=$(cd "$DIR" 2>/dev/null && node -p "const p = require('./package.json'); p.name + ' ' + p.version" 2>/dev/null); then
    echo "::error::$DIR has no package.json to read a name and version from." >&2
    exit 1
  fi
  NAME=${SPEC% *}
  VER=${SPEC#* }
  NAMES+=("$NAME@$VER")
  # A scoped name keeps its scope in the path but not in the file name.
  URLS+=("$REGISTRY/$NAME/-/${NAME##*/}-$VER.tgz")
done

status_of() {
  curl -sS -L -o /dev/null -w '%{http_code}' --max-time 120 "$1" 2>/dev/null || true
}

PENDING=("${!URLS[@]}")
LAST=()

for ((round = 1; round <= POLLS; round++)); do
  STILL=()
  for i in "${PENDING[@]}"; do
    FRESH=$(status_of "${URLS[$i]}?cache-bust=$(date +%s)-$RANDOM")
    PLAIN=$(status_of "${URLS[$i]}")
    if [ "$FRESH" = "200" ] && [ "$PLAIN" = "200" ]; then
      echo "${NAMES[$i]} tarball downloads."
    else
      LAST[$i]="registry $FRESH, plain URL $PLAIN"
      STILL+=("$i")
    fi
  done

  if [ "${#STILL[@]}" -eq 0 ]; then
    echo "All ${#URLS[@]} tarballs download."
    exit 0
  fi

  PENDING=("${STILL[@]}")

  if [ "$round" -lt "$POLLS" ]; then
    echo "Waiting for ${#PENDING[@]} tarball(s) to download... ($round/$POLLS)"
    sleep "$INTERVAL"
  fi
done

for i in "${PENDING[@]}"; do
  echo "::error::${NAMES[$i]} is listed on npm but its tarball still does not download (${LAST[$i]}): ${URLS[$i]}. Installs of this version fail until it does. Re-run the failed job once it answers 200: every package that already exists is skipped." >&2
done
exit 1
