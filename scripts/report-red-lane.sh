#!/usr/bin/env bash
set -euo pipefail

# A red browser lane used to land only in the Actions tab, where nobody was
# looking: the September 8 regression sat there for four days. Put it in the
# issue tracker instead, one open issue per lane, commented on each failure.

LANE="${1:?lane name required}"

# A dispatch on a branch runs the same lanes, and its result says nothing
# about main. Only a run of main may open, comment on or close the issue.
# A lane that tests this script itself says so, under a title of its own.
if [[ "${GITHUB_REF:-}" != "refs/heads/main" && "${RED_LANE_ANY_REF:-}" != "1" ]]; then
  echo "Not a run of main (${GITHUB_REF:-no ref}), the red lane issue is left alone"
  exit 0
fi
# A lane that tracks a moving target (the browser-channel lane) names the
# build it failed on, so each new build gets its own issue instead of a
# comment on a stale one. Everything else keeps the "<lane> is red on main"
# title the dedupe search below relies on.
TITLE="${RED_LANE_TITLE:-$LANE is red on main}"
RUN_URL="${GITHUB_SERVER_URL}/${GITHUB_REPOSITORY}/actions/runs/${GITHUB_RUN_ID}"
BODY="Failing run: ${RUN_URL}
Commit: ${GITHUB_SHA}

Reproduce locally:

\`\`\`
${RED_LANE_REPRO:-bash scripts/hydrate-templates-from-examples.sh
pnpm run test:e2e}
\`\`\`"

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# The failed tests already set the verdict of the job. An API that cannot be
# reached costs this one report, and the next red run of main files it.
skip() {
  echo "::warning title=Red lane bookkeeping skipped::gh $1 failed, so this failure of \"$TITLE\" is not in the issue tracker"
  exit 0
}

EXISTING="$(bash "$HERE/gh-retry.sh" issue list --state open --search "\"$TITLE\" in:title" --json number,title \
  --jq "[.[] | select(.title == \"$TITLE\")] | .[0].number // empty")" || skip "issue list"

if [[ -n "$EXISTING" ]]; then
  bash "$HERE/gh-retry.sh" issue comment "$EXISTING" --body "$BODY" || skip "issue comment"
  echo "Commented on issue #$EXISTING"
else
  bash "$HERE/gh-retry.sh" issue create --title "$TITLE" --body "$BODY" || skip "issue create"
fi
