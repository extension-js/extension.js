import type {Command} from 'commander'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {registerActCommands} from '../commands/act'
import {registerBuildCommand} from '../commands/build'
import {registerCapabilitiesCommand} from '../commands/capabilities'
import {registerCreateCommand} from '../commands/create'
import {registerDevCommand} from '../commands/dev'
import {registerDocsCommand} from '../commands/docs'
import {registerDoctorCommand} from '../commands/doctor'
import {registerInstallCommand} from '../commands/install'
import {registerLogsCommand} from '../commands/logs'
import {registerPreviewCommand} from '../commands/preview'
import {registerPublishCommand} from '../commands/publish'
import {registerSafariCommand} from '../commands/safari'
import {registerStartCommand} from '../commands/start'
import {registerTelemetryCommand} from '../commands/telemetry'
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

// The words after the name are what the command needs to reach its hooks.
const COMMANDS: Array<[string, (program: Command) => void, string[]?]> = [
  ['build', (program) => registerBuildCommand(program, {reportFailure})],
  ['dev', (program) => registerDevCommand(program, {reportFailure})],
  ['start', (program) => registerStartCommand(program, {reportFailure})],
  ['preview', (program) => registerPreviewCommand(program)],
  ['create', (program) => registerCreateCommand(program)],
  ['install', (program) => registerInstallCommand(program)],
  ['uninstall', (program) => registerInstallCommand(program)],
  ['logs', (program) => registerLogsCommand(program)],
  ['eval', (program) => registerActCommands(program), ['1']],
  ['storage', (program) => registerActCommands(program), ['get']],
  ['reload', (program) => registerActCommands(program)],
  ['inspect', (program) => registerActCommands(program)],
  ['navigate', (program) => registerActCommands(program), ['about:blank']],
  ['open', (program) => registerActCommands(program), ['popup']],
  ['doctor', (program) => registerDoctorCommand(program)],
  ['docs', (program) => registerDocsCommand(program)],
  ['telemetry', (program) => registerTelemetryCommand(program), ['status']],
  ['publish', (program) => registerPublishCommand(program)],
  ['safari', (program) => registerSafariCommand(program), ['enable']],
  ['capabilities', (program) => registerCapabilitiesCommand(program)]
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

describe.each(COMMANDS)('--verbosity on %s', (name, register, words = []) => {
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
      await runCli(makeProgram(register), [
        name,
        ...words,
        '--verbosity',
        'loud'
      ])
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
        ...words,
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

describe('a level off the list where records stream', () => {
  it('answers as one frame under --output ndjson', async () => {
    expect(
      await runCli(
        makeProgram((program) => registerLogsCommand(program)),
        ['logs', '--verbosity', 'loud', '--output', 'ndjson']
      )
    ).toBe(1)

    expect(stderr).toEqual([])
    expect(stdout).toHaveLength(1)
    expect(JSON.parse(stdout[0])).toMatchObject({
      ok: false,
      command: 'logs',
      status: 'usage',
      error: {code: 'E_INVALID_OPTION'}
    })
  })
})

describe('what telemetry prints at each level', () => {
  const status = {
    enabled: true,
    source: 'default',
    anonymousId: null,
    consentFile: null,
    auditFile: null
  }

  function run(argv: string[], ok = true) {
    return runCli(
      makeProgram((program) =>
        registerTelemetryCommand(program, {
          getStatus: () => status as never,
          setConsent: () => ({ok, path: '/consent'}) as never,
          reset: () => ({ok, removed: [], clearedOptOut: false}) as never
        })
      ),
      ['telemetry', ...argv]
    )
  }

  it('says a change was made at info and keeps quiet below it', async () => {
    expect(await run(['disable'])).toBe(0)
    expect(stdout).toEqual(['✓ Telemetry disabled (/consent).'])

    stdout.length = 0
    expect(await run(['disable', '--verbosity', 'warn'])).toBe(0)
    expect(await run(['reset', '--verbosity', 'silent'])).toBe(0)
    expect(stdout).toEqual([])
    expect(stderr).toEqual([])
  })

  it('prints the status it was asked for at silent', async () => {
    expect(await run(['status', '--verbosity', 'silent'])).toBe(0)
    expect(stdout).toHaveLength(1)
    expect(stdout[0]).toContain('Telemetry: enabled (source: default)')
  })

  it('prints the frame of a change at silent under --output json', async () => {
    expect(
      await run(['disable', '--verbosity', 'silent', '--output', 'json'])
    ).toBe(0)

    expect(JSON.parse(stdout[0])).toMatchObject({
      ok: true,
      command: 'telemetry'
    })
  })

  it('still prints the failure that ends a silent run', async () => {
    expect(await run(['disable', '--verbosity', 'silent'], false)).toBe(1)
    expect(stderr).toHaveLength(1)
    expect(stderr[0]).toContain('Could not write telemetry consent file.')
  })
})

describe('what capabilities prints at silent', () => {
  it('prints the report it was asked for', async () => {
    expect(
      await runCli(
        makeProgram((program) => registerCapabilitiesCommand(program)),
        ['capabilities', '--verbosity', 'silent']
      )
    ).toBe(0)

    expect(JSON.parse(stdout[0])).toMatchObject({
      ok: true,
      command: 'capabilities'
    })
  })
})
