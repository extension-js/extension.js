import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  findProof,
  MAX_STEPS,
  readAgain,
  runsEverySuite,
  SUITE_JOBS
} from '../ci-proves-commit.mjs'
import {anyStep, expr, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'ci-proves-commit.mjs'
)
const release = readWorkflow('publish-release.yml')
const ci = readWorkflow('ci.yml')
const HEAD = 'aaaaaaaaa1000000000000000000000000000000'
const PARENT = 'bbbbbbbbb2000000000000000000000000000000'
const OLDER = 'ccccccccc3000000000000000000000000000000'

const ok = (name) => ({name, conclusion: 'success'})
const FULL = [ok('Change set'), ...SUITE_JOBS.map(ok), ok('CI passed')]
// What a run looks like when the change set rule skipped the suites.
const SKIPPED = [
  ok('Change set'),
  ...SUITE_JOBS.map((name) => ({name, conclusion: 'skipped'})),
  ok('CI passed')
]

// A stand-in for the API: runs and jobs by commit, files and parents by commit.
function reader({runs = {}, jobs = {}, commits = {}}) {
  return {
    runs: (sha) => runs[sha] || [],
    jobs: (id) => jobs[id] || [],
    commit: (sha) => commits[sha] || {files: [], parents: []}
  }
}

test('the suite names are the ones the CI workflow gives its jobs', () => {
  const suites = job(ci, 'tests').strategy.matrix.suite

  assert.deepEqual(
    SUITE_JOBS,
    suites.map((suite) => `Run test suite (${suite})`)
  )

  assert.equal(
    job(ci, 'tests').name,
    `Run test suite (${expr('matrix.suite')})`
  )

  assert.equal(job(ci, 'ci-passed').name, 'CI passed')
})

test('the suites CI runs cover the packages the release would test', () => {
  const scripts = JSON.parse(
    fs.readFileSync(path.resolve(script, '..', '..', 'package.json'), 'utf8')
  ).scripts

  assert.equal(scripts['ci:test:develop'], 'pnpm run test:dev')
  assert.equal(scripts['test:dev'], 'node scripts/run-test.mjs develop')
  assert.equal(scripts['ci:test:cli'], 'pnpm run test:cli')
  assert.equal(scripts['test:cli'], 'node scripts/run-test.mjs cli')
  assert.equal(scripts['ci:test:create'], 'node scripts/run-test.mjs create')
  assert.equal(scripts.test, 'node scripts/run-test.mjs')
})

test('a run proves a commit only when each suite itself succeeded', () => {
  assert.equal(runsEverySuite(FULL), true)
  assert.equal(runsEverySuite(SKIPPED), false)
  assert.equal(runsEverySuite(FULL.slice(0, -1)), false)

  for (const name of SUITE_JOBS) {
    assert.equal(
      runsEverySuite(FULL.filter((entry) => entry.name !== name)),
      false,
      name
    )

    assert.equal(
      runsEverySuite(
        FULL.map((entry) =>
          entry.name === name ? {...entry, conclusion: 'failure'} : entry
        )
      ),
      false,
      name
    )
  }
})

test('a green run of every suite on the commit is the proof', () => {
  const result = findProof(
    HEAD,
    reader({
      runs: {[HEAD]: [{id: 7, conclusion: 'success'}]},
      jobs: {7: FULL}
    })
  )

  assert.deepEqual(result, {proved: true, commit: HEAD, run: 7, steps: 0})
})

test('a later green attempt stands when an earlier run of the commit failed', () => {
  const result = findProof(
    HEAD,
    reader({
      runs: {
        [HEAD]: [
          {id: 6, conclusion: 'failure'},
          {id: 7, conclusion: 'success'}
        ]
      },
      jobs: {7: FULL}
    })
  )

  assert.equal(result.proved, true)
  assert.equal(result.run, 7)
})

const UNPROVEN = {
  'a run still going': [{id: 7, conclusion: null}],
  'a failed run': [{id: 7, conclusion: 'failure'}],
  'a cancelled run': [{id: 7, conclusion: 'cancelled'}],
  'a green run whose suites were skipped': [{id: 8, conclusion: 'success'}]
}

for (const [label, runs] of Object.entries(UNPROVEN)) {
  test(`${label} is no proof, even on a commit that reaches no suite`, () => {
    const result = findProof(
      HEAD,
      reader({
        runs: {
          [HEAD]: runs,
          [PARENT]: [{id: 9, conclusion: 'success'}]
        },
        jobs: {8: SKIPPED, 9: FULL},
        commits: {[HEAD]: {files: ['README.md'], parents: [PARENT]}}
      })
    )

    assert.equal(result.proved, false)
    assert.match(result.reason || '', /has not passed every suite/)
  })
}

test('a commit CI never ran for is passed over only when no suite reads its files', () => {
  const walk = (files, parents = [PARENT]) =>
    findProof(
      HEAD,
      reader({
        runs: {[PARENT]: [{id: 9, conclusion: 'success'}]},
        jobs: {9: FULL},
        commits: {[HEAD]: {files, parents}}
      })
    )

  assert.deepEqual(walk(['RELEASE_HIGHLIGHTS.md']), {
    proved: true,
    commit: PARENT,
    run: 9,
    steps: 1
  })

  assert.equal(walk(['programs/extension/cli.ts']).proved, false)
  assert.equal(walk(['README.md', 'programs/develop/a.ts']).proved, false)
  assert.equal(walk(['.github/workflows/ci.yml']).proved, false)
  assert.equal(walk([]).proved, false)
  assert.equal(walk(['README.md'], [PARENT, OLDER]).proved, false)
  assert.equal(walk(['README.md'], []).proved, false)
})

test('the walk stops after a fixed number of commits', () => {
  const commits = {}
  const chain = Array.from({length: MAX_STEPS + 2}, (_, at) =>
    String(at).padStart(40, 'd')
  )

  chain.forEach((sha, at) => {
    commits[sha] = {files: ['README.md'], parents: [chain[at + 1] || OLDER]}
  })

  const at = (depth) =>
    findProof(
      chain[0],
      reader({
        runs: {[chain[depth]]: [{id: 9, conclusion: 'success'}]},
        jobs: {9: FULL},
        commits
      })
    )

  assert.equal(at(MAX_STEPS).proved, true)
  assert.equal(at(MAX_STEPS + 1).proved, false)
})

// gh is a stand-in that answers from files the case writes, or fails.
function runScript({ghBody}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ci-proves-'))
  const bin = path.join(dir, 'bin')
  const output = path.join(dir, 'github-output')

  fs.mkdirSync(bin)
  fs.writeFileSync(output, '')
  fs.writeFileSync(path.join(bin, 'gh'), `#!/bin/bash\n${ghBody}\n`, {
    mode: 0o755
  })

  try {
    const result = spawnSync(process.execPath, [script], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        GITHUB_SHA: HEAD,
        GH_RETRY_DELAY: '0',
        GH_CALLS: path.join(dir, 'gh-calls'),
        GITHUB_REPOSITORY: 'o/r',
        GITHUB_REF_NAME: 'main',
        GITHUB_SERVER_URL: 'https://github.com',
        GITHUB_OUTPUT: output,
        GITHUB_STEP_SUMMARY: ''
      }
    })

    return {...result, outputs: fs.readFileSync(output, 'utf8').trim()}
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('the script names the run it accepted and writes the proof', () => {
  const jobs = FULL.map((entry) => `${entry.conclusion}\\t${entry.name}`).join(
    '\\n'
  )
  const result = runScript({
    ghBody: `case "$1 $2" in
  "run list") echo '[{"databaseId":7,"conclusion":"success"}]' ;;
  *) printf '${jobs}\\n' ;;
esac`
  })

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    result.outputs,
    'proved=true\nproof=https://github.com/o/r/actions/runs/7'
  )

  assert.match(
    result.stdout,
    /^The release skips its tests: CI ran every suite green on aaaaaaaaa: https:\/\/github\.com\/o\/r\/actions\/runs\/7\n$/
  )
})

test('an API that cannot be read answers no proof and exits clean', () => {
  const result = runScript({ghBody: 'echo "HTTP 502: Bad Gateway" >&2; exit 1'})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, 'proved=false\nproof=')
  assert.match(
    result.stdout,
    /^The release runs its tests: CI could not be read/
  )
})

test('a read that fails on a passing error is asked again and then proves', () => {
  const jobs = FULL.map((entry) => `${entry.conclusion}\\t${entry.name}`).join(
    '\\n'
  )
  const result = runScript({
    ghBody: `n=$(( $(cat "$GH_CALLS" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$GH_CALLS"
if [ "$n" -le 2 ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi
case "$1 $2" in
  "run list") echo '[{"databaseId":7,"conclusion":"success"}]' ;;
  *) printf '${jobs}\\n' ;;
esac`
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.outputs, /^proved=true\n/)
})

test('a read is asked four times at most, and a lasting error once', () => {
  const failing = (message) => {
    let calls = 0
    const waits = []

    assert.throws(() =>
      readAgain(
        () => {
          calls++

          throw Object.assign(new Error('gh failed'), {stderr: message})
        },
        {wait: (seconds) => waits.push(seconds), delay: 5}
      )
    )

    return {calls, waits}
  }

  assert.deepEqual(failing('HTTP 502: Bad Gateway'), {
    calls: 4,
    waits: [5, 10, 15]
  })

  assert.deepEqual(failing('HTTP 404: Not Found'), {calls: 1, waits: []})
})

test('an answer that is not JSON answers no proof and exits clean', () => {
  const result = runScript({ghBody: 'echo "<html>rate limited</html>"'})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, 'proved=false\nproof=')
})

test('the proof job cannot fail the release and holds no write permission', () => {
  const proof = job(release, 'tests-proof')

  assert.equal(proof['continue-on-error'], true)
  assert.deepEqual(proof.permissions, {contents: 'read', actions: 'read'})
  assert.equal(proof.if, undefined)
  assert.deepEqual(proof.outputs, {
    proved: expr('steps.read.outputs.proved'),
    proof: expr('steps.read.outputs.proof')
  })

  assert.equal(
    anyStep(release, 'Look for a CI run that passed every suite on this commit')
      .run,
    'node scripts/ci-proves-commit.mjs'
  )

  assert.ok(job(release, 'publish').needs.includes('tests-proof'))
  assert.doesNotMatch(job(release, 'publish').if, /tests-proof/)
})

// The tests step as Actions hands it to the shell, with git and pnpm as
// stand-ins: git answers the head and whether the tree is clean.
function testsStep({
  proved = 'true',
  resume = 'false',
  head = HEAD,
  dirty = false
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-tests-'))
  const bin = path.join(dir, 'bin')
  const calls = path.join(dir, 'pnpm.log')

  fs.mkdirSync(bin)
  fs.writeFileSync(calls, '')
  fs.writeFileSync(
    path.join(bin, 'git'),
    `#!/bin/bash
case "$*" in
  "rev-parse HEAD") echo "${head}" ;;
  "diff --quiet HEAD --") exit ${dirty ? 1 : 0} ;;
  *) echo " a.ts | 2 +-" ;;
esac
`,
    {mode: 0o755}
  )

  fs.writeFileSync(
    path.join(bin, 'pnpm'),
    `#!/bin/bash\necho "$*" >> "${calls}"\n`,
    {mode: 0o755}
  )

  const file = path.join(dir, 'step.sh')
  const step = anyStep(release, 'Run tests (CLI + Develop)')

  fs.writeFileSync(file, step.run)

  try {
    const result = spawnSync('bash', ['-e', file], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        PROVED: proved,
        PROOF: 'https://github.com/o/r/actions/runs/7',
        RESUME: resume,
        GITHUB_SHA: HEAD
      }
    })

    return {...result, ran: fs.readFileSync(calls, 'utf8').trim()}
  } finally {
    fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('the release skips its tests only on the proved, untouched commit', () => {
  const result = testsStep()

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.ran, '')
  assert.match(
    result.stdout,
    /^Tests skipped: CI on main ran every suite green on this tree: https:\/\/github\.com\/o\/r\/actions\/runs\/7\n$/
  )
})

/** @type {Record<string, [object, RegExp]>} */
const RUNS_TESTS = {
  'no proof': [{proved: 'false'}, /no CI run on main proved every suite/],
  'a proof job that gave no answer': [{proved: ''}, /no CI run on main proved/],
  'a resumed release': [{resume: 'true'}, /resumes a release from its tag/],
  'a checkout of another commit': [{head: PARENT}, /not the commit CI read/],
  'a tree the repin changed': [{dirty: true}, /the tree changed since/]
}

for (const [label, [options, line]] of Object.entries(RUNS_TESTS)) {
  test(`${label} runs the tests in the release job`, () => {
    const result = testsStep(options)

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.ran, '-w test')
    assert.match(result.stdout, line)
  })
}

test('the tests step reads the proof job and the resume step', () => {
  const step = anyStep(release, 'Run tests (CLI + Develop)')

  assert.deepEqual(step.env, {
    PROVED: expr('needs.tests-proof.outputs.proved'),
    PROOF: expr('needs.tests-proof.outputs.proof'),
    RESUME: expr('steps.resume.outputs.resume')
  })

  assert.equal(step.if, undefined)
})
