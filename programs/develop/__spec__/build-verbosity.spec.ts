import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()

let out: string[]
let err: string[]

beforeEach(() => {
  out = []
  err = []

  vi.stubEnv('EXTENSION_VERBOSITY', undefined)
  vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)
  vi.stubEnv('EXTENSION_OUTPUT', undefined)
  vi.stubEnv('EXTENSION_CLI_CARD_KEYS', undefined)

  vi.spyOn(console, 'log').mockImplementation((...parts: unknown[]) => {
    out.push(parts.join(' '))
  })

  for (const channel of ['warn', 'error'] as const) {
    vi.spyOn(console, channel).mockImplementation((...parts: unknown[]) => {
      err.push(parts.join(' '))
    })
  }
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

const WARNS = `{apply(compiler) {
    compiler.hooks.thisCompilation.tap('warns', (compilation) => {
      compilation.warnings.push(new Error('THE_WARNING_MARK'))
    })
  }}`

// One warning from a plugin and one the build prints itself, on stderr.
function project(
  options: {broken?: boolean; commands?: Record<string, unknown>} = {}
): string {
  const root = fs.realpathSync(tempFolder('extjs-verbosity-'))

  writeExtensionProject(root, {
    manifest: {
      name: 'Probe',
      background: {service_worker: 'background.js'},
      host_permissions: ['http://localhost:3000/*']
    },
    packageJson: {name: 'probe', version: '1.0.0'}
  })

  fs.writeFileSync(
    path.join(root, 'background.js'),
    options.broken
      ? "import './a-module-that-is-not-there'\n"
      : "console.log('background')\n"
  )

  fs.writeFileSync(
    path.join(root, 'extension.config.js'),
    `module.exports = {
  commands: ${JSON.stringify(options.commands ?? {})},
  config: (config) => {
    config.plugins = [...(config.plugins || []), ${WARNS}]
    return config
  }
}\n`
  )

  return root
}

const all = () => [...out, ...err].join('\n')

describe('what a build that succeeds prints at each level', () => {
  it.each(['silent', 'error'])('prints nothing at %s', async (level) => {
    vi.stubEnv('EXTENSION_VERBOSITY', level)

    const summary = await buildProject(project(), {silent: false})

    expect({out, err}).toEqual({out: [], err: []})
    expect(summary.warnings_count).toBeGreaterThan(0)
  }, 60_000)

  it('prints the warnings and no progress at warn', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'warn')

    await buildProject(project(), {silent: false})

    expect(all()).toContain('THE_WARNING_MARK')
    expect(err.join('\n')).toContain('http://localhost:3000/*')
    expect(all()).not.toContain('Extension built')
    expect(all()).not.toContain('manifest.json (')
    expect(all()).not.toContain('Extension.js')
  }, 60_000)

  it('prints the progress and the warnings at info', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'info')

    await buildProject(project(), {silent: false})

    expect(out.join('\n')).toContain('Extension built')
    expect(out.join('\n')).toContain('manifest.json (')
    expect(all()).toContain('THE_WARNING_MARK')
    expect(err.join('\n')).toContain('http://localhost:3000/*')
  }, 60_000)

  it('prints the same lines with no level asked for as at info', async () => {
    const stable = (lines: string[]) =>
      lines
        .join('\n')
        .replace(/\[\d\d:\d\d:\d\d\]/g, '[time]')
        .replace(/in [\d.]+ (?:ms|s)/g, 'in N ms')
        .replace(/extjs-verbosity-[^/\\\s]+/g, 'project')

    await buildProject(project(), {silent: false})

    const unset = {out: stable(out), err: stable(err)}

    out = []
    err = []
    vi.stubEnv('EXTENSION_VERBOSITY', 'info')
    vi.stubEnv('EXTENSION_CLI_CARD_KEYS', undefined)
    await buildProject(project(), {silent: false})

    expect({out: stable(out), err: stable(err)}).toEqual(unset)
    expect(unset.out).toContain('Extension built')
  }, 60_000)
})

describe('what a build that fails prints at each level', () => {
  it('prints the failure alone at silent and still rejects', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'silent')

    await expect(
      buildProject(project({broken: true}), {silent: false})
    ).rejects.toThrow()

    expect(out).toEqual([])
    expect(err.join('\n')).toContain('a-module-that-is-not-there')
    expect(err.join('\n')).toMatch(/Build failed with 1 error/)
    expect(all()).not.toContain('THE_WARNING_MARK')
    expect(all()).not.toContain('http://localhost:3000/*')
  }, 60_000)

  it('adds the line that names the failed compile at error', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'error')

    await expect(
      buildProject(project({broken: true}), {silent: false})
    ).rejects.toThrow()

    expect(out).toHaveLength(1)
    expect(out[0]).toMatch(/failed to compile with 1 error/)
    expect(err.join('\n')).toContain('a-module-that-is-not-there')
    expect(all()).not.toContain('THE_WARNING_MARK')
  }, 60_000)

  it('adds the warning beside the error at warn', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'warn')

    await expect(
      buildProject(project({broken: true}), {silent: false})
    ).rejects.toThrow()

    expect(err.join('\n')).toContain('THE_WARNING_MARK')
    expect(err.join('\n')).toContain('a-module-that-is-not-there')
    expect(all()).not.toContain('Extension.js')
  }, 60_000)
})

describe('the verbosity key of a commands block', () => {
  it('sets the level of the build and is released when it ends', async () => {
    await buildProject(project({commands: {build: {verbosity: 'error'}}}), {
      silent: false
    })

    expect({out, err}).toEqual({out: [], err: []})
    expect(process.env.EXTENSION_VERBOSITY_HOLDS).toBeUndefined()
  }, 60_000)

  it('loses to a level asked for by flag', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'warn')

    await buildProject(project({commands: {build: {verbosity: 'silent'}}}), {
      silent: false
    })

    expect(all()).toContain('THE_WARNING_MARK')
  }, 60_000)

  it('refuses a level off the list with the invalid option code', async () => {
    const failure = await buildProject(
      project({commands: {build: {verbosity: 'chatty'}}}),
      {silent: false}
    ).catch((error: unknown) => error)

    expect(failure).toMatchObject({code: 'E_INVALID_OPTION'})
    expect(err.join('\n')).toContain('commands.build.verbosity got "chatty".')
    expect(err.join('\n')).toContain('Use silent, error, warn, info or debug.')
  }, 60_000)
})

describe('the build leg of start at each level', () => {
  const start = {silent: true, metadataCommand: 'start'} as const

  it.each(['silent', 'error'])('prints nothing at %s', async (level) => {
    vi.stubEnv('EXTENSION_VERBOSITY', level)

    await buildProject(project(), start)

    expect({out, err}).toEqual({out: [], err: []})
  }, 60_000)

  it('prints the warnings and no card at warn', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'warn')

    await buildProject(project(), start)

    expect(all()).toContain('THE_WARNING_MARK')
    expect(all()).not.toContain('Extension.js')
  }, 60_000)

  it('reads its level from commands.start', async () => {
    await buildProject(
      project({commands: {start: {verbosity: 'silent'}}}),
      start
    )

    expect({out, err}).toEqual({out: [], err: []})
  }, 60_000)
})
