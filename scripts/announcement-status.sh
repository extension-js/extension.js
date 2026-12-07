#!/usr/bin/env bash
# Usage:
#   announcement-status.sh owe <version> <channel>...
#   announcement-status.sh owed <version> <channel>
#   announcement-status.sh record <version> <channel> <description>
#
# Records on the release commit, as a commit status named
# release/announce-<channel>, whether a stable release still owes its
# announcement. The run that tags a release marks every channel pending, and
# a channel turns success only once it posted or was skipped. A run that
# resumes the release reads it: a pending channel is still owed, and success
# or no status at all (a release tagged before this record) is not, so no
# resume posts the same release twice.
set -euo pipefail

ACTION="${1:?usage: announcement-status.sh owe|owed|record <version> <channel>...}"
VERSION="${2:?a version is required}"
shift 2
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"

HERE=$(cd "$(dirname "$0")" && pwd)
SHA=$(git rev-parse "refs/tags/v$VERSION^{commit}")

set_status() {
  bash "$HERE/gh-retry.sh" api -X POST "repos/$GITHUB_REPOSITORY/statuses/$SHA" \
    -f state="$2" -f context="release/announce-$1" -f description="$3" >/dev/null
}

case "$ACTION" in
  owe)
    for CHANNEL in "$@"; do
      set_status "$CHANNEL" pending "Owed, posted once npm serves v$VERSION"
      echo "release/announce-$CHANNEL is owed for v$VERSION."
    done
    ;;
  owed)
    CHANNEL="${1:?a channel is required}"
    STATE=$(bash "$HERE/gh-retry.sh" api "repos/$GITHUB_REPOSITORY/commits/$SHA/status?per_page=100" \
      --jq ".statuses[] | select(.context == \"release/announce-$CHANNEL\") | .state")
    if [ "$STATE" = "pending" ]; then
      echo "true"
    else
      echo "false"
    fi
    ;;
  record)
    CHANNEL="${1:?a channel is required}"
    set_status "$CHANNEL" success "${2:?a description is required}"
    echo "release/announce-$CHANNEL is recorded for v$VERSION."
    ;;
  *)
    echo "unknown action: $ACTION" >&2
    exit 2
    ;;
esac
