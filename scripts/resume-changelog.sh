#!/usr/bin/env bash
# Usage: resume-changelog.sh <version>
# Env: RELEASE_NOTES, GITHUB_REF_NAME, GITHUB_OUTPUT, RUNNER_TEMP.
#
# A run that resumes a release publishes from its tag, so it never ran the
# changelog move of the run that cut it. When the branch does not carry the
# move for this version, this writes it as a commit on the branch head, in a
# worktree of its own so the tagged tree the job publishes stays untouched.
# The push is a step of its own, see scripts/push-release-refs.sh.
set -euo pipefail

VERSION="${1:?usage: resume-changelog.sh <version>}"
BRANCH="${GITHUB_REF_NAME:?GITHUB_REF_NAME is not set}"
HERE=$(cd "$(dirname "$0")" && pwd)
OUT="${GITHUB_OUTPUT:-/dev/null}"

skip() {
  echo "$1"
  echo "committed=false" >> "$OUT"
  exit 0
}

git fetch --quiet --no-tags origin "refs/heads/$BRANCH"
HEAD_SHA=$(git rev-parse FETCH_HEAD)
TAG_SHA=$(git rev-parse "refs/tags/v$VERSION^{commit}")

if ! git merge-base --is-ancestor "$TAG_SHA" "$HEAD_SHA"; then
  echo "::warning title=Changelog not moved::v$VERSION is not on $BRANCH, so its changelog was left alone."
  skip "The tag is not an ancestor of $BRANCH."
fi

# Read whole first: under pipefail a grep -q that stops at its match kills
# the git show of a long changelog, and the pipe then reads as no match.
CHANGELOG=$(git show "$HEAD_SHA:CHANGELOG.md")
if grep -qF "## $VERSION (" <<< "$CHANGELOG"; then
  skip "$BRANCH already carries the changelog of v$VERSION."
fi

DIR=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/changelog.XXXXXX")
git worktree add --quiet --detach "$DIR/tree" "$HEAD_SHA"
cd "$DIR/tree"
VERSION="$VERSION" node "$HERE/move-changelog.mjs"
# Highlights written since the tag belong to the next release and stay.
if git diff --quiet "$TAG_SHA" "$HEAD_SHA" -- RELEASE_HIGHLIGHTS.md; then
  cp "$HERE/release-highlights.template.md" RELEASE_HIGHLIGHTS.md
fi
git add CHANGELOG.md RELEASE_HIGHLIGHTS.md
# --no-verify: hooks run tree code, and the release job never runs tree code
# beside a credential.
git commit --quiet --no-verify -m "Move the changelog to v$VERSION"
echo "Moved the changelog to v$VERSION on top of $BRANCH at $(git rev-parse --short "$HEAD_SHA")."
{
  echo "committed=true"
  echo "dir=$DIR/tree"
} >> "$OUT"
