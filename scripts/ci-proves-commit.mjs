#!/usr/bin/env node

// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {execFileSync} from 'node:child_process'
import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import {isInert} from './ci-change-set.mjs'

// The suites the release job would run again, by their CI job names.
export const SUITE_JOBS = [
  'Run test suite (ci:test:develop)',
  'Run test suite (ci:test:cli)',
  'Run test suite (ci:test:create)'
]

// How far back a release may look past commits that reach no suite.
export const MAX_STEPS = 10

// A run proves a commit only when the gate and each suite itself succeeded.
// A skipped suite proves nothing, however green the gate is.
export function runsEverySuite(jobs) {
  const succeeded = (name) =>
    jobs.some((job) => job.name === name && job.conclusion === 'success')

  return succeeded('CI passed') && SUITE_JOBS.every(succeeded)
}

// Walks from the released commit toward a green run of every suite, passing
// only over commits with no CI run whose files no suite can read.
export function findProof(sha, read, maxSteps = MAX_STEPS) {
  let commit = sha

  for (let step = 0; step <= maxSteps; step++) {
    const runs = read.runs(commit)
    const short = commit.slice(0, 9)

    for (const run of runs) {
      if (run.conclusion !== 'success') continue

      if (runsEverySuite(read.jobs(run.id))) {
        return {proved: true, commit, run: run.id, steps: step}
      }
    }

    if (runs.length > 0) {
      return {
        proved: false,
        reason: `CI on main for ${short} has not passed every suite`
      }
    }

    const {files, parents} = read.commit(commit)

    if (files.length === 0 || !files.every(isInert)) {
      return {proved: false, reason: `main has no CI run for ${short}`}
    }

    if (parents.length !== 1) {
      return {proved: false, reason: `${short} is not a single-parent commit`}
    }

    commit = parents[0]
  }

  return {
    proved: false,
    reason: `no CI run within ${maxSteps} commits of ${sha.slice(0, 9)}`
  }
}

// An error a later call can outlive, as gh words it.
const TRANSIENT =
  /HTTP 5\d\d|HTTP 429|rate limit|connection reset|connection refused|broken pipe|timeout|timed out|EOF|TLS handshake|temporary failure|no such host|server misbehaving|stream error/i

export function isTransient(error) {
  const text = `${error?.stderr || ''}\n${error?.message || ''}`

  return TRANSIENT.test(text)
}

// One 502 used to cost the release a full test run. A read that fails on a
// passing error is asked again, any other failure is final at once.
export function readAgain(read, {attempts = 4, wait = pause, delay = 5} = {}) {
  for (let attempt = 1; ; attempt++) {
    try {
      return read()
    } catch (error) {
      if (attempt >= attempts || !isTransient(error)) throw error

      wait(delay * attempt)
    }
  }
}

function pause(seconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, seconds * 1000)
}

function gh(args) {
  const delay = Number(process.env.GH_RETRY_DELAY ?? 5)

  return readAgain(
    () => execFileSync('gh', args, {encoding: 'utf8', stdio: 'pipe'}),
    {delay}
  )
}

function reader(repo, branch) {
  return {
    runs: (sha) =>
      JSON.parse(
        gh([
          'run',
          'list',
          '--repo',
          repo,
          '--workflow',
          'ci.yml',
          '--event',
          'push',
          '--branch',
          branch,
          '--commit',
          sha,
          '--json',
          'databaseId,conclusion'
        ])
      ).map((run) => ({id: run.databaseId, conclusion: run.conclusion})),
    jobs: (id) =>
      gh([
        'api',
        `repos/${repo}/actions/runs/${id}/jobs?per_page=100`,
        '--paginate',
        '--jq',
        '.jobs[] | "\\(.conclusion)\\t\\(.name)"'
      ])
        .split('\n')
        .filter(Boolean)
        .map((line) => {
          const [conclusion, ...name] = line.split('\t')

          return {conclusion, name: name.join('\t')}
        }),
    commit: (sha) => {
      const data = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}`]))
      // The API lists at most 300 files, so a larger commit is never inert.
      const files = (data.files || []).map((file) => file.filename)

      return {
        files: files.length >= 300 ? [] : files,
        parents: (data.parents || []).map((parent) => parent.sha)
      }
    }
  }
}

// Any failure to read means no proof, so the release runs its own tests.
function main() {
  const repo = process.env.GITHUB_REPOSITORY || ''
  const sha = process.env.GITHUB_SHA || ''
  const branch = process.env.GITHUB_REF_NAME || 'main'
  const server = process.env.GITHUB_SERVER_URL || 'https://github.com'
  let result

  try {
    if (!repo || !sha) throw new Error('GITHUB_REPOSITORY or GITHUB_SHA unset')

    result = findProof(sha, reader(repo, branch))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    result = {
      proved: false,
      reason: `CI could not be read (${message.split('\n')[0]})`
    }
  }

  const proof = result.proved
    ? `${server}/${repo}/actions/runs/${result.run}`
    : ''
  const line = result.proved
    ? `The release skips its tests: CI ran every suite green on ${result.commit.slice(0, 9)}${result.steps ? `, and nothing in the ${result.steps} commit(s) since reaches a suite` : ''}: ${proof}`
    : `The release runs its tests: ${result.reason}.`

  console.log(line)

  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(
      process.env.GITHUB_OUTPUT,
      `proved=${result.proved}\nproof=${proof}\n`
    )
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${line}\n`)
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main()
