#!/usr/bin/env bash
# Usage: check-release-version.sh <channel> [version]
#
# Says whether a channel takes a version, before any job installs, builds or
# cuts a canary. A stable dispatched with no version used to fail only after
# the build, the tests and maybe an 80-minute wait for a canary.
set -euo pipefail

CHANNEL="${1:?usage: check-release-version.sh <channel> [version]}"
VERSION=$(echo "${2:-}" | xargs)

fail() {
  echo "$1" >&2
  exit 1
}

case "$CHANNEL" in
  stable)
    [ -n "$VERSION" ] || fail "version required for stable"
    echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+$' || fail "version must be plain semver for stable"
    ;;
  next)
    [ -n "$VERSION" ] || fail "version required for next"
    echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z.-]+$' || fail "version must be pre-release for next"
    echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-next\.[0-9A-Za-z.-]+$' || fail "next channel requires a -next.* version"
    ;;
  canary)
    # An empty version is named by the publish job, for the patch after the last release.
    if [ -n "$VERSION" ]; then
      echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-[0-9A-Za-z.-]+$' || fail "version must be pre-release for canary"
      echo "$VERSION" | grep -Eq '^[0-9]+\.[0-9]+\.[0-9]+-canary\.[0-9A-Za-z.-]+$' || fail "canary channel requires a -canary.* version (or leave version empty for auto canary)"
    fi
    ;;
  *)
    fail "unknown channel: $CHANNEL"
    ;;
esac

echo "The $CHANNEL channel takes ${VERSION:-an auto canary version}."
