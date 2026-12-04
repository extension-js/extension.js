#!/usr/bin/env bash
set -uo pipefail

# One GitHub API 502 failed a step whose only work was bookkeeping. Run gh and
# try again, with a growing wait, on an error that a later call can outlive.

ATTEMPTS="${GH_RETRY_ATTEMPTS:-4}"
DELAY="${GH_RETRY_DELAY:-5}"
TRANSIENT='HTTP 5[0-9][0-9]|HTTP 429|rate limit|abuse detection|connection reset|connection refused|broken pipe|timeout|timed out|EOF|TLS handshake|temporary failure|no such host|server misbehaving|stream error'

OUT="$(mktemp)"
ERR="$(mktemp)"
trap 'rm -f "$OUT" "$ERR"' EXIT

attempt=1
while true; do
  gh "$@" >"$OUT" 2>"$ERR"
  status=$?
  cat "$ERR" >&2

  if [[ "$status" -eq 0 ]]; then
    cat "$OUT"
    exit 0
  fi

  if [[ "$attempt" -ge "$ATTEMPTS" ]] || ! grep -Eiq "$TRANSIENT" "$ERR"; then
    exit "$status"
  fi

  echo "gh ${1:-} ${2:-} failed on attempt ${attempt} of ${ATTEMPTS}, trying again in ${DELAY}s" >&2
  sleep "$DELAY"
  attempt=$((attempt + 1))
  DELAY=$((DELAY * 2))
done
