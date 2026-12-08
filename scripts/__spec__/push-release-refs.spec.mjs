import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {after, test} from 'node:test'
import {fileURLToPath} from 'node:url'

const script = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  'push-release-refs.sh'
)

// A git stand-in that records how it was called and what the key file looked
// like at push time, then exits with FAKE_GIT_EXIT. Plain strings, not a
// template literal, so bash's ${...} is never read as JavaScript.
const FAKE_GIT = [
  '#!/usr/bin/env bash',
  'key=""',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell expansion in the stand-in git script
  'if [[ "$GIT_SSH_COMMAND" =~ -i\\ ([^ ]+) ]]; then key="${BASH_REMATCH[1]}"; fi',
  '{',
  '  echo "args=$*"',
  '  echo "ssh=$GIT_SSH_COMMAND"',
  '  echo "key=$key"',
  '  if [ -f "$key" ]; then',
  '    echo "key_exists=yes"',
  '    echo "key_body=$(cat "$key")"',
  '    echo "key_mode=$(stat -c %a "$key" 2>/dev/null || stat -f %Lp "$key")"',
  '  else',
  '    echo "key_exists=no"',
  '  fi',
  '} > "$FAKE_GIT_LOG"',
  // biome-ignore lint/suspicious/noTemplateCurlyInString: shell expansion in the stand-in git script
  'exit "${FAKE_GIT_EXIT:-0}"',
  ''
].join('\n')

const tempFolders = []

after(() => {
  for (const folder of tempFolders.splice(0)) {
    fs.rmSync(folder, {recursive: true, force: true})
  }
})

function run(env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-push-'))
  tempFolders.push(dir)
  fs.writeFileSync(path.join(dir, 'git'), FAKE_GIT, {mode: 0o755})
  const log = path.join(dir, 'git.log')
  const result = spawnSync(
    'bash',
    [script, 'HEAD:refs/heads/main', 'refs/tags/v9.9.9'],
    {
      encoding: 'utf8',
      env: {
        PATH: `${dir}:${process.env.PATH}`,
        RUNNER_TEMP: dir,
        GITHUB_REPOSITORY: 'extension-js/extension.js',
        FAKE_GIT_LOG: log,
        ...env
      }
    }
  )
  const called = fs.existsSync(log)
  const fields = called
    ? Object.fromEntries(
        fs
          .readFileSync(log, 'utf8')
          .trim()
          .split('\n')
          .map((line) => [
            line.slice(0, line.indexOf('=')),
            line.slice(line.indexOf('=') + 1)
          ])
      )
    : {}

  return {result, called, fields}
}

const skip = process.platform === 'win32'

test('pushes the refspecs to the SSH remote with the key on disk only during the push', {
  skip
}, () => {
  const {result, called, fields} = run({RELEASE_DEPLOY_KEY: 'fake-private-key'})
  assert.equal(result.status, 0, result.stderr)
  assert.ok(called)
  assert.equal(
    fields.args,
    'push --atomic git@github.com:extension-js/extension.js.git HEAD:refs/heads/main refs/tags/v9.9.9'
  )

  assert.equal(fields.key_exists, 'yes')
  assert.equal(fields.key_body, 'fake-private-key')
  assert.equal(fields.key_mode, '600')
  assert.match(fields.ssh, /-o IdentitiesOnly=yes/)
  assert.match(fields.ssh, /-o StrictHostKeyChecking=yes/)
  assert.match(fields.ssh, /-o UserKnownHostsFile=\S+/)
  assert.equal(
    fs.existsSync(fields.key),
    false,
    'the key file must be gone after the push'
  )
})

test('removes the key file even when the push fails', {skip}, () => {
  const {result, fields} = run({
    RELEASE_DEPLOY_KEY: 'fake-private-key',
    FAKE_GIT_EXIT: '1'
  })
  assert.equal(result.status, 1)
  assert.equal(fs.existsSync(fields.key), false)
})

test('refuses to run without the deploy key and never calls git', {
  skip
}, () => {
  const {result, called} = run({RELEASE_DEPLOY_KEY: ''})
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /RELEASE_DEPLOY_KEY is not set/)
  assert.equal(called, false)
})

// Real git against a local remote: the URL the script pushes to is rewritten
// to a bare repository, so the refusal is the one a moved main gives.
function git(cwd, ...args) {
  // A machine that signs tags or commits would ask for a key or a message.
  const plain = ['-c', 'tag.gpgSign=false', '-c', 'commit.gpgSign=false']
  const result = spawnSync('git', [...plain, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: 'spec',
      GIT_AUTHOR_EMAIL: 'spec@example.com',
      GIT_COMMITTER_NAME: 'spec',
      GIT_COMMITTER_EMAIL: 'spec@example.com'
    }
  })
  assert.equal(result.status, 0, result.stderr)

  return result.stdout.trim()
}

function release(moveMain) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'release-atomic-'))
  tempFolders.push(dir)
  const remote = path.join(dir, 'remote.git')
  const work = path.join(dir, 'work')
  const other = path.join(dir, 'other')

  git(dir, 'init', '--quiet', '--bare', '--initial-branch=main', remote)
  git(dir, 'clone', '--quiet', remote, work)
  git(work, 'commit', '--quiet', '--allow-empty', '-m', 'base')
  git(work, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main')

  if (moveMain) {
    git(dir, 'clone', '--quiet', remote, other)
    git(other, 'commit', '--quiet', '--allow-empty', '-m', 'merged meanwhile')
    git(other, 'push', '--quiet', 'origin', 'HEAD:refs/heads/main')
  }

  git(work, 'commit', '--quiet', '--allow-empty', '-m', 'Release stable v9.9.9')
  git(work, 'tag', 'v9.9.9')

  const result = spawnSync(
    'bash',
    [script, 'HEAD:refs/heads/main', 'refs/tags/v9.9.9'],
    {
      cwd: work,
      encoding: 'utf8',
      env: {
        ...process.env,
        RUNNER_TEMP: dir,
        GITHUB_REPOSITORY: 'extension-js/extension.js',
        RELEASE_DEPLOY_KEY: 'fake-private-key',
        GIT_CONFIG_COUNT: '1',
        GIT_CONFIG_KEY_0: `url.${remote}.insteadOf`,
        GIT_CONFIG_VALUE_0: 'git@github.com:extension-js/extension.js.git'
      }
    }
  )
  const tags = git(remote, 'tag', '--list')

  return {result, tags, head: git(work, 'rev-parse', 'HEAD'), remote}
}

test('leaves no tag behind when main moved and refuses the release commit', {
  skip
}, () => {
  const {result, tags} = release(true)
  assert.notEqual(result.status, 0)
  assert.equal(tags, '', 'the tag must not land without its commit on main')
})

test('lands the release commit and its tag together on an unmoved main', {
  skip
}, () => {
  const {result, tags, head, remote} = release(false)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(tags, 'v9.9.9')
  assert.equal(git(remote, 'rev-parse', 'refs/heads/main'), head)
})
