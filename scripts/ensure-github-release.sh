#!/usr/bin/env bash
# Usage: ensure-github-release.sh <version>
# Env: CHANNEL, DRAFT, RELEASE_NOTES, GITHUB_REPOSITORY, GITHUB_OUTPUT.
#
# Creates the GitHub Release of a tag that has none and leaves one that
# exists alone, so a run that resumes a release whose first run died before
# this step still ships it. Writes the release url and whether it is a draft,
# which the announcements read: a draft answers 404 to the public.
set -euo pipefail

VERSION="${1:?usage: ensure-github-release.sh <version>}"
: "${GITHUB_REPOSITORY:?GITHUB_REPOSITORY is not set}"
HERE=$(cd "$(dirname "$0")" && pwd)
TAG="v$VERSION"

# The list, not the by-tag route: only the list answers with drafts.
find_release() {
  bash "$HERE/gh-retry.sh" api "repos/$GITHUB_REPOSITORY/releases?per_page=100" \
    --jq ".[] | select(.tag_name == \"$TAG\") | \"\(.draft)\t\(.html_url)\"" | head -n 1
}

report() {
  local draft=${1%%$'\t'*} url=${1#*$'\t'}
  {
    echo "url=$url"
    echo "draft=$draft"
    echo "created=$2"
  } >> "${GITHUB_OUTPUT:-/dev/null}"
}

FOUND=$(find_release)
if [ -n "$FOUND" ]; then
  echo "The GitHub Release of $TAG exists, so it is left as it is."
  report "$FOUND" false
  exit 0
fi

BODY="${RELEASE_NOTES:-}"
if [ -z "$(printf '%s' "$BODY" | tr -d '[:space:]')" ]; then BODY="No user-facing changes."; fi
DATE=$(LC_ALL=C date -u '+%B %-d, %Y')
IS_DRAFT=false
if [ "${DRAFT:-false}" = "true" ]; then IS_DRAFT=true; fi
IS_PRERELEASE=false
if [ "${CHANNEL:-}" = "next" ]; then IS_PRERELEASE=true; fi

# A create whose answer was lost may still have made the release, so a
# failure looks once more before it stops the run.
if ! FOUND=$(gh api -X POST "repos/$GITHUB_REPOSITORY/releases" \
  -f tag_name="$TAG" -f name="$VERSION ($DATE)" -f body="$BODY" \
  -F draft="$IS_DRAFT" -F prerelease="$IS_PRERELEASE" \
  --jq '"\(.draft)\t\(.html_url)"'); then
  FOUND=$(find_release)
fi

if [ -z "$FOUND" ]; then
  echo "The GitHub Release of $TAG could not be created." >&2
  exit 1
fi

echo "Created the GitHub Release of $TAG."
report "$FOUND" true
