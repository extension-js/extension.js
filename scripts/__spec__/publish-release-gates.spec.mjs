import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {
  FILES,
  GATES,
  movePin,
  onlyBotCommits,
  pinnedSha
} from '../bump-release-gates.mjs'
import {anyStep, expr, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..'
)
const workflow = fs.readFileSync(
  path.join(root, '.github', 'workflows', 'publish-release.yml'),
  'utf8'
)
const release = readWorkflow('publish-release.yml')
const SHA = 'abc1234def5678900000000000000000000000ff'
const CANARY = '4.1.40-canary.9.abc1234'

// The step's run block as Actions hands it to the shell.
function runBlock(name) {
  return anyStep(release, name).run
}

function stub(bin, name, body) {
  fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${body}\n`, {
    mode: 0o755
  })
}

// The jobs of canary run 47182016484, as `gh api` prints them for the step.
const GREEN_CANARY_RUN = [
  'skipped\tcorpus-target',
  'skipped\tcorpus-gate',
  'skipped\ttemplates-gate',
  'success\tpublish',
  'success\tcorpus-published / gate',
  'success\tcorpus-published / safari',
  'success\ttemplates-published / setup',
  'success\ttemplates-published / build-safari',
  'success\ttemplates-published / e2e-firefox',
  'success\ttemplates-published / CI passed'
]

// npm, gh, git and sleep are stand-ins that read a state folder: the canary
// shows up on npm at the call numbered `appearsAt` (0 for never), the
// dispatched run answers `runState` once `gh run list` names it, and
// `gh api` prints `jobs` for the run it is asked about.
function findCanary({
  appearsAt = 1,
  runId = '77',
  runState = 'in_progress ',
  skip = 'false',
  jobs = /** @type {string[]} */ ([]),
  apiFailures = 0
} = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-gates-'))
  const bin = path.join(dir, 'bin')
  const output = path.join(dir, 'github-output')

  fs.mkdirSync(bin)
  fs.writeFileSync(output, '')
  fs.writeFileSync(path.join(dir, 'calls'), '0')
  fs.writeFileSync(path.join(dir, 'gh.log'), '')
  fs.writeFileSync(path.join(dir, 'api-calls'), '0')
  fs.writeFileSync(path.join(dir, 'jobs'), jobs.map((l) => `${l}\n`).join(''))
  stub(bin, 'git', 'exit 0')
  stub(bin, 'sleep', 'exit 0')
  stub(
    bin,
    'npm',
    `n=$(( $(cat "${dir}/calls") + 1 )); echo "$n" > "${dir}/calls"
if [ "${appearsAt}" != "0" ] && [ "$n" -ge "${appearsAt}" ]; then
  echo '["4.1.39","${CANARY}"]'
else
  echo '["4.1.39","4.1.40-canary.8.0000000"]'
fi`
  )

  stub(
    bin,
    'gh',
    `echo "$*" >> "${dir}/gh.log"
case "$1 $2" in
  "run list") printf '%s' "${runId}" ;;
  "run view") printf '%s' "${runState}" ;;
esac
if [ "$1" = "api" ]; then
  n=$(( $(cat "${dir}/api-calls") + 1 )); echo "$n" > "${dir}/api-calls"
  if [ "$n" -le "${apiFailures}" ]; then echo "HTTP 502: Bad Gateway" >&2; exit 1; fi
  cat "${dir}/jobs"
fi`
  )

  const script = path.join(dir, 'find.sh')

  fs.writeFileSync(script, runBlock('Find the canary built from this commit'))

  const result = spawnSync('bash', [script], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      VERSION: '4.1.40',
      SKIP: skip,
      GITHUB_SHA: SHA,
      GITHUB_REPOSITORY: 'o/r',
      GITHUB_REF_NAME: 'main',
      GITHUB_SERVER_URL: 'https://github.com',
      GITHUB_OUTPUT: output,
      POLL_SECONDS: '0',
      POLL_LIMIT: '8'
    }
  })
  const log = fs.readFileSync(path.join(dir, 'gh.log'), 'utf8')
  const outputs = fs.readFileSync(output, 'utf8').trim()

  fs.rmSync(dir, {recursive: true, force: true})

  return {...result, outputs, log}
}

test('reads the canary of the commit when npm already has it, and dispatches nothing', () => {
  const result = findCanary({appearsAt: 1})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, `canary=${CANARY}`)
  assert.doesNotMatch(result.log, /workflow run/)
  assert.match(result.stdout, /The gates run against/)
})

test('a canary run that read the corpus and the templates green stands for the gates', () => {
  const result = findCanary({appearsAt: 1, jobs: GREEN_CANARY_RUN})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(
    result.outputs,
    [
      `canary=${CANARY}`,
      'proved=true',
      'proof=https://github.com/o/r/actions/runs/77'
    ].join('\n')
  )

  assert.doesNotMatch(result.log, /workflow run/)
  assert.match(
    result.log,
    new RegExp(`run list .*--commit ${SHA} --status success`)
  )

  assert.match(result.log, /api repos\/o\/r\/actions\/runs\/77\/jobs/)
})

test('a jobs read that fails and then answers still proves the commit', () => {
  const result = findCanary({
    appearsAt: 1,
    jobs: GREEN_CANARY_RUN,
    apiFailures: 3
  })

  assert.equal(result.status, 0, result.stderr)
  assert.match(result.outputs, /proved=true/)
  assert.equal(result.log.match(/^api /gm)?.length, 4)
})

test('a jobs read that never answers proves nothing, and the gates run', () => {
  const result = findCanary({
    appearsAt: 1,
    jobs: GREEN_CANARY_RUN,
    apiFailures: 4
  })

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, `canary=${CANARY}`)
  assert.equal(result.log.match(/^api /gm)?.length, 4)
})

test('a Safari reading split across shards proves the commit', () => {
  const sharded = GREEN_CANARY_RUN.flatMap((line) =>
    line === 'success\tcorpus-published / safari'
      ? [1, 2, 3, 4]
          .map((n) => `success\tcorpus-published / safari (${n}/4)`)
          .concat(line)
      : [line]
  )
  const proved = findCanary({appearsAt: 1, jobs: sharded})

  assert.equal(proved.status, 0, proved.stderr)
  assert.match(proved.outputs, /proved=true/)

  // One failed shard fails the job that repeats their verdict, and the proof.
  const broken = sharded.map((line) =>
    line
      .replace(
        'success\tcorpus-published / safari (2/4)',
        'failure\tcorpus-published / safari (2/4)'
      )
      .replace(/^success(\tcorpus-published \/ safari)$/, 'failure$1')
  )
  const unproved = findCanary({appearsAt: 1, jobs: broken})

  assert.equal(unproved.status, 0, unproved.stderr)
  assert.equal(unproved.outputs, `canary=${CANARY}`)
})

test('the gates run when the canary run proves less than they would', () => {
  const without = (name) =>
    GREEN_CANARY_RUN.filter((line) => !line.endsWith(`\t${name}`))
  const failed = (name) =>
    GREEN_CANARY_RUN.map((line) =>
      line.endsWith(`\t${name}`) ? `failure\t${name}` : line
    )
  const unproved = {
    'no reading after the publish': ['success\tpublish'],
    'no Safari reading, as on a next or stable run': without(
      'corpus-published / safari'
    ),
    'no templates verdict': without('templates-published / CI passed'),
    'a failed templates job': failed('templates-published / e2e-firefox'),
    'a cancelled corpus job': GREEN_CANARY_RUN.map((line) =>
      line.replace(
        'success\tcorpus-published / gate',
        'cancelled\tcorpus-published / gate'
      )
    ),
    'a publish that did not succeed': failed('publish'),
    'no run of the commit at all': []
  }

  for (const [name, jobs] of Object.entries(unproved)) {
    const result = findCanary({appearsAt: 1, jobs})

    assert.equal(result.status, 0, `${name}: ${result.stderr}`)
    assert.equal(result.outputs, `canary=${CANARY}`, name)
  }
})

test('a canary this run had to cut is never taken as proof', () => {
  // It is cut with readings off, and its run is not looked up for jobs.
  const result = findCanary({appearsAt: 4, jobs: GREEN_CANARY_RUN})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, `canary=${CANARY}`)
  assert.doesNotMatch(result.log, /api repos/)
})

test('cuts the canary itself when npm has none, and waits for it', () => {
  const result = findCanary({appearsAt: 4})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, `canary=${CANARY}`)
  assert.match(
    result.log,
    /^workflow run publish-release\.yml --repo o\/r --ref main -f channel=canary -f readings=false\n/
  )

  assert.equal(
    /** @type {RegExpMatchArray} */ (result.log.match(/workflow run/g)).length,
    1
  )

  assert.match(result.log, new RegExp(`run list .*--commit ${SHA}`))
})

test('stops when the canary run it dispatched fails', () => {
  const result = findCanary({appearsAt: 0, runState: 'completed failure'})

  assert.equal(result.status, 1)
  assert.equal(result.outputs, '')
  assert.match(
    result.stderr,
    /The canary run ended as failure: https:\/\/github\.com\/o\/r\/actions\/runs\/77/
  )
})

test('stops when no canary run of the commit starts, which means the branch moved', () => {
  const result = findCanary({appearsAt: 0, runId: ''})

  assert.equal(result.status, 1)
  assert.match(result.stderr, /The branch moved after this run began/)
})

test('stops when the canary never reaches npm', () => {
  const result = findCanary({appearsAt: 0})

  assert.equal(result.status, 1)
  assert.match(result.stderr, /did not reach npm in time/)
})

test('a skipped gate neither reads npm nor dispatches', () => {
  const result = findCanary({appearsAt: 0, skip: 'true'})

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.outputs, 'resume=true')
  assert.equal(result.log, '')
})

test('a stable publishes only after both gates, and both read the same canary', () => {
  const publish = job(release, 'publish')

  assert.deepEqual(publish.needs, [
    'inputs',
    'corpus-target',
    'corpus-gate',
    'templates-gate',
    'tests-proof'
  ])

  assert.match(
    publish.if,
    /needs\.corpus-gate\.result == 'success' && needs\.templates-gate\.result == 'success'/
  )

  assert.match(publish.if, /needs\.corpus-target\.outputs\.proved == 'true'/)

  for (const id of ['corpus-gate', 'templates-gate']) {
    assert.equal(
      job(release, id).with['cli-version'],
      expr('needs.corpus-target.outputs.canary'),
      id
    )

    // A gate is skipped only on the proof the target job found.
    assert.equal(
      job(release, id).if,
      expr(
        "needs.corpus-target.outputs.canary != '' && needs.corpus-target.outputs.proved != 'true'"
      ),
      id
    )
  }
})

test('every channel reads the corpus and the templates with the published version, unless a stable cut the canary', () => {
  for (const id of ['corpus-published', 'templates-published']) {
    const entry = job(release, id)

    assert.equal(entry.needs, 'publish', id)
    assert.equal(
      entry.if,
      expr(
        "!cancelled() && needs.publish.result == 'success' && (inputs.channel != 'canary' || inputs.readings)"
      ),
      id
    )

    assert.equal(
      entry.with['cli-version'],
      expr('needs.publish.outputs.version'),
      id
    )
  }
})

test('pins each gate repository to one commit, in every job and every ref input', () => {
  const texts = FILES.map((file) =>
    fs.readFileSync(path.join(root, file), 'utf8')
  )
  const pins = GATES.map((repo) => pinnedSha(texts, repo))
  const refs = [...workflow.matchAll(/\n {6}ref: ([0-9a-f]{40})\n/g)].map(
    (match) => match[1]
  )

  assert.equal(new Set(pins).size, GATES.length)
  assert.equal(refs.length, 4)

  for (const pin of pins) {
    assert.equal(refs.filter((ref) => ref === pin).length, 2)
  }
})

test('moves a pin in the uses line, its date and the ref input, and leaves the other gate alone', () => {
  const from = 'a'.repeat(40)
  const to = 'b'.repeat(40)
  const other = 'c'.repeat(40)
  const text = [
    `    uses: extension-js/corpus/.github/workflows/corpus-gate.yml@${from} # main, 2026-01-01`,
    `      ref: ${from}`,
    `    uses: extension-js/templates/.github/workflows/ci.yml@${other} # main, 2026-01-01`,
    `      ref: ${other}`
  ].join('\n')
  const moved = movePin(text, 'extension-js/corpus', from, to, '2026-02-02')

  assert.equal(
    moved,
    [
      `    uses: extension-js/corpus/.github/workflows/corpus-gate.yml@${to} # main, 2026-02-02`,
      `      ref: ${to}`,
      `    uses: extension-js/templates/.github/workflows/ci.yml@${other} # main, 2026-01-01`,
      `      ref: ${other}`
    ].join('\n')
  )

  assert.equal(pinnedSha([moved], 'extension-js/corpus'), to)
  assert.throws(
    () => pinnedSha([text, moved], 'extension-js/corpus'),
    /pinned to 2 commits/
  )
})

test('a pin behind by artifact commits alone is not behind', () => {
  assert.equal(
    onlyBotCommits([
      'chore: update artifacts [skip ci]',
      'chore: update artifacts [skip ci]'
    ]),
    true
  )

  assert.equal(
    onlyBotCommits(['chore: update artifacts [skip ci]', 'Add a template']),
    false
  )

  assert.equal(onlyBotCommits([]), false)
})

test('the gate reads Safari, the published reading only on a canary', () => {
  assert.equal(job(release, 'corpus-gate').with.safari, true)
  assert.equal(
    job(release, 'corpus-published').with.safari,
    expr("inputs.channel == 'canary'")
  )
})

test('the smoke on main reads the templates at the commit the release is gated on', () => {
  const texts = FILES.map((file) =>
    fs.readFileSync(path.join(root, file), 'utf8')
  )
  const smoke = texts[FILES.indexOf('.github/workflows/e2e-smoke.yml')]
  const pinned = /PINNED_EXAMPLES_REF: ([0-9a-f]{40})\r?\n/.exec(smoke)

  assert.ok(pinned, 'the smoke names no full commit for the templates')
  assert.equal(pinned[1], pinnedSha(texts, 'extension-js/templates'))
})

test('moving the templates pin moves the one the smoke reads', () => {
  const smoke = fs.readFileSync(
    path.join(root, '.github', 'workflows', 'e2e-smoke.yml'),
    'utf8'
  )
  const from = pinnedSha([workflow], 'extension-js/templates')
  const to = 'f'.repeat(40)
  const moved = movePin(smoke, 'extension-js/templates', from, to, '2026-02-02')

  assert.ok(moved.includes(`PINNED_EXAMPLES_REF: ${to}`))
  assert.ok(!moved.includes(from))
})
