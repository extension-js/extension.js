#!/usr/bin/env bash
set -euo pipefail

# The red lane issue stayed open after the lane went green: the E2E smoke one
# sat open through six days of green runs. Close it from the first green run,
# naming that run, so an open red lane issue always means the lane is red now.

LANE="${1:?lane name required}"

# A dispatch on a branch runs the same lanes, and its result says nothing
# about main. Only a run of main may open, comment on or close the issue.
# A lane that tests this script itself says so, under a title of its own.
if [[ "${GITHUB_REF:-}" != "refs/heads/main" && "${RED_LANE_ANY_REF:-}" != "1" ]]; then
  echo "Not a run of main (${GITHUB_REF:-no ref}), the red lane issue is left alone"
  exit 0
fi
# Same title rule as report-red-lane.sh, so the dedupe search finds the issue
# that script opened.
TITLE="${RED_LANE_TITLE:-$LANE is red on main}"
RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The tests set the verdict of the job. An API that cannot be reached leaves
# the issue as it was and says so, and the next green run closes it.
skip() {
  echo "::warning title=Red lane bookkeeping skipped::gh $1 failed, so an open issue titled \"$TITLE\" stays open until the next green run"
  exit 0
}

# Every exact match is closed, so a retried create that opened two heals here.
EXISTING="$(bash "$HERE/gh-retry.sh" issue list --state open --search "\"$TITLE\" in:title" --json number,title \
  --jq ".[] | select(.title == \"$TITLE\") | .number")" || skip "issue list"

if [[ -z "$EXISTING" ]]; then
  echo "No open issue titled \"$TITLE\""
  exit 0
fi

for NUMBER in $EXISTING; do
  bash "$HERE/gh-retry.sh" issue close "$NUMBER" --comment "Green again: ${RUN_URL}
Commit: ${GITHUB_SHA}" || skip "issue close"
  echo "Closed issue #$NUMBER"
done
