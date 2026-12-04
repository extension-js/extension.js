import type {Command} from 'commander'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {registerBuildCommand} from '../commands/build'
import {registerCreateCommand} from '../commands/create'
import {registerDevCommand} from '../commands/dev'
import {registerInstallCommand} from '../commands/install'
import {registerPreviewCommand} from '../commands/preview'
import {registerStartCommand} from '../commands/start'
import {
  makeProgram,
  runCli,
  stubCommandEnv,
  stubProcessExit
} from './command-harness'
import {developStandIn} from './helpers/engine-stand-ins'
import {trackTempFolders} from './helpers/temp-folders'

const PROJECT = trackTempFolders()('extjs-verbosity-spec-')

const reportFailure = vi.fn()

type EngineCall = [projectPath: string, options: Record<string, unknown>]

const builds: Array<EngineCall[1] & {levelAtCall?: string}> = []

const COMMANDS: Array<[string, (program: Command) => void]> = [
  ['build', (program) => registerBuildCommand(program, {reportFailure})],
  ['dev', (program) => registerDevCommand(program, {reportFailure})],
  ['start', (program) => registerStartCommand(program, {reportFailure})],
  ['preview', (program) => registerPreviewCommand(program)],
  ['create', (program) => registerCreateCommand(program)],
  ['install', (program) => registerInstallCommand(program)],
  ['uninstall', (program) => registerInstallCommand(program)]
]

let stdout: string[]
let stderr: string[]

beforeEach(() => {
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
  reportFailure.mockClear()
  builds.length = 0
})

describe.each(COMMANDS)('--verbosity on %s', (name, register) => {
  it('is listed with its five levels', () => {
    const command = makeProgram(register).commands.find(
      (candidate) => candidate.name() === name
    )

    expect(command?.options.map((option) => option.flags)).toContain(
      '--verbosity <silent|error|warn|info|debug>'
    )
  })

  it('refuses a level off the list before the action, with exit 1', async () => {
    expect(
      await runCli(makeProgram(register), [name, '--verbosity', 'loud'])
    ).toBe(1)

    expect(stderr).toEqual([
      '⏵⏵⏵ Error: --verbosity got "loud". Use silent, error, warn, info or debug.'
    ])

    expect(stdout).toEqual([])
  })

  it('answers the same refusal as one frame under --output json', async () => {
    expect(
      await runCli(makeProgram(register), [
        name,
        '--verbosity',
        'loud',
        '--output',
        'json'
      ])
    ).toBe(1)

    expect(stderr).toEqual([])
    expect(stdout).toHaveLength(1)
    expect(JSON.parse(stdout[0])).toMatchObject({
      ok: false,
      command: name,
      status: 'usage',
      error: {code: 'E_INVALID_OPTION'}
    })
  })
})

describe('the level a build runs at', () => {
  function run(argv: string[]) {
    return runCli(
      makeProgram((program) =>
        registerBuildCommand(program, {
          reportFailure,
          noteBrowsers: () => {},
          loadDevelop: async () =>
            developStandIn({
              extensionBuild: async (...call: EngineCall) => {
                builds.push({
                  ...call[1],
                  levelAtCall: process.env.EXTENSION_VERBOSITY
                })

                return undefined as never
              },
              loadCommandConfig: async () => ({})
            })
        })
      ),
      ['build', PROJECT, ...argv]
    )
  }

  it('names no level when no flag does', async () => {
    expect(await run([])).toBe(0)
    expect(builds[0].levelAtCall).toBeUndefined()
    expect(builds[0].silent).toBeUndefined()
  })

  it.each([
    'error',
    'warn',
    'info'
  ])('reaches the engine at %s', async (level) => {
    expect(await run(['--verbosity', level])).toBe(0)
    expect(builds[0].levelAtCall).toBe(level)
    expect(builds[0].silent).toBeUndefined()
    expect(process.env.EXTENSION_DEBUG).toBeUndefined()
  })

  it('treats --verbosity silent and --silent as one request', async () => {
    expect(await run(['--verbosity', 'silent'])).toBe(0)
    expect(await run(['--silent'])).toBe(0)

    expect(builds).toHaveLength(2)
    expect(JSON.stringify(builds[0])).toBe(JSON.stringify(builds[1]))
    expect(builds[0]).toMatchObject({silent: true, levelAtCall: 'silent'})
  })

  it('treats --verbosity debug and --debug as one request', async () => {
    expect(await run(['--verbosity', 'debug'])).toBe(0)

    const asked = {
      level: builds[0].levelAtCall,
      debug: process.env.EXTENSION_DEBUG,
      author: process.env.EXTENSION_AUTHOR_MODE,
      verbose: process.env.EXTENSION_VERBOSE
    }

    vi.unstubAllEnvs()
    stubCommandEnv()
    expect(await run(['--debug'])).toBe(0)

    expect(asked).toEqual({
      level: 'debug',
      debug: '1',
      author: 'true',
      verbose: '1'
    })

    expect({
      level: builds[1].levelAtCall,
      debug: process.env.EXTENSION_DEBUG,
      author: process.env.EXTENSION_AUTHOR_MODE,
      verbose: process.env.EXTENSION_VERBOSE
    }).toEqual(asked)
  })

  it('refuses two flags that name different levels and builds nothing', async () => {
    expect(await run(['--silent', '--verbosity', 'warn'])).toBe(1)

    expect(stderr).toEqual([
      '⏵⏵⏵ Error: --verbosity asks for warn and --silent asks for silent. Pass --verbosity alone.'
    ])

    expect(builds).toEqual([])
    expect(reportFailure).toHaveBeenCalledWith(
      expect.objectContaining({code: 'E_INVALID_OPTION', exitCode: 1})
    )
  })

  it('still prints the refusal that ends a silent run', async () => {
    expect(await run(['--verbosity', 'silent', '--browser', 'netscape'])).toBe(
      1
    )

    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain('netscape')
    expect(builds).toEqual([])
  })
})
