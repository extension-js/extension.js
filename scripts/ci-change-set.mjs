#!/usr/bin/env node

import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'

export const CI_WORKFLOW = '.github/workflows/ci.yml'

// Scripts that no suite, package or gated CI job reads. A spec holds this list
// to that rule, and a script that is not on it runs every suite.
export const INERT_SCRIPTS = [
  'scripts/announcement-status.sh',
  'scripts/bump-release-gates.mjs',
  'scripts/check-bundled-template-drift.sh',
  'scripts/check-ci-results.sh',
  'scripts/check-installer-pins.mjs',
  'scripts/check-release-version.sh',
  'scripts/ci-proves-commit.mjs',
  'scripts/clean-release-notes.mjs',
  'scripts/close-red-lane.sh',
  'scripts/corpus-release-line.mjs',
  'scripts/deps-canary-known-breaks.mjs',
  'scripts/deps-canary-overrides.mjs',
  'scripts/ensure-github-release.sh',
  'scripts/generate-release-notes.mjs',
  'scripts/gh-retry.sh',
  'scripts/launch-host-cases.mjs',
  'scripts/lib/workflow-yaml.mjs',
  'scripts/move-changelog.mjs',
  'scripts/nightly-dev-smoke.mjs',
  'scripts/npm-publish.sh',
  'scripts/prune-codeql-overlay-caches.mjs',
  'scripts/push-release-refs.sh',
  'scripts/release-highlights.template.md',
  'scripts/report-red-lane.sh',
  'scripts/rerun-unacquired-jobs.mjs',
  'scripts/resume-changelog.sh',
  'scripts/run-optional-deps-smoke.mjs',
  'scripts/verify-npm-publish.sh',
  'scripts/verify-npm-publishes.sh',
  'scripts/verify-published-artifact.mjs',
  'scripts/wait-npm-tarballs.sh'
]

// True for a file whose change no test suite can see: the paths a push to
// main already ignores, the other workflows, script specs and inert scripts.
export function isInert(file) {
  if (file === CI_WORKFLOW) return false

  return (
    /^[^/]+\.md$/.test(file) ||
    file === 'LICENSE' ||
    file.startsWith('docs/') ||
    file.startsWith('.github/') ||
    file.startsWith('scripts/__spec__/') ||
    INERT_SCRIPTS.includes(file)
  )
}

// Only a pull request may skip suites, and only when every file is inert.
export function readChangeSet(eventName, files) {
  if (eventName !== 'pull_request') {
    return {suites: true, reason: `a ${eventName} run reads every suite`}
  }

  if (!files || files.length === 0) {
    return {suites: true, reason: 'the changed files could not be read'}
  }

  const live = files.filter((file) => !isInert(file))

  if (live.length === 0) {
    return {
      suites: false,
      reason: `none of the ${files.length} changed files reaches a suite`
    }
  }

  return {
    suites: true,
    reason: `${live.length} of ${files.length} changed files reach a suite: ${live.slice(0, 10).join(', ')}`
  }
}

// The checkout of a pull request is its merge commit, so the first parent is
// the base and the difference is what the pull request changes.
export function changedFiles(cwd = process.cwd()) {
  const git = (args) =>
    execFileSync('git', args, {cwd, encoding: 'utf8', stdio: 'pipe'})

  try {
    git(['rev-parse', '--verify', '--quiet', 'HEAD^2'])

    return git(['diff', '--name-only', '--no-renames', 'HEAD^1', 'HEAD'])
      .split('\n')
      .filter(Boolean)
  } catch {
    return null
  }
}

function main() {
  const eventName = process.env.GITHUB_EVENT_NAME || 'local'
  const files = eventName === 'pull_request' ? changedFiles() : []
  const {suites, reason} = readChangeSet(eventName, files)
  const line = suites
    ? `Suites run: ${reason}`
    : `Suites are skipped: ${reason}`

  console.log(line)

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `suites=${suites}\n`)
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main()
