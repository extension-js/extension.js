#!/usr/bin/env bash
# Usage: verify-npm-publishes.sh <dist-tag> <package-dir>..., run at the
# repository root after the packages were published. Waits for every one at
# once with verify-npm-publish.sh, so the slowest sets the wait, not the sum.
#
# Each line is printed as it comes, led by its package folder. When a package
# fails, its whole log is printed again in a group with its annotations bare,
# so the reason is one click away. Any failure fails the step.
set -u

TAG="${1:?usage: verify-npm-publishes.sh <dist-tag> <package-dir>...}"
shift

if [ "$#" -eq 0 ]; then
  echo "No package to verify."
  exit 0
fi

HERE=$(cd "$(dirname "$0")" && pwd)
LOGS=$(mktemp -d)
PIDS=()
DIRS=()

for DIR in "$@"; do
  LOG="$LOGS/$(echo "$DIR" | tr '/' '_').log"
  (
    cd "$DIR" || exit 1
    bash "$HERE/verify-npm-publish.sh" "$TAG" 2>&1 | tee "$LOG" | sed "s|^|[$DIR] |"
    exit "${PIPESTATUS[0]}"
  ) &
  PIDS+=("$!")
  DIRS+=("$DIR")
done

FAILED=0

for i in "${!PIDS[@]}"; do
  if wait "${PIDS[$i]}"; then
    echo "[${DIRS[$i]}] verified."
  else
    FAILED=$((FAILED + 1))
    echo "::group::${DIRS[$i]} was not verified"
    cat "$LOGS/$(echo "${DIRS[$i]}" | tr '/' '_').log" 2>/dev/null
    echo "::endgroup::"
  fi
done

rm -rf "$LOGS"

if [ "$FAILED" -gt 0 ]; then
  echo "$FAILED of ${#DIRS[@]} packages were not verified on npm." >&2
  exit 1
fi

echo "All ${#DIRS[@]} packages are visible on npm."
