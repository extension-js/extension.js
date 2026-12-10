import assert from 'node:assert/strict'
import test from 'node:test'
import {readWorkflow} from '../lib/workflow-yaml.mjs'
import {
  isRollUp,
  MAX_ATTEMPTS,
  rerunDecision
} from '../rerun-unacquired-jobs.mjs'

const ran = (name, conclusion = 'success') => ({
  name,
  conclusion,
  runner_name: 'GitHub Actions 1',
  steps: [{name: 'Set up job'}]
})
const unstarted = (name) => ({
  name,
  conclusion: 'cancelled',
  runner_name: '',
  steps: []
})
const failedRun = (attempt = 1) => ({
  conclusion: 'failure',
  run_attempt: attempt
})

// The shape of 4.4.0 run 45415640536 attempt 1.
const release440 = [
  ran('corpus-gate / safari'),
  unstarted('templates-gate / build-safari'),
  ran('templates-gate / CI passed', 'failure'),
  {name: 'publish', conclusion: 'skipped', runner_name: '', steps: []}
]

test('re-runs a release stopped only by a job no runner took', () => {
  const decision = rerunDecision(failedRun(), release440)
  assert.equal(decision.rerun, true)
  assert.match(decision.reason, /templates-gate \/ build-safari/)
})

test('leaves a run alone when a job that ran also failed', () => {
  const jobs = [...release440, ran('templates-gate / e2e-firefox', 'failure')]
  const decision = rerunDecision(failedRun(), jobs)
  assert.equal(decision.rerun, false)
  assert.match(decision.reason, /e2e-firefox/)
})

test('leaves a run canceled by hand alone', () => {
  const run = {conclusion: 'cancelled', run_attempt: 1}
  assert.equal(rerunDecision(run, release440).rerun, false)
})

test('stops after the last attempt', () => {
  assert.equal(rerunDecision(failedRun(MAX_ATTEMPTS), release440).rerun, false)
})

test('does nothing when every failed job ran', () => {
  const jobs = [ran('publish', 'failure')]
  assert.equal(rerunDecision(failedRun(), jobs).rerun, false)
})

// The Safari reading runs as shards under one job that repeats their verdict.
const shards = (third) => [
  ran('corpus-published / gate'),
  ran('corpus-published / safari (1/4)'),
  ran('corpus-published / safari (2/4)'),
  third,
  ran('corpus-published / safari (4/4)'),
  ran('corpus-published / safari', 'failure')
]

test('re-runs when no runner took one shard of a sharded job', () => {
  const jobs = shards(unstarted('corpus-published / safari (3/4)'))
  const decision = rerunDecision(failedRun(), jobs)
  assert.equal(decision.rerun, true)
  assert.match(decision.reason, /safari \(3\/4\)$/)
})

test('leaves a run alone when a shard ran and failed', () => {
  const jobs = [
    ...shards(ran('corpus-published / safari (3/4)', 'failure')),
    unstarted('templates-published / build-safari')
  ]
  const decision = rerunDecision(failedRun(), jobs)
  assert.equal(decision.rerun, false)
  assert.match(
    decision.reason,
    /^jobs that ran also failed: .*safari \(3\/4\)$/
  )
})

test('a job is a roll-up only when other jobs are its shards', () => {
  const whole = ran('corpus-published / safari', 'failure')
  const sharded = shards(ran('corpus-published / safari (3/4)'))
  assert.equal(isRollUp(whole, sharded), true)
  assert.equal(isRollUp(whole, [whole, ran('corpus-published / gate')]), false)
  assert.equal(
    isRollUp(whole, [whole, ran('corpus-published / safari (beta)')]),
    false
  )

  assert.equal(isRollUp(ran('templates-gate / CI passed'), []), true)
  // An unsharded Safari job that ran and failed still stops the re-run.
  const jobs = [whole, unstarted('templates-published / build-safari')]
  assert.equal(rerunDecision(failedRun(), jobs).rerun, false)
})

// workflow_run matches by name, so a renamed workflow silently drops out.
test('the follower listens to every workflow with a macOS job by its name', () => {
  const follower = readWorkflow('rerun-unacquired-jobs.yml')
  const names = [
    'publish-release.yml',
    'optional-deps-matrix.yml',
    'browser-install.yml',
    'safari-nightly.yml'
  ].map((file) => readWorkflow(file).name)

  assert.deepEqual(follower.on.workflow_run.workflows, names)
})
