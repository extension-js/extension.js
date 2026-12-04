#!/usr/bin/env bash
set -euo pipefail

# The gate branch protection requires. A job the runner queue dropped reports
# "abandoned", not "failure", so only success and skipped may pass here.

RESULTS="${1:?job results required}"

echo "job results: ${RESULTS}"

for result in ${RESULTS}
do
  if [[ "${result}" != "success" && "${result}" != "skipped" ]]
  then
    echo "a CI job ended as ${result}, so CI did not pass"
    exit 1
  fi
done

# A suite may be skipped only when the change set job said that the change
# reaches none. Any other skip would leave the gate green with nothing run.
if [[ "${SUITES:-}" != "false" ]]
then
  for result in ${SUITE_RESULTS:-}
  do
    if [[ "${result}" != "success" ]]
    then
      echo "a suite ended as ${result} on a change that can break it, so CI did not pass"
      exit 1
    fi
  done
fi
