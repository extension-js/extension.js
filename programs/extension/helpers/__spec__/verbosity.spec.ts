import {Command} from 'commander'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  ExitSignal,
  stubCommandEnv,
  stubProcessExit
} from '../../__spec__/command-harness'
import {parseOptionalBoolean} from '../vendors'
import {applyVerbosity, VERBOSITY_FLAG, VERBOSITY_HELP} from '../verbosity'

let stdout: string[]
let stderr: string[]
let seen: Record<string, unknown> | undefined
const reportFailure = vi.fn()

function program(withLegacy = true): Command {
  const root = new Command().exitOverride()
  const command = root.command('probe')

  if (withLegacy) {
    command
      .option('--silent [boolean]', 'silent', parseOptionalBoolean)
      .option('--debug', 'debug')
      .option('--author, --author-mode', 'author')
  }

  command
    .option('--output <pretty|json>', 'output')
    .option(VERBOSITY_FLAG, VERBOSITY_HELP)
    .hook('preAction', applyVerbosity({reportFailure}))
    .action((opts: Record<string, unknown>) => {
      seen = opts
    })

  return root
}

async function run(argv: string[], withLegacy = true): Promise<number> {
  try {
    await program(withLegacy).parseAsync(['probe', ...argv], {from: 'user'})

    return 0
  } catch (error) {
    if (error instanceof ExitSignal) return error.code

    throw error
  }
}

beforeEach(() => {
  stdout = []
  stderr = []
  seen = undefined
  stubProcessExit()
  stubCommandEnv()
  vi.spyOn(console, 'log').mockImplementation((line) => {
    stdout.push(String(line))
  })

  vi.spyOn(console, 'error').mockImplementation((line) => {
    stderr.push(String(line))
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  reportFailure.mockReset()
})

describe('the level a run asks for', () => {
  it('names no level when no flag does, so the config and the default apply', async () => {
    expect(await run([])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBeUndefined()
    expect(seen).toEqual({})
  })

  it.each([
    'silent',
    'error',
    'warn',
    'info',
    'debug'
  ])('takes --verbosity %s', async (level) => {
    expect(await run(['--verbosity', level])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBe(level)
  })

  it('reads the value in any case', async () => {
    expect(await run(['--verbosity', 'WARN'])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBe('warn')
  })

  it('reads --silent as silent and --debug as debug', async () => {
    expect(await run(['--silent'])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBe('silent')

    vi.stubEnv('EXTENSION_VERBOSITY', undefined)
    expect(await run(['--debug'])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBe('debug')

    vi.stubEnv('EXTENSION_VERBOSITY', undefined)
    expect(await run(['--author-mode'])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBe('debug')
  })

  it('leaves the level alone under --silent false', async () => {
    expect(await run(['--silent', 'false'])).toBe(0)
    expect(process.env.EXTENSION_VERBOSITY).toBeUndefined()
  })

  it('sets the older options the actions still read', async () => {
    expect(await run(['--verbosity', 'debug'])).toBe(0)
    expect(seen).toMatchObject({debug: true})

    expect(await run(['--verbosity', 'silent'])).toBe(0)
    expect(seen).toMatchObject({silent: true})
  })

  it('adds no older option to a command that never had one', async () => {
    expect(await run(['--verbosity', 'silent'], false)).toBe(0)
    expect(seen).toEqual({verbosity: 'silent'})
  })

  it('takes a flag and its older spelling when both name one level', async () => {
    expect(await run(['--silent', '--verbosity', 'silent'])).toBe(0)
    expect(await run(['--debug', '--verbosity', 'debug'])).toBe(0)
    expect(stderr).toEqual([])
  })
})

describe('a level that cannot be read', () => {
  it('refuses a value off the list with the invalid option code', async () => {
    expect(await run(['--verbosity', 'loud'])).toBe(1)
    expect(stderr).toEqual([
      '⏵⏵⏵ Error: --verbosity got "loud". Use silent, error, warn, info or debug.'
    ])

    expect(seen).toBeUndefined()
    expect(reportFailure).toHaveBeenCalledWith(
      expect.objectContaining({code: 'E_INVALID_OPTION', exitCode: 1})
    )

    expect(process.env.EXTENSION_VERBOSITY).toBeUndefined()
  })

  it('answers with one frame under --output json', async () => {
    expect(await run(['--verbosity', 'loud', '--output', 'json'])).toBe(1)
    expect(stderr).toEqual([])
    expect(JSON.parse(stdout[0])).toMatchObject({
      ok: false,
      command: 'probe',
      status: 'usage',
      error: {
        code: 'E_INVALID_OPTION',
        message:
          '--verbosity got "loud". Use silent, error, warn, info or debug.'
      }
    })
  })

  it.each([
    [
      ['--silent', '--verbosity', 'warn'],
      '--verbosity asks for warn and --silent asks for silent. Pass --verbosity alone.'
    ],
    [
      ['--debug', '--verbosity', 'info'],
      '--verbosity asks for info and --debug asks for debug. Pass --verbosity alone.'
    ],
    [
      ['--author-mode', '--verbosity', 'silent'],
      '--verbosity asks for silent and --author-mode asks for debug. Pass --verbosity alone.'
    ],
    [
      ['--silent', '--debug'],
      '--silent asks for silent and --debug asks for debug. Pass --verbosity alone.'
    ]
  ])('refuses %j in one line', async (argv, message) => {
    expect(await run(argv)).toBe(1)
    expect(stderr).toEqual([`⏵⏵⏵ Error: ${message}`])
    expect(seen).toBeUndefined()
    expect(process.env.EXTENSION_VERBOSITY).toBeUndefined()
  })

  it('prints the refusal even when the flag beside it asks for silence', async () => {
    expect(await run(['--verbosity', 'silent', '--debug'])).toBe(1)
    expect(stderr).toHaveLength(1)
  })
})
