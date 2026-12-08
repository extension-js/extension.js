import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {registerDocsCommand, saveDocs} from '../commands/docs'
import {
  AGENTS_BLOCK_END,
  AGENTS_BLOCK_START,
  mergeAgentsFile,
  pageFileFor,
  renderAgentsBlock,
  splitDocsPages
} from '../helpers/docs-snapshot'
import {
  makeProgram,
  runCli,
  stubCommandEnv,
  stubProcessExit
} from './command-harness'

const SITE = [
  '# Extension.js',
  '',
  '> This file is very large and may be truncated.',
  '',
  '> ## Agent Instructions',
  '> Use --no-browser to skip the browser launch.',
  '',
  '# Build command',
  'Source: https://extension.js.org/docs/commands/build',
  '',
  'Build the extension.',
  '',
  '# A heading inside the page',
  '',
  'Still the build page.',
  '',
  '# Browsers',
  'Source: https://extension.js.org/docs/browsers/index',
  '',
  'Every browser.',
  '',
  '# A blog post',
  'Source: https://extension.js.org/blog/some-post',
  '',
  'News.',
  '',
  '# An escape',
  'Source: https://extension.js.org/docs/%2e%2e/%2e%2e/outside',
  '',
  'Never written.',
  ''
].join('\n')

interface Call {
  url: string
  agent: string
}

function depsFor(
  cwd: string,
  options: {
    version?: string
    text?: string
    fail?: string
    status?: number
    now?: string
  }
) {
  const calls: Call[] = []

  return {
    calls,
    deps: {
      cwd: () => cwd,
      now: () => new Date(options.now ?? '2026-12-04T12:00:00.000Z'),
      cliVersion: () => options.version ?? '4.4.3',
      fetchDocs: async (
        url: string,
        init: {headers: Record<string, string>}
      ) => {
        calls.push({url, agent: init.headers['user-agent']})

        if (options.fail) throw new Error(options.fail)

        return {
          ok: (options.status ?? 200) === 200,
          status: options.status ?? 200,
          text: async () => options.text ?? SITE
        }
      }
    }
  }
}

async function failureOf(run: Promise<unknown>) {
  try {
    await run
  } catch (error) {
    return (error as {failure: {code: string; message: string; hint: string}})
      .failure
  }

  throw new Error('expected a refusal')
}

describe('extension docs', () => {
  let project: string

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'docs-command-'))
  })

  afterEach(() => {
    fs.rmSync(project, {recursive: true, force: true})
  })

  it('splits the site file into the pages under /docs only', () => {
    const snapshot = splitDocsPages(SITE)

    expect(snapshot.pages.map((page) => page.file)).toEqual([
      'browsers/index.md',
      'commands/build.md'
    ])

    expect(snapshot.pages[1].body).toContain('Still the build page.')
    expect(snapshot.preamble).toContain('Agent Instructions')
    expect(snapshot.preamble).not.toContain('may be truncated')
  })

  it('never maps a served path outside the folder', () => {
    expect(pageFileFor('https://extension.js.org/docs/a/b')).toBe('a/b.md')
    expect(pageFileFor('https://extension.js.org/docs/../x')).toBeUndefined()
    expect(pageFileFor('https://extension.js.org/docs/.git/x')).toBeUndefined()
    expect(pageFileFor('https://extension.js.org/docs')).toBeUndefined()
    expect(pageFileFor('not a url')).toBeUndefined()
  })

  it('saves the pages, an index, a stamp and an agent pointer', async () => {
    const {deps, calls} = depsFor(project, {})
    const {status, value} = await saveDocs(undefined, {}, deps)
    const folder = path.join(project, '.extension-js-docs')

    expect(status).toBe('saved')
    expect(value).toMatchObject({
      folder: '.extension-js-docs',
      pages: 2,
      cliVersion: '4.4.3',
      fetchedAt: '2026-12-04T12:00:00.000Z',
      agentsFile: 'created'
    })

    expect(calls).toEqual([
      {
        url: 'https://extension.js.org/llms-full.txt',
        agent: 'extension-js-cli/4.4.3'
      }
    ])

    expect(
      fs.readFileSync(path.join(folder, 'commands/build.md'), 'utf8')
    ).toBe(
      '# Build command\nSource: https://extension.js.org/docs/commands/build\n\nBuild the extension.\n\n# A heading inside the page\n\nStill the build page.\n'
    )

    expect(fs.existsSync(path.join(project, 'outside.md'))).toBe(false)

    const index = fs.readFileSync(path.join(folder, 'README.md'), 'utf8')

    expect(index).toContain('Extension.js 4.4.3 on 2026-12-04')
    expect(index).toContain('- [Build command](commands/build.md)')
    expect(
      JSON.parse(fs.readFileSync(path.join(folder, 'docs.json'), 'utf8'))
    ).toMatchObject({
      generator: 'extension docs',
      cliVersion: '4.4.3',
      pages: 2
    })

    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toContain(
      '`.extension-js-docs/README.md` lists every page'
    )

    expect(fs.readdirSync(project).sort()).toEqual([
      '.extension-js-docs',
      'AGENTS.md'
    ])
  })

  it('answers from disk on the same CLI version, with no network', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const offline = depsFor(project, {fail: 'getaddrinfo ENOTFOUND'})
    const {status, value} = await saveDocs(undefined, {}, offline.deps)

    expect(status).toBe('current')
    expect(value.agentsFile).toBe('unchanged')
    expect(offline.calls).toEqual([])
  })

  it('checks a copy of the same version again once it is three days old', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const stampPath = path.join(project, '.extension-js-docs/docs.json')
    const fresh = depsFor(project, {now: '2026-12-07T11:59:00.000Z'})

    expect((await saveDocs(undefined, {}, fresh.deps)).status).toBe('current')
    expect(fresh.calls).toEqual([])

    // The site still serves the same bytes: one read, and the clock restarts.
    const same = depsFor(project, {now: '2026-12-07T12:00:00.000Z'})

    expect((await saveDocs(undefined, {}, same.deps)).status).toBe('current')
    expect(same.calls).toHaveLength(1)
    expect(JSON.parse(fs.readFileSync(stampPath, 'utf8')).fetchedAt).toBe(
      '2026-12-07T12:00:00.000Z'
    )

    const settled = depsFor(project, {now: '2026-12-08T12:00:00.000Z'})

    await saveDocs(undefined, {}, settled.deps)
    expect(settled.calls).toEqual([])

    // The release docs landed since: the copy is replaced with no --force.
    const released = depsFor(project, {
      now: '2026-12-11T12:00:00.000Z',
      text: SITE.replace('Build the extension.', 'Build it, as of 4.4.3.')
    })
    const {status, value} = await saveDocs(undefined, {}, released.deps)

    expect(status).toBe('saved')
    expect(value.fetchedAt).toBe('2026-12-11T12:00:00.000Z')
    expect(
      fs.readFileSync(
        path.join(project, '.extension-js-docs/commands/build.md'),
        'utf8'
      )
    ).toContain('as of 4.4.3')
  })

  it('answers from an aged copy when the site does not', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const stampPath = path.join(project, '.extension-js-docs/docs.json')
    const before = fs.readFileSync(stampPath, 'utf8')

    for (const options of [
      {fail: 'getaddrinfo ENOTFOUND'},
      {status: 503},
      {text: 'not the docs'}
    ]) {
      const late = depsFor(project, {
        ...options,
        now: '2026-12-20T12:00:00.000Z'
      })
      const {status, value} = await saveDocs(undefined, {}, late.deps)

      expect(status).toBe('current')
      expect(value.pages).toBe(2)
      expect(late.calls).toHaveLength(1)
      expect(fs.readFileSync(stampPath, 'utf8')).toBe(before)
    }
  })

  it('fetches again on --force and after an upgrade', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const forced = depsFor(project, {})

    expect((await saveDocs(undefined, {force: true}, forced.deps)).status).toBe(
      'saved'
    )

    expect(forced.calls).toHaveLength(1)

    const upgraded = depsFor(project, {version: '4.5.0'})
    const {status, value} = await saveDocs(undefined, {}, upgraded.deps)

    expect(status).toBe('saved')
    expect(value.agentsFile).toBe('updated')
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toContain(
      'Extension.js 4.5.0'
    )
  })

  it('removes a page the site no longer serves', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const smaller = SITE.replace(
      'Source: https://extension.js.org/docs/browsers/index',
      'Source: https://extension.js.org/blog/moved'
    )

    await saveDocs(
      undefined,
      {force: true},
      depsFor(project, {text: smaller}).deps
    )

    expect(
      fs.existsSync(path.join(project, '.extension-js-docs/browsers/index.md'))
    ).toBe(false)
  })

  it('keeps the old copy whole when the fetch fails', async () => {
    await saveDocs(undefined, {}, depsFor(project, {}).deps)

    const before = fs.readFileSync(
      path.join(project, '.extension-js-docs/docs.json'),
      'utf8'
    )

    for (const options of [{fail: 'fetch failed'}, {status: 503}]) {
      const failure = await failureOf(
        saveDocs(undefined, {force: true}, depsFor(project, options).deps)
      )

      expect(failure.code).toBe('E_NETWORK')
      expect(failure.hint).toContain('Nothing was changed.')
    }

    // The site answered, in a layout this CLI does not split.
    for (const text of ['<html>maintenance</html>', '## Build\n\nNo source.']) {
      const failure = await failureOf(
        saveDocs(undefined, {force: true}, depsFor(project, {text}).deps)
      )

      expect(failure.code).toBe('E_NOT_IMPLEMENTED')
      expect(failure.message).toContain(
        'in a format Extension.js 4.4.3 does not read'
      )

      expect(failure.hint).toBe(
        'Upgrade the CLI and run the command again. Nothing was changed.'
      )
    }

    expect(
      fs.readFileSync(
        path.join(project, '.extension-js-docs/docs.json'),
        'utf8'
      )
    ).toBe(before)

    expect(
      fs.readdirSync(project).filter((name) => name.includes('.tmp-'))
    ).toEqual([])
  })

  it('refuses a folder that holds files it did not write', async () => {
    fs.mkdirSync(path.join(project, 'notes'))
    fs.writeFileSync(path.join(project, 'notes/mine.md'), 'mine')

    const {deps, calls} = depsFor(project, {})
    const failure = await failureOf(saveDocs(undefined, {dir: 'notes'}, deps))

    expect(failure.code).toBe('E_DESTINATION_NOT_EMPTY')
    expect(calls).toEqual([])
    expect(fs.readFileSync(path.join(project, 'notes/mine.md'), 'utf8')).toBe(
      'mine'
    )
  })

  it('refuses a --dir outside the project and a missing project', async () => {
    const {deps} = depsFor(project, {})

    for (const dir of [
      '..',
      '../elsewhere',
      '.',
      path.resolve(project, '..')
    ]) {
      expect((await failureOf(saveDocs(undefined, {dir}, deps))).code).toBe(
        'E_INVALID_OPTION'
      )
    }

    expect((await failureOf(saveDocs('missing', {}, deps))).code).toBe(
      'E_PROJECT_NOT_FOUND'
    )
  })

  it('saves into an empty folder and a nested --dir', async () => {
    fs.mkdirSync(path.join(project, 'vendor/docs'), {recursive: true})

    const {deps} = depsFor(project, {})
    const {value} = await saveDocs(undefined, {dir: 'vendor/docs'}, deps)

    expect(value.folder).toBe('vendor/docs')
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toContain(
      '`vendor/docs/README.md`'
    )
  })

  it('leaves AGENTS.md alone on --no-agents-file', async () => {
    fs.writeFileSync(path.join(project, 'AGENTS.md'), 'mine\n')

    const {deps} = depsFor(project, {})
    const {value} = await saveDocs(undefined, {agentsFile: false}, deps)

    expect(value.agentsFile).toBe('skipped')
    expect(fs.readFileSync(path.join(project, 'AGENTS.md'), 'utf8')).toBe(
      'mine\n'
    )
  })

  it('touches only its own block of an existing AGENTS.md', () => {
    const block = renderAgentsBlock('.extension-js-docs', '4.4.3')
    const mine = '# My rules\n\nNever push to main.'
    const added = mergeAgentsFile(mine, block)

    expect(added.change).toBe('updated')
    expect(added.content).toBe(`${mine}\n\n${block}\n`)
    expect(mergeAgentsFile(added.content, block).change).toBe('unchanged')

    const after = `${added.content}\n## More of mine\n`
    const next = mergeAgentsFile(
      after,
      renderAgentsBlock('.extension-js-docs', '4.5.0')
    )

    expect(next.change).toBe('updated')
    expect(next.content.startsWith(`${mine}\n\n${AGENTS_BLOCK_START}`)).toBe(
      true
    )

    expect(
      next.content.endsWith(`${AGENTS_BLOCK_END}\n\n## More of mine\n`)
    ).toBe(true)

    expect(next.content).toContain('Extension.js 4.5.0')
    expect(next.content).not.toContain('Extension.js 4.4.3')
    expect(next.content.split(AGENTS_BLOCK_START)).toHaveLength(2)
  })

  it('removes no owner text when AGENTS.md holds one marker alone', () => {
    const block = renderAgentsBlock('.extension-js-docs', '4.4.3')
    const newer = renderAgentsBlock('.extension-js-docs', '4.5.0')

    for (const stray of [AGENTS_BLOCK_START, AGENTS_BLOCK_END]) {
      const mine = `# My rules\n\n${stray}\nNever push to main.\n\n## Mine too\n`
      const first = mergeAgentsFile(mine, block)

      expect(first.content).toBe(`${mine}\n${block}\n`)
      expect(mergeAgentsFile(first.content, block).change).toBe('unchanged')

      // The second run replaces its own block and nothing before it.
      const second = mergeAgentsFile(first.content, newer)

      expect(second.content).toBe(`${mine}\n${newer}\n`)
    }
  })
})

describe('extension docs, as typed', () => {
  let project: string
  let stdout: string[]
  let stderr: string[]

  beforeEach(() => {
    project = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'docs-typed-'))
    )

    stdout = []
    stderr = []
    stubProcessExit()
    stubCommandEnv()
    vi.spyOn(console, 'log').mockImplementation((line) => {
      stdout.push(String(line))
    })

    for (const channel of ['warn', 'error'] as const) {
      vi.spyOn(console, channel).mockImplementation((line) => {
        stderr.push(String(line))
      })
    }
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
    fs.chmodSync(project, 0o755)
    fs.rmSync(project, {recursive: true, force: true})
  })

  function run(argv: string[], options: Parameters<typeof depsFor>[1] = {}) {
    return runCli(
      makeProgram((program) =>
        registerDocsCommand(program, depsFor(project, options).deps)
      ),
      ['docs', ...argv]
    )
  }

  function frame() {
    expect(stderr).toEqual([])
    expect(stdout).toHaveLength(1)

    return JSON.parse(stdout[0])
  }

  it('says what it saved, then that the copy is current', async () => {
    expect(await run([])).toBe(0)
    expect(stdout).toEqual([
      '✓ Saved 2 pages of Extension.js docs to .extension-js-docs (Extension.js 4.4.3).\nWrote AGENTS.md, which points an agent at them.'
    ])

    stdout.length = 0
    expect(await run([])).toBe(0)
    expect(stdout).toEqual([
      '✓ The docs in .extension-js-docs already match Extension.js 4.4.3. Pass --force to fetch them again.'
    ])

    expect(stderr).toEqual([])
  })

  it('answers saved and current as one frame under --output json', async () => {
    expect(await run(['--output', 'json'])).toBe(0)
    expect(frame()).toEqual({
      schema: 1,
      ok: true,
      command: 'docs',
      status: 'saved',
      value: {
        folder: '.extension-js-docs',
        path: path.join(project, '.extension-js-docs'),
        pages: 2,
        cliVersion: '4.4.3',
        source: 'https://extension.js.org/llms-full.txt',
        fetchedAt: '2026-12-04T12:00:00.000Z',
        agentsFile: 'created'
      },
      error: null,
      warnings: []
    })

    stdout.length = 0
    expect(await run(['--output', 'json'])).toBe(0)
    expect(frame()).toMatchObject({
      ok: true,
      status: 'current',
      value: {pages: 2, agentsFile: 'unchanged'}
    })
  })

  it('saves and prints nothing at silent, and still prints the frame', async () => {
    expect(await run(['--verbosity', 'silent'])).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([])
    expect(
      fs.existsSync(path.join(project, '.extension-js-docs/docs.json'))
    ).toBe(true)

    expect(
      await run(['--force', '--verbosity', 'silent', '--output', 'json'])
    ).toBe(0)

    expect(frame()).toMatchObject({ok: true, status: 'saved'})
  })

  it.each([
    ['E_NETWORK', [], {fail: 'fetch failed'}],
    ['E_NETWORK', [], {status: 503}],
    ['E_NOT_IMPLEMENTED', [], {text: '<html>maintenance</html>'}],
    ['E_INVALID_OPTION', ['--dir', '..'], {}],
    ['E_PROJECT_NOT_FOUND', ['missing'], {}]
  ] as const)('fails with %s as one frame and exit 1', async (code, argv, options) => {
    expect(await run([...argv, '--output', 'json'], options)).toBe(1)
    expect(frame()).toMatchObject({
      schema: 1,
      ok: false,
      command: 'docs',
      status: 'failed',
      value: null,
      error: {code},
      hint: expect.any(String)
    })

    expect(fs.readdirSync(project)).toEqual([])
  })

  it('refuses a folder that is not its own, as a frame and as a line', async () => {
    fs.mkdirSync(path.join(project, 'notes'))
    fs.writeFileSync(path.join(project, 'notes/mine.md'), 'mine')

    expect(await run(['--dir', 'notes', '--output', 'json'])).toBe(1)
    expect(frame().error.code).toBe('E_DESTINATION_NOT_EMPTY')

    stdout.length = 0
    expect(await run(['--dir', 'notes', '--verbosity', 'silent'])).toBe(1)
    expect(stdout).toEqual([])
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain('holds files this command did not write.')
    expect(stderr[0]).toContain('Pass another folder with --dir')
  })

  // A read-only folder stops nobody on Windows, and nothing stops root.
  const cannotStage = process.platform === 'win32' || process.getuid?.() === 0

  it.skipIf(cannotStage)(
    'fails with E_DESTINATION_NOT_WRITABLE when the project is read-only',
    async () => {
      fs.chmodSync(project, 0o555)

      expect(await run(['--output', 'json'])).toBe(1)
      expect(frame()).toMatchObject({
        ok: false,
        error: {code: 'E_DESTINATION_NOT_WRITABLE'},
        hint: 'Check write permissions on the project folder.'
      })

      expect(fs.readdirSync(project)).toEqual([])
    }
  )

  it.skipIf(cannotStage)(
    'fails with E_DESTINATION_NOT_WRITABLE when AGENTS.md is read-only',
    async () => {
      const agents = path.join(project, 'AGENTS.md')

      fs.writeFileSync(agents, 'mine\n')
      fs.chmodSync(agents, 0o444)

      expect(await run(['--output', 'json'])).toBe(1)
      expect(frame()).toMatchObject({
        ok: false,
        error: {code: 'E_DESTINATION_NOT_WRITABLE'},
        hint: 'Check write permissions, or pass --no-agents-file.'
      })

      expect(fs.readFileSync(agents, 'utf8')).toBe('mine\n')

      stdout.length = 0
      expect(await run(['--no-agents-file', '--output', 'json'])).toBe(0)
      expect(frame()).toMatchObject({
        status: 'current',
        value: {agentsFile: 'skipped'}
      })
    }
  )
})
