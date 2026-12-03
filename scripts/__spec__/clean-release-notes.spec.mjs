import assert from 'node:assert/strict'
import test from 'node:test'
import {bodyFromChangelog, cleanBody} from '../clean-release-notes.mjs'

test('drops the release bookkeeping lines and keeps every change', () => {
  const body = [
    '## Changes',
    '',
    '- Fix the Firefox reload (#12)',
    '- chore(release): 4.1.0',
    '- release(stable): v4.1.0',
    '- Release stable v4.1.0',
    '- Move the changelog to v4.1.0',
    '',
    '',
    '',
    '- Add a flag (#13)'
  ].join('\n')

  assert.equal(
    cleanBody(body),
    '## Changes\n\n- Fix the Firefox reload (#12)\n\n- Add a flag (#13)'
  )
})

test('keeps a change whose title only mentions a release', () => {
  const body = '- Release notes link the right tag (#20)\n'

  assert.equal(cleanBody(body), '- Release notes link the right tag (#20)')
})

test('passes an empty or missing body through', () => {
  assert.equal(cleanBody(''), '')
  assert.equal(cleanBody(null), null)
})

test('a release body is its changelog section, and only its own', () => {
  const changelog = [
    '# Changelog',
    '',
    '## Unreleased',
    '',
    '## 4.4.2 (November 30, 2026)',
    '',
    '- A build stops early',
    '',
    '### Fixes',
    '',
    '- Keep the page',
    '',
    '## 4.4.20 (December 1, 2026)',
    '',
    '- Another release',
    '',
    '## 3.8.1',
    '',
    '- No user-facing changes.',
    ''
  ].join('\n')

  assert.equal(
    bodyFromChangelog(changelog, 'v4.4.2'),
    '- A build stops early\n\n### Fixes\n\n- Keep the page'
  )

  assert.equal(
    bodyFromChangelog(changelog, 'v3.8.1'),
    '- No user-facing changes.'
  )

  assert.equal(bodyFromChangelog(changelog, 'v4.4'), null)
  assert.equal(bodyFromChangelog(changelog, 'extension@1.4.4'), null)
  assert.equal(bodyFromChangelog(changelog, 'vUnreleased'), null)
})
