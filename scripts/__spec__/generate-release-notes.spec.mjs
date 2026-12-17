import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

import {
  assertCommentsClosed,
  buildTweet,
  classify,
  cutAtWord,
  dependencyChanges,
  findAnchor,
  formatDiscord,
  formatMarkdown,
  getCommits,
  readFolded,
  readHighlights,
  resolveRange,
  stripHtmlComments
} from '../generate-release-notes.mjs'

const commit = (subject, files = [], manifests = [], short = 'abc1234') => ({
  full: `${short}0000000000000000000000000000000000`,
  short,
  subject,
  files,
  manifests
})

const manifest = (path, before, after) => ({path, before, after})

// what reaches a user

test('a commit that changes nothing a package ships is internal', () => {
  /** @type {[string, string[]][]} */
  const internal = [
    ['Link the README to the templates page', ['README.md', 'docs/x.mdx']],
    [
      'Time a Windows quit from the Ctrl+C, not from the compile',
      ['programs/extension/__spec__/exec/teardown.contract.spec.ts']
    ],
    ['Type the develop specs', ['programs/develop/plugin-css/a.spec.ts']],
    ['Give each run its own group', ['.github/workflows/ci.yml']],
    ['Move the gate pin', ['scripts/bump-release-gates.mjs']],
    ['Add the quit line to the release notes', ['RELEASE_HIGHLIGHTS.md']],
    ['Say what the package does', ['programs/create/README.md']],
    ['Run the specs through the wrapper', ['programs/develop/vitest.config.ts']]
  ]

  for (const [subject, files] of internal) {
    assert.equal(classify(commit(subject, files)), 'internal', subject)
  }
})

test('a commit that changes shipped source is shipped', () => {
  const shipped = [
    'programs/develop/lib/stats-handler.ts',
    'programs/extension/browsers/index.ts',
    'programs/create/templates/javascript/manifest.json',
    'extensions/extension-js-devtools/pages/welcome/scripts.ts',
    // Copied into extension-develop as it is.
    'programs/extension/__spec__/contract/ready.schema.json'
  ]

  for (const file of shipped) {
    assert.equal(
      classify(commit('Change', ['README.md', file])),
      'shipped',
      file
    )
  }

  assert.equal(
    classify(
      commit('Change', ['programs/extension/__spec__/contract/x.spec.ts'])
    ),
    'internal'
  )
})

test('a published manifest counts by what a user installs', () => {
  const file = 'programs/develop/package.json'
  const dev = manifest(
    file,
    {devDependencies: {svelte: '^5.50.0'}, scripts: {test: 'vitest run'}},
    {devDependencies: {svelte: '^5.59.1'}, scripts: {test: 'node run.mjs'}}
  )
  const runtime = manifest(
    file,
    {dependencies: {ws: '^8.21.0'}},
    {dependencies: {ws: '^8.23.0'}}
  )
  const surface = manifest(
    file,
    {engines: {node: '>=20'}},
    {engines: {node: '>=22'}}
  )

  assert.equal(classify(commit('Bump Svelte', [file], [dev])), 'internal')
  // The bump a reader of the notes is looking for.
  assert.equal(
    classify(commit('Bump ws from 8.21.0 to 8.23.0', [file], [runtime])),
    'dependency'
  )

  assert.equal(classify(commit('Need Node 22', [file], [surface])), 'shipped')
  assert.equal(
    classify(
      commit('Bump the codeql-action group with 3 updates', [
        '.github/workflows/codeql.yml'
      ])
    ),
    'internal'
  )
})

test('dependency changes read as one line per package over the range', () => {
  const file = 'programs/extension/package.json'
  // Newest first, as git log prints them.
  const commits = [
    commit(
      'Bump ws again',
      [file],
      [
        manifest(
          file,
          {dependencies: {ws: '^8.22.0'}},
          {dependencies: {ws: '^8.23.0'}}
        )
      ]
    ),
    commit(
      'Drop the update check, add semver',
      [file],
      [
        manifest(
          file,
          {dependencies: {'update-check': '1.5.4', ws: '^8.22.0'}},
          {dependencies: {semver: '^7.7.0', ws: '^8.22.0'}}
        )
      ]
    ),
    commit(
      'Bump ws',
      [file],
      [
        manifest(
          file,
          {dependencies: {ws: '^8.21.0', 'extension-develop': 'workspace:*'}},
          {dependencies: {ws: '^8.22.0', 'extension-develop': 'workspace:^'}}
        )
      ]
    ),
    commit(
      'Try a version and go back',
      [file],
      [
        manifest(
          file,
          {dependencies: {less: '4.9.1'}},
          {dependencies: {less: '4.9.2'}}
        )
      ]
    ),
    commit(
      'Try a version',
      [file],
      [
        manifest(
          file,
          {dependencies: {less: '4.9.2'}},
          {dependencies: {less: '4.9.1'}}
        )
      ]
    )
  ]

  assert.deepEqual(dependencyChanges(commits), [
    'added semver 7.7.0',
    'removed update-check',
    'ws 8.21.0 to 8.23.0'
  ])
})

test('readHighlights parses bullets and ignores HTML-comment instructions', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hl-'))
  const file = path.join(dir, 'RELEASE_HIGHLIGHTS.md')
  writeFileSync(
    file,
    [
      '<!--',
      '  instructions',
      '  - **example**, commented bullet must be ignored',
      '-->',
      '',
      '## Highlights',
      '',
      '- **`extension publish`**, share a build via URL',
      '- Safari (alpha) support'
    ].join('\n')
  )

  assert.deepEqual(readHighlights(file), [
    '**`extension publish`**, share a build via URL',
    'Safari (alpha) support'
  ])

  rmSync(dir, {recursive: true, force: true})
})

test('readHighlights returns [] for the empty template and missing file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hl-'))
  const file = path.join(dir, 'RELEASE_HIGHLIGHTS.md')
  writeFileSync(file, '<!-- instructions -->\n\n## Highlights\n')
  assert.deepEqual(readHighlights(file), [])
  assert.deepEqual(readHighlights(path.join(dir, 'nope.md')), [])
  rmSync(dir, {recursive: true, force: true})
})

test('a comment that never closes stops the notes instead of hiding sections', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'hl-'))
  const file = path.join(dir, 'RELEASE_HIGHLIGHTS.md')
  // The 4.4.0 shape: the template comment lost its closer and indented the heading.
  writeFileSync(
    file,
    [
      '<!--',
      '  Example:',
      '  ## Highlights',
      '',
      '- **Faster dev rebuilds**, one sentence',
      '',
      '## Also',
      '',
      '- one line'
    ].join('\n')
  )

  assert.throws(() => readHighlights(file), /line 1 that is never closed/)
  assert.throws(() => readFolded(file, '4.4.0'), /never closed/)
  rmSync(dir, {recursive: true, force: true})
})

test('the repo highlights file closes every comment it opens', () => {
  const file = fileURLToPath(
    new URL('../../RELEASE_HIGHLIGHTS.md', import.meta.url)
  )
  assert.doesNotThrow(() =>
    assertCommentsClosed(readFileSync(file, 'utf8'), file)
  )
})

// formatters

const shipped = commit('Keep the Safari page a script opens (#1499)', [
  'programs/develop/lib/a.ts'
])
const internal = commit('Loop the quit hunt in PowerShell (#1471)', [
  '.github/workflows/windows-quit-hunt.yml'
])

test('written notes print no commit list, only a link to it', () => {
  const md = formatMarkdown({
    highlights: ['**Big thing**, does X'],
    commits: [shipped, internal],
    dependencies: ['ws 8.21.0 to 8.23.0'],
    compare: {
      from: '9.9.8',
      url: 'https://example.com/repo/compare/v9.9.8...v9.9.9'
    }
  })

  assert.equal(
    md,
    [
      '### Highlights',
      '',
      '- **Big thing**, does X',
      '',
      'Dependencies: ws 8.21.0 to 8.23.0.',
      '',
      '[All commits since 9.9.8](https://example.com/repo/compare/v9.9.8...v9.9.9)'
    ].join('\n')
  )

  assert.doesNotMatch(
    md,
    /#1499|#1471|commit\/|Other changes|### (Features|Fixes)/
  )
})

test('a release nobody wrote up lists only the commits that ship', () => {
  const md = formatMarkdown({highlights: [], commits: [shipped, internal]})

  assert.equal(md, '- Keep the Safari page a script opens (#1499)')
})

test('upgrade notes come first and open, the long tail is folded', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'folded-'))
  const file = path.join(dir, 'RELEASE_HIGHLIGHTS.md')
  writeFileSync(
    file,
    [
      '<!-- ## Also',
      '- a bullet inside the instructions -->',
      '## Highlights',
      '',
      '- **Big thing**, does X',
      '',
      '## Also',
      '',
      '- A smaller thing',
      '- Another one',
      '',
      '## Upgrade notes',
      '',
      '- Rename the code'
    ].join('\n')
  )

  assert.deepEqual(readHighlights(file), ['**Big thing**, does X'])
  const folded = readFolded(file, '9.9.9')
  assert.deepEqual(folded, [
    {title: 'Also in 9.9.9', items: ['A smaller thing', 'Another one']},
    {title: 'Upgrade notes', items: ['Rename the code']}
  ])

  // What to do before the bump is read first, and is not folded away.
  const md = formatMarkdown({
    highlights: readHighlights(file),
    folded,
    commits: [shipped]
  })
  assert.equal(
    md,
    [
      '### Upgrade notes',
      '',
      '- Rename the code',
      '',
      '### Highlights',
      '',
      '- **Big thing**, does X',
      '',
      '### Also in 9.9.9',
      '',
      '<details>',
      '<summary>2 more changes</summary>',
      '',
      '- A smaller thing',
      '- Another one',
      '',
      '</details>'
    ].join('\n')
  )

  writeFileSync(
    file,
    '## Highlights\n\n- Only this\n\n## Also\n\n## Upgrade notes\n'
  )

  assert.deepEqual(readFolded(file, '9.9.9'), [])
  assert.deepEqual(readFolded(path.join(dir, 'nope.md')), [])
  rmSync(dir, {recursive: true, force: true})
})

test('formatMarkdown says so when nothing reaches a user', () => {
  assert.equal(
    formatMarkdown({highlights: [], commits: [internal]}),
    '- No user-facing changes.'
  )
})

test('formatDiscord leads with what was written, never with counts', () => {
  const commits = [shipped, internal]
  const also = ['One', 'Two', 'Three', 'Four']

  const withHl = formatDiscord({
    highlights: ['Curated headline'],
    also,
    upgradeNotes: ['Rename the code'],
    commits,
    notesUrl: 'https://example.com/notes'
  })
  assert.equal(
    withHl,
    [
      '- Curated headline',
      '',
      'Read the upgrade notes before you update.',
      '',
      '[Full release notes](https://example.com/notes)'
    ].join('\n')
  )

  // A release with no headline still says what it holds, as 4.4.2 did not.
  const noHl = formatDiscord({highlights: [], also, commits, notesUrl: ''})
  assert.equal(noHl, '- One\n- Two\n- Three')

  const bare = formatDiscord({highlights: [], commits, notesUrl: ''})
  assert.equal(bare, '- Keep the Safari page a script opens (#1499)')
  assert.doesNotMatch(`${withHl}${noHl}${bare}`, /\d+ (features|fixes|other)/)
})

test('buildTweet strips markdown, caps length, and appends the url', () => {
  const tweet = buildTweet({
    version: '3.19.0',
    highlights: ['**`extension publish`**, share a [build](https://x) via URL'],
    notesUrl: 'https://example.com/notes'
  })
  assert.match(tweet, /Extension\.js v3\.19\.0 is out!/)
  assert.doesNotMatch(tweet, /[`*]/)
  assert.doesNotMatch(tweet, /\]\(/) // no markdown link syntax
  assert.match(tweet, /https:\/\/example\.com\/notes$/)
})

test('a headline too long for the tweet ends at a word, outside a quoted phrase', () => {
  const headline =
    'A theme project run with `--browser=opera` or `--browser=yandex` now stops before launch with one line saying the browser does not load themes, so Opera never shows its "Failed to load extension" dialog.'
  const [, , body] = buildTweet({
    version: '4.4.5',
    highlights: [headline]
  }).split('\n')

  assert.ok(body.length <= 180, String(body.length))
  assert.match(body, /so Opera never shows its\.\.\.$/)
  assert.equal(body.split('"').length % 2, 1)

  // A word the limit falls inside is dropped whole.
  assert.equal(cutAtWord('aaaa bbbb cccc dddd', 15), 'aaaa bbbb...')
  assert.equal(cutAtWord('aaaa bbbb, cccc dddd', 15), 'aaaa bbbb...')
  assert.equal(cutAtWord('fits whole', 15), 'fits whole')
})

test('buildTweet never posts a commit subject', () => {
  assert.match(
    buildTweet({
      version: '4.4.2',
      highlights: [],
      also: ['A build stops early']
    }),
    /A build stops early$/
  )

  assert.equal(buildTweet({version: '4.4.2', highlights: [], also: []}), '')
})

// anchor / range (temp git repo)

test('findAnchor picks the most recent on-branch release boundary, excluding the current version', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-notes-git-'))
  const run = (...args) =>
    execFileSync('git', args, {cwd: dir, encoding: 'utf8'}).trim()
  const commitEmpty = (msg) =>
    execFileSync('git', ['commit', '--allow-empty', '-m', msg], {cwd: dir})

  run('init', '-q')
  run('config', 'user.email', 'test@example.com')
  run('config', 'user.name', 'Test')
  run('config', 'commit.gpgsign', 'false')

  commitEmpty('Initial work')
  commitEmpty('release(stable): v3.17.0')
  commitEmpty('Add a feature after 3.17')
  commitEmpty('release(stable): v3.18.0')
  commitEmpty('chore(release): move changelog to v3.18.0')
  commitEmpty('Work toward 3.19')

  const prevCwd = process.cwd()

  try {
    process.chdir(dir)
    // Releasing 3.19.0: anchor must be the most recent 3.18.0 boundary,
    // never the 3.19.0 release itself.
    const anchor = findAnchor('HEAD', '3.19.0')
    const subject = execFileSync('git', ['log', '-1', '--format=%s', anchor], {
      cwd: dir,
      encoding: 'utf8'
    }).trim()
    assert.equal(subject, 'chore(release): move changelog to v3.18.0')

    const range = resolveRange('3.19.0', undefined, 'HEAD')
    assert.match(range, /\.\.HEAD$/)
  } finally {
    process.chdir(prevCwd)
    rmSync(dir, {recursive: true, force: true})
  }
})

test('findAnchor excludes the current version when its boundary already exists', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-notes-git-'))
  const run = (...args) =>
    execFileSync('git', args, {cwd: dir, encoding: 'utf8'}).trim()

  run('init', '-q')
  run('config', 'user.email', 'test@example.com')
  run('config', 'user.name', 'Test')
  run('config', 'commit.gpgsign', 'false')
  execFileSync(
    'git',
    ['commit', '--allow-empty', '-m', 'release(stable): v3.17.0'],
    {cwd: dir}
  )

  execFileSync('git', ['commit', '--allow-empty', '-m', 'feature'], {
    cwd: dir
  })

  execFileSync(
    'git',
    ['commit', '--allow-empty', '-m', 'release(stable): v3.18.0'],
    {cwd: dir}
  )

  const prevCwd = process.cwd()

  try {
    process.chdir(dir)
    // Backfilling 3.18.0 (its boundary is HEAD): anchor must skip to 3.17.0.
    const anchor = findAnchor('HEAD', '3.18.0')
    const subject = execFileSync('git', ['log', '-1', '--format=%s', anchor], {
      cwd: dir,
      encoding: 'utf8'
    }).trim()
    assert.equal(subject, 'release(stable): v3.17.0')
  } finally {
    process.chdir(prevCwd)
    rmSync(dir, {recursive: true, force: true})
  }
})

test('release boundaries resolve across the legacy and house-style subjects', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'gen-notes-git-'))
  const run = (...args) =>
    execFileSync('git', args, {cwd: dir, encoding: 'utf8'}).trim()
  const commitEmpty = (msg) =>
    execFileSync('git', ['commit', '--allow-empty', '-m', msg], {cwd: dir})

  run('init', '-q')
  run('config', 'user.email', 'test@example.com')
  run('config', 'user.name', 'Test')
  run('config', 'commit.gpgsign', 'false')

  commitEmpty('release(stable): v4.0.14')
  commitEmpty('chore(release): move changelog to v4.0.14')
  commitEmpty('Add the legacy-era feature')
  commitEmpty('Release stable v4.0.15')
  commitEmpty('Move the changelog to v4.0.15')
  commitEmpty('Add a package managers table')
  commitEmpty('Fix the boundary regression')

  const prevCwd = process.cwd()

  try {
    process.chdir(dir)
    // Cutting 4.0.16: the newest boundary is house style, not conventional.
    const anchor = findAnchor('HEAD', '4.0.16')
    const subject = run('log', '-1', '--format=%s', anchor)
    assert.equal(subject, 'Move the changelog to v4.0.15')

    // Neither subject style may reach the notes body.
    const subjects = getCommits(`${anchor}..HEAD`).map((c) => c.subject)
    assert.deepEqual(subjects, [
      'Fix the boundary regression',
      'Add a package managers table'
    ])

    // Cutting 4.0.15 itself skips its own boundary back to the legacy one.
    const previous = findAnchor('HEAD', '4.0.15')
    assert.equal(
      run('log', '-1', '--format=%s', previous),
      'chore(release): move changelog to v4.0.14'
    )
  } finally {
    process.chdir(prevCwd)
    rmSync(dir, {recursive: true, force: true})
  }
})

test('stripHtmlComments leaves no comment marker, nested or unclosed', () => {
  assert.equal(stripHtmlComments('a<!-- x -->b'), 'ab')
  assert.equal(stripHtmlComments('a<!-<!-- x -->- y -->b'), 'ab')
  assert.equal(stripHtmlComments('a<!-- never closed'), 'a never closed')
  assert.ok(!stripHtmlComments('<!<!--<!-- x -->-->-- y').includes('<!--'))
})
