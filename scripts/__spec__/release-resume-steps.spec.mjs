import assert from 'node:assert/strict'
import {spawn, spawnSync} from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'
import {anyStep, expr, job, readWorkflow} from '../lib/workflow-yaml.mjs'

const scripts = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const release = readWorkflow('publish-release.yml')
const manual = readWorkflow('discord-notify-releases.yml')

function temp(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'spec',
  GIT_AUTHOR_EMAIL: 'spec@example.com',
  GIT_COMMITTER_NAME: 'spec',
  GIT_COMMITTER_EMAIL: 'spec@example.com'
}

function git(cwd, ...args) {
  const result = spawnSync('git', args, {cwd, encoding: 'utf8', env: GIT_ENV})
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`)

  return result.stdout.trim()
}

function check(channel, version) {
  return spawnSync(
    'bash',
    [path.join(scripts, 'check-release-version.sh'), channel, version],
    {encoding: 'utf8'}
  )
}

test('a version the channel cannot take is refused by name', () => {
  assert.equal(check('stable', '4.4.5').status, 0)
  assert.equal(check('stable', ' 4.4.5 ').status, 0)
  assert.equal(check('next', '5.0.0-next.1').status, 0)
  assert.equal(check('canary', '').status, 0)
  assert.equal(check('canary', '4.4.5-canary.1.abc').status, 0)

  for (const {channel, version, reason} of [
    {channel: 'stable', version: '', reason: /version required for stable/},
    {channel: 'stable', version: '   ', reason: /version required for stable/},
    {channel: 'stable', version: '4.4', reason: /plain semver for stable/},
    {channel: 'stable', version: 'v4.4.5', reason: /plain semver for stable/},
    {
      channel: 'stable',
      version: '4.4.5-next.1',
      reason: /plain semver for stable/
    },
    {channel: 'next', version: '', reason: /version required for next/},
    {channel: 'next', version: '5.0.0', reason: /pre-release for next/},
    {
      channel: 'next',
      version: '5.0.0-beta.1',
      reason: /requires a -next\.\* version/
    },
    {channel: 'canary', version: '4.4.5', reason: /pre-release for canary/},
    {
      channel: 'canary',
      version: '4.4.5-next.1',
      reason: /requires a -canary\.\* version/
    },
    {channel: 'nightly', version: '1.0.0', reason: /unknown channel/}
  ]) {
    const result = check(channel, version)

    assert.notEqual(result.status, 0, `${channel} ${version}`)
    assert.match(result.stderr, reason)
  }
})

test('the version is checked in a first job every other job waits for', () => {
  const inputs = job(release, 'inputs')
  const named = inputs.steps.filter((entry) => entry.run)

  assert.equal(inputs.needs, undefined)
  assert.equal(named.length, 1)
  assert.match(named[0].run, /check-release-version\.sh "\$CHANNEL" "\$RAW"$/)

  // No canary is cut and nothing is installed for a version that fails.
  assert.equal(job(release, 'corpus-target').needs, 'inputs')
  assert.ok(job(release, 'publish').needs.includes('inputs'))
  assert.match(job(release, 'publish').if, /needs\.inputs\.result == 'success'/)

  // The publish job checks the version it may have named with the same rule.
  assert.match(
    anyStep(release, 'Validate inputs').run,
    /check-release-version\.sh "\$CHANNEL" "\$VERSION"/
  )
})

// A stand-in gh that keeps releases in one JSON file and logs every call. It
// writes only under the state folder it is given.
const GH_STUB = `#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const args = process.argv.slice(2)
const state = process.env.STUB_STATE
const store = path.join(state, 'releases.json')
fs.appendFileSync(path.join(state, 'calls'), JSON.stringify(args) + '\\n')
const releases = JSON.parse(fs.readFileSync(store, 'utf8'))
const field = (flag, name) => {
  const at = args.findIndex((arg, i) => args[i - 1] === flag && arg.startsWith(name + '='))
  return at === -1 ? undefined : args[at].slice(name.length + 1)
}
const line = (entry) => entry.draft + '\\t' + entry.html_url
if (args.includes('POST')) {
  const entry = {
    tag_name: field('-f', 'tag_name'),
    name: field('-f', 'name'),
    body: field('-f', 'body'),
    draft: field('-F', 'draft') === 'true',
    prerelease: field('-F', 'prerelease') === 'true',
    html_url: 'https://github.com/owner/repo/releases/tag/' + field('-f', 'tag_name')
  }
  fs.writeFileSync(store, JSON.stringify([...releases, entry]))
  if (process.env.STUB_LOSE_ANSWER) {
    console.error('HTTP 502')
    process.exit(1)
  }
  console.log(line(entry))
  process.exit(0)
}
const tag = args[args.indexOf('--jq') + 1].match(/tag_name == "([^"]+)"/)[1]
for (const entry of releases.filter((item) => item.tag_name === tag)) console.log(line(entry))
`

function releaseFixture(existing = []) {
  const dir = temp('ensure-release-')
  const bin = path.join(dir, 'bin')
  const state = path.join(dir, 'state')

  fs.mkdirSync(bin)
  fs.mkdirSync(state)
  fs.writeFileSync(path.join(state, 'calls'), '')
  fs.writeFileSync(path.join(state, 'releases.json'), JSON.stringify(existing))
  fs.writeFileSync(path.join(bin, 'gh'), GH_STUB, {mode: 0o755})

  const output = path.join(dir, 'output')

  fs.writeFileSync(output, '')

  const run = (env = {}) =>
    spawnSync(
      'bash',
      [path.join(scripts, 'ensure-github-release.sh'), '4.4.5'],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH}`,
          GITHUB_REPOSITORY: 'owner/repo',
          GITHUB_OUTPUT: output,
          STUB_STATE: state,
          GH_RETRY_DELAY: '0',
          CHANNEL: 'stable',
          RELEASE_NOTES: '- A highlight',
          ...env
        }
      }
    )

  return {
    run,
    outputs: () => fs.readFileSync(output, 'utf8').trim().split('\n'),
    releases: () =>
      JSON.parse(fs.readFileSync(path.join(state, 'releases.json'), 'utf8')),
    posts: () =>
      fs
        .readFileSync(path.join(state, 'calls'), 'utf8')
        .split('\n')
        .filter((call) => call.includes('"POST"')).length,
    done: () => fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('a tag with no GitHub Release gets one, with the notes as its body', () => {
  const fixture = releaseFixture()

  try {
    const result = fixture.run()

    assert.equal(result.status, 0, result.stderr)

    const [made] = fixture.releases()

    assert.equal(made.tag_name, 'v4.4.5')
    assert.match(made.name, /^4\.4\.5 \([A-Z][a-z]+ \d{1,2}, \d{4}\)$/)
    assert.equal(made.body, '- A highlight')
    assert.equal(made.draft, false)
    assert.equal(made.prerelease, false)
    assert.deepEqual(fixture.outputs(), [
      'url=https://github.com/owner/repo/releases/tag/v4.4.5',
      'draft=false',
      'created=true'
    ])
  } finally {
    fixture.done()
  }
})

test('a release that exists is left as it is, a draft named as one', () => {
  const fixture = releaseFixture([
    {tag_name: 'v4.4.4', draft: false, html_url: 'https://example.com/444'},
    {tag_name: 'v4.4.5', draft: true, html_url: 'https://example.com/untagged'}
  ])

  try {
    const result = fixture.run()

    assert.equal(result.status, 0, result.stderr)
    assert.equal(fixture.posts(), 0)
    assert.equal(fixture.releases().length, 2)
    assert.deepEqual(fixture.outputs(), [
      'url=https://example.com/untagged',
      'draft=true',
      'created=false'
    ])
  } finally {
    fixture.done()
  }
})

test('a draft input makes a draft, a next release a prerelease, empty notes a default', () => {
  const fixture = releaseFixture()

  try {
    const result = fixture.run({
      DRAFT: 'true',
      CHANNEL: 'next',
      RELEASE_NOTES: '  \n'
    })

    assert.equal(result.status, 0, result.stderr)

    const [made] = fixture.releases()

    assert.equal(made.draft, true)
    assert.equal(made.prerelease, true)
    assert.equal(made.body, 'No user-facing changes.')
    assert.ok(fixture.outputs().includes('draft=true'))
  } finally {
    fixture.done()
  }
})

test('a create whose answer was lost is read back, not made twice', () => {
  const fixture = releaseFixture()

  try {
    const result = fixture.run({STUB_LOSE_ANSWER: '1'})

    assert.equal(result.status, 0, result.stderr)
    assert.equal(fixture.posts(), 1)
    assert.equal(fixture.releases().length, 1)
    assert.ok(
      fixture
        .outputs()
        .includes('url=https://github.com/owner/repo/releases/tag/v4.4.5')
    )
  } finally {
    fixture.done()
  }
})

test('the release step runs on a resumed run too', () => {
  const create = anyStep(release, 'Create GitHub Release')

  assert.doesNotMatch(create.if, /resume/)
  assert.match(create.run, /ensure-github-release\.sh "\$VERSION"$/)
})

const TEMPLATE = fs.readFileSync(
  path.join(scripts, 'release-highlights.template.md'),
  'utf8'
)

// An origin whose main holds a release commit under tag v1.0.1, then
// whatever the case adds. The clone sits on the tag, as a resumed job does.
/** @param {{after?: (seed: string) => void, orphan?: boolean}} [options] */
function changelogFixture({after = () => {}, orphan = false} = {}) {
  const dir = temp('resume-changelog-')
  const origin = path.join(dir, 'origin.git')
  const seed = path.join(dir, 'seed')
  const clone = path.join(dir, 'clone')

  git(dir, 'init', '--quiet', '--bare', '-b', 'main', origin)
  git(dir, 'init', '--quiet', '-b', 'main', seed)
  fs.writeFileSync(
    path.join(seed, 'CHANGELOG.md'),
    '## Unreleased\n\n## 1.0.0 (January 1, 2026)\n\n- First.\n'
  )

  fs.writeFileSync(
    path.join(seed, 'RELEASE_HIGHLIGHTS.md'),
    '## Highlights\n\n- Shipped in 1.0.1\n'
  )

  git(seed, 'add', '.')
  git(seed, 'commit', '--quiet', '-m', 'base')
  git(seed, 'remote', 'add', 'origin', origin)
  git(seed, 'push', '--quiet', 'origin', 'main')

  if (orphan) git(seed, 'checkout', '--quiet', '-b', 'side')

  git(seed, 'commit', '--quiet', '--allow-empty', '-m', 'Release stable v1.0.1')
  git(seed, 'tag', 'v1.0.1')
  git(seed, 'push', '--quiet', 'origin', 'refs/tags/v1.0.1')

  if (!orphan) {
    after(seed)
    git(seed, 'push', '--quiet', 'origin', 'main')
  }

  git(dir, 'clone', '--quiet', origin, clone)
  git(clone, 'checkout', '--quiet', 'refs/tags/v1.0.1')

  const output = path.join(dir, 'output')

  fs.writeFileSync(output, '')

  const result = spawnSync(
    'bash',
    [path.join(scripts, 'resume-changelog.sh'), '1.0.1'],
    {
      cwd: clone,
      encoding: 'utf8',
      env: {
        ...GIT_ENV,
        GITHUB_REF_NAME: 'main',
        GITHUB_OUTPUT: output,
        RUNNER_TEMP: dir,
        RELEASE_NOTES: '- Shipped in 1.0.1'
      }
    }
  )
  const outputs = Object.fromEntries(
    fs
      .readFileSync(output, 'utf8')
      .trim()
      .split('\n')
      .map((line) => line.split(/=(.*)/s).slice(0, 2))
  )

  return {
    dir,
    clone,
    origin,
    result,
    outputs,
    done: () => fs.rmSync(dir, {recursive: true, force: true})
  }
}

test('a resumed release moves the changelog on the branch head, not on the tagged tree', () => {
  const fixture = changelogFixture({
    after: (seed) => {
      fs.writeFileSync(path.join(seed, 'later.txt'), 'merged after the tag\n')
      git(seed, 'add', '.')
      git(seed, 'commit', '--quiet', '-m', 'A later merge')
    }
  })

  try {
    const {result, outputs, clone, origin} = fixture

    assert.equal(result.status, 0, result.stdout + result.stderr)
    assert.equal(outputs.committed, 'true')

    const tree = outputs.dir
    const head = git(origin, 'rev-parse', 'refs/heads/main')

    // The commit sits on what main holds now, ready for a plain push.
    assert.equal(git(tree, 'rev-parse', 'HEAD^'), head)
    assert.equal(
      git(tree, 'log', '-1', '--format=%s'),
      'Move the changelog to v1.0.1'
    )

    assert.match(
      fs.readFileSync(path.join(tree, 'CHANGELOG.md'), 'utf8'),
      /^## Unreleased\n\n## 1\.0\.1 \([^)]+\)\n\n- Shipped in 1\.0\.1\n\n## 1\.0\.0 /
    )

    assert.equal(
      fs.readFileSync(path.join(tree, 'RELEASE_HIGHLIGHTS.md'), 'utf8'),
      TEMPLATE
    )

    assert.ok(fs.existsSync(path.join(tree, 'later.txt')))

    // The job still publishes the tagged commit, with a clean tree.
    assert.equal(
      git(clone, 'rev-parse', 'HEAD'),
      git(clone, 'rev-parse', 'refs/tags/v1.0.1^{commit}')
    )

    assert.equal(git(clone, 'status', '--porcelain'), '')
  } finally {
    fixture.done()
  }
})

test('highlights written since the tag belong to the next release and stay', () => {
  const fixture = changelogFixture({
    after: (seed) => {
      fs.writeFileSync(
        path.join(seed, 'RELEASE_HIGHLIGHTS.md'),
        '## Highlights\n\n- For 1.0.2\n'
      )

      git(seed, 'add', '.')
      git(seed, 'commit', '--quiet', '-m', 'Write the next highlights')
    }
  })

  try {
    assert.equal(fixture.outputs.committed, 'true', fixture.result.stderr)
    assert.equal(
      fs.readFileSync(
        path.join(fixture.outputs.dir, 'RELEASE_HIGHLIGHTS.md'),
        'utf8'
      ),
      '## Highlights\n\n- For 1.0.2\n'
    )
  } finally {
    fixture.done()
  }
})

test('a branch that carries the move is left alone', () => {
  const fixture = changelogFixture({
    after: (seed) => {
      fs.writeFileSync(
        path.join(seed, 'CHANGELOG.md'),
        '## Unreleased\n\n## 1.0.1 (January 2, 2026)\n\n- Shipped.\n'
      )

      git(seed, 'add', '.')
      git(seed, 'commit', '--quiet', '-m', 'Move the changelog to v1.0.1')
    }
  })

  try {
    assert.equal(fixture.result.status, 0, fixture.result.stderr)
    assert.deepEqual(fixture.outputs, {committed: 'false'})
    assert.match(fixture.result.stdout, /already carries the changelog/)
  } finally {
    fixture.done()
  }
})

// A changelog longer than a pipe holds: the check must read all of it.
test('a long changelog that carries the move is left alone too', () => {
  const older = '- An older line of the changelog.\n'.repeat(8000)
  const fixture = changelogFixture({
    after: (seed) => {
      fs.writeFileSync(
        path.join(seed, 'CHANGELOG.md'),
        `## Unreleased\n\n## 1.0.1 (January 2, 2026)\n\n- Shipped.\n\n${older}`
      )

      git(seed, 'add', '.')
      git(seed, 'commit', '--quiet', '-m', 'Move the changelog to v1.0.1')
    }
  })

  try {
    assert.equal(fixture.result.status, 0, fixture.result.stderr)
    assert.deepEqual(fixture.outputs, {committed: 'false'})
    assert.match(fixture.result.stdout, /already carries the changelog/)
  } finally {
    fixture.done()
  }
})

test('a tag is looked up by its own name, never by a search of every tag', () => {
  const workflow = fs.readFileSync(
    path.join(scripts, '..', '.github', 'workflows', 'publish-release.yml'),
    'utf8'
  )

  assert.doesNotMatch(workflow, /ls-remote --tags origin \|/)
})

test('a tag the branch never got moves nothing on the branch', () => {
  const fixture = changelogFixture({orphan: true})

  try {
    assert.equal(fixture.result.status, 0, fixture.result.stderr)
    assert.deepEqual(fixture.outputs, {committed: 'false'})
    assert.match(fixture.result.stdout, /::warning title=Changelog not moved::/)
  } finally {
    fixture.done()
  }
})

test('the resumed changelog is pushed by a step that runs only the push script', () => {
  const names = job(release, 'publish').steps.map((entry) => entry.name)
  const move = anyStep(
    release,
    'Move the changelog a resumed release never moved'
  )
  const push = anyStep(
    release,
    'Push the changelog commit of a resumed release'
  )

  assert.match(move.if, /steps\.validate\.outputs\.resume == 'true'/)
  assert.equal(move.env.RELEASE_DEPLOY_KEY, undefined)
  assert.match(push.if, /steps\.resume_changelog\.outputs\.committed == 'true'/)
  assert.match(
    push['working-directory'],
    /steps\.resume_changelog\.outputs\.dir/
  )

  assert.match(
    push.run,
    /^bash "\$GITHUB_WORKSPACE\/scripts\/push-release-refs\.sh" "HEAD:refs\/heads\/\$\{GITHUB_REF_NAME\}"$/
  )

  assert.ok(names.indexOf(move.name) < names.indexOf(push.name))
  assert.ok(
    names.indexOf(push.name) <
      names.indexOf('Publish extension-create [OIDC+provenance]')
  )
})

// Runs a step's shell with a stand-in scripts/announcement-status.sh that
// answers `owed` from OWED_<CHANNEL> and fails `record` when told to.
function runStep(name, env) {
  const dir = temp('announce-step-')
  const summary = path.join(dir, 'summary')
  const output = path.join(dir, 'output')

  fs.mkdirSync(path.join(dir, 'scripts'))
  fs.writeFileSync(summary, '')
  fs.writeFileSync(output, '')
  fs.writeFileSync(
    path.join(dir, 'scripts', 'announcement-status.sh'),
    `#!/usr/bin/env bash
if [ "$1" = "owed" ]; then
  NAME="OWED_$3"
  echo "\${!NAME:-false}"
  exit 0
fi
if [ "\${RECORD_FAILS:-}" = "1" ]; then exit 1; fi
echo "recorded $*"
`
  )

  fs.writeFileSync(path.join(dir, 'step.sh'), anyStep(release, name).run)

  const result = spawnSync('bash', ['-e', path.join(dir, 'step.sh')], {
    cwd: dir,
    encoding: 'utf8',
    env: {
      ...process.env,
      VERSION: '4.4.5',
      GITHUB_OUTPUT: output,
      GITHUB_STEP_SUMMARY: summary,
      ...env
    }
  })
  const read = (file) => fs.readFileSync(file, 'utf8').trim()
  const answer = {
    ...result,
    outputs: read(output),
    summary: read(summary)
  }

  fs.rmSync(dir, {recursive: true, force: true})

  return answer
}

test('a draft release posts nothing, stays owed and says how to post later', () => {
  const held = runStep('Read which announcements are owed', {
    OWED_discord: 'true',
    OWED_x: 'true',
    DRAFT: 'true'
  })

  assert.equal(held.status, 0, held.stderr)
  assert.equal(held.outputs, 'discord=false\nx=false')
  assert.match(held.summary, /HELD, the GitHub Release of v4\.4\.5 is a draft/)
  assert.match(
    held.summary,
    /run this workflow again with channel stable and version 4\.4\.5/
  )

  assert.match(held.stdout, /::warning title=Announcements held/)

  const open = runStep('Read which announcements are owed', {
    OWED_discord: 'true',
    OWED_x: 'false',
    DRAFT: 'false'
  })

  assert.equal(open.outputs, 'discord=true\nx=false')
  assert.equal(open.summary, '')

  // The step reads the release itself, so a resumed run after the draft was
  // published posts, and one that still finds a draft holds again.
  assert.equal(
    anyStep(release, 'Read which announcements are owed').env.DRAFT,
    expr('steps.create_release.outputs.draft')
  )
})

test('a record that fails after a post warns and leaves the job green', () => {
  for (const {name, title} of [
    {
      name: 'Record the Discord announcement',
      title: /Discord announcement not recorded/
    },
    {name: 'Record the X announcement', title: /X announcement not recorded/}
  ]) {
    const failed = runStep(name, {RECORD_FAILS: '1'})

    assert.equal(failed.status, 0, `${name}: ${failed.stderr}`)
    assert.match(failed.stdout, /::warning title=/)
    assert.match(failed.stdout, title)
    assert.match(failed.summary, /POSTED but NOT RECORDED/)

    const recorded = runStep(name, {})

    assert.equal(recorded.status, 0)
    assert.match(recorded.stdout, /^recorded record 4\.4\.5 /)
    assert.equal(recorded.summary, '')
  }
})

// The python the X step hands to the interpreter, run against a local server.
async function postTweet(status, body) {
  const run = anyStep(release, 'Announce on X (Twitter)').run
  const source = run
    .slice(run.indexOf("<<'PY'\n") + 6, run.lastIndexOf('\nPY'))
    .trimStart()
  const dir = temp('announce-x-')
  const output = path.join(dir, 'output')

  fs.writeFileSync(output, '')
  fs.writeFileSync(path.join(dir, 'tweet.py'), source)

  const server = http.createServer((request, response) => {
    request.resume()
    request.on('end', () => {
      response.writeHead(status, {'Content-Type': 'application/json'})
      response.end(JSON.stringify(body))
    })
  })

  await new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve(undefined))
  )

  const address = /** @type {import('node:net').AddressInfo} */ (
    server.address()
  )

  const child = spawn('python3', [path.join(dir, 'tweet.py')], {
    env: {
      ...process.env,
      TWEET: 'Extension.js v4.4.5 is out!',
      X_API_KEY: 'k',
      X_API_SECRET: 's',
      X_ACCESS_TOKEN: 't',
      X_ACCESS_SECRET: 'a',
      X_API_URL: `http://127.0.0.1:${address.port}/2/tweets`,
      GITHUB_OUTPUT: output
    }
  })
  const code = await new Promise((resolve) => child.on('close', resolve))

  server.close()

  const result = fs.readFileSync(output, 'utf8').trim()

  fs.rmSync(dir, {recursive: true, force: true})

  return {code, result}
}

test('a duplicate refusal from X counts as posted, any other refusal fails', async () => {
  assert.deepEqual(await postTweet(201, {data: {id: '1'}}), {
    code: 0,
    result: 'result=Posted'
  })

  assert.deepEqual(
    await postTweet(403, {
      detail: 'You are not allowed to create a Tweet with duplicate content.',
      status: 403
    }),
    {code: 0, result: 'result=Posted by an earlier run, X refused a duplicate'}
  )

  const refused = await postTweet(403, {detail: 'Forbidden', status: 403})

  assert.notEqual(refused.code, 0)
  assert.equal(refused.result, '')

  // The address is the real one unless a spec names another.
  assert.equal(
    anyStep(release, 'Announce on X (Twitter)').env.X_API_URL,
    undefined
  )
})

test('a Discord post made by hand is recorded on the release commit', () => {
  const notify = job(manual, 'notify')
  const names = notify.steps.map((entry) => entry.name)
  const record = anyStep(
    manual,
    'Record the Discord announcement on the release commit'
  )

  assert.equal(notify.permissions.statuses, 'write')
  assert.ok(
    names.indexOf('Send Release Notification') < names.indexOf(record.name)
  )

  assert.match(record.if, /steps\.notify\.outcome == 'success'/)
  assert.match(
    record.run,
    /announcement-status\.sh record "\$\{TAG#v\}" discord "Posted by hand" \|\|/
  )
})

function waitMinutes(file, polls, interval) {
  const text = fs.readFileSync(path.join(scripts, file), 'utf8')

  const read = (name) => {
    const found = text.match(new RegExp(`${name}="\\$\\{[A-Z_]+:-(\\d+)\\}"`))

    assert.ok(found, `${file} sets no ${name}`)

    return Number(found[1])
  }

  return (read(polls) * read(interval)) / 60
}

test('the publish job outlasts every wait npm can hold it for', () => {
  // A publish npm holds is waited for twice, see verify-npm-publish.sh.
  const visible = 2 * waitMinutes('verify-npm-publish.sh', 'POLLS', 'INTERVAL')
  const tarballs = waitMinutes('wait-npm-tarballs.sh', 'POLLS', 'INTERVAL')
  const steps = job(release, 'publish').steps
  const count = (pattern) =>
    steps.filter((entry) => pattern.test(entry.run || '')).length
  const waits =
    visible * count(/verify-npm-publish(es)?\.sh/) +
    tarballs * count(/wait-npm-tarballs\.sh/)
  // The install, the build and the tests when no CI run proved the commit.
  const work = 25

  assert.equal(count(/verify-npm-publish(es)?\.sh/), 2)
  assert.equal(count(/wait-npm-tarballs\.sh/), 2)
  assert.ok(
    job(release, 'publish')['timeout-minutes'] >= waits + work,
    `the waits add up to ${waits} minutes`
  )
})
