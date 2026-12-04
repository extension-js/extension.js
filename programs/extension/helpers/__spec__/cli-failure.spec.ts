import {describe, expect, it} from 'vitest'
import {
  commanderErrorEnvelope,
  commanderExitCode,
  commanderHumanError,
  earlyExitEnvelope,
  internalErrorEnvelope,
  isCommanderError,
  isErrorFramed,
  isLoadRefused,
  LOAD_REFUSED_HINT,
  LOAD_REFUSED_STATUS,
  loadRefusedEnvelope,
  markErrorFramed,
  wantsJsonOutput
} from '../cli-failure'

const ESC = String.fromCharCode(27)
const ANSI_PATTERN = new RegExp(`${ESC}\\[[0-9;]*m`, 'g')

function humanLines(
  err: Parameters<typeof commanderHumanError>[0],
  command: string
) {
  return commanderHumanError(err, command).replace(ANSI_PATTERN, '').split('\n')
}

describe('wantsJsonOutput', () => {
  it('detects --output json and --output=json', () => {
    expect(wantsJsonOutput(['node', 'cli', 'dev', '--output', 'json'])).toBe(
      true
    )

    expect(wantsJsonOutput(['node', 'cli', 'dev', '--output=json'])).toBe(true)
    expect(wantsJsonOutput(['node', 'cli', 'dev', '--output', 'JSON'])).toBe(
      true
    )
  })

  it('rejects pretty, ndjson, and a missing flag', () => {
    expect(wantsJsonOutput(['node', 'cli', 'dev'])).toBe(false)
    expect(wantsJsonOutput(['node', 'cli', 'dev', '--output', 'pretty'])).toBe(
      false
    )

    expect(wantsJsonOutput(['node', 'cli', 'logs', '--output', 'ndjson'])).toBe(
      false
    )

    expect(wantsJsonOutput(['node', 'cli', 'dev', '--output'])).toBe(false)
  })
})

describe('isCommanderError and commanderExitCode', () => {
  it('recognizes commander-coded errors only', () => {
    expect(isCommanderError({code: 'commander.unknownOption'})).toBe(true)
    expect(isCommanderError({code: 'E_ARGS'})).toBe(false)
    expect(isCommanderError(new Error('boom'))).toBe(false)
    expect(isCommanderError(null)).toBe(false)
  })

  it('falls back to exit 1 when exitCode is missing', () => {
    expect(commanderExitCode({code: 'commander.unknownOption'})).toBe(1)
    expect(
      commanderExitCode({code: 'commander.helpDisplayed', exitCode: 0})
    ).toBe(0)

    expect(commanderExitCode({code: 'commander.error', exitCode: 2})).toBe(2)
  })
})

describe('commanderErrorEnvelope', () => {
  it('maps an unknown option and carries the flag as a ref', () => {
    const frame = commanderErrorEnvelope(
      {
        code: 'commander.unknownOption',
        message: "error: unknown option '--nope'"
      },
      'dev'
    )
    expect(frame.schema).toBe(1)
    expect(frame.ok).toBe(false)
    expect(frame.command).toBe('dev')
    expect(frame.status).toBe('usage')
    expect(frame.error?.code).toBe('E_FLAG_NOT_SUPPORTED_HERE')
    expect(frame.error?.message).toBe('Unknown option --nope.')
    expect(frame.error?.refs).toEqual({flag: '--nope'})
    expect(frame.hint).toBe('Run extension dev --help to see the options.')
  })

  it('maps an unknown command and carries the command as a ref', () => {
    const frame = commanderErrorEnvelope(
      {
        code: 'commander.unknownCommand',
        message: "error: unknown command 'capabilties'"
      },
      'capabilties'
    )
    expect(frame.error?.code).toBe('E_UNKNOWN_COMMAND')
    expect(frame.error?.refs).toEqual({command: 'capabilties'})
  })

  it('maps a missing option value onto the flag it names', () => {
    const frame = commanderErrorEnvelope(
      {
        code: 'commander.optionMissingArgument',
        message: "error: option '--output <pretty|json>' argument missing"
      },
      'build'
    )
    expect(frame.error?.code).toBe('E_FLAG_VALUE_INVALID')
    expect(frame.error?.refs).toEqual({flag: '--output'})
  })

  it('names the long flag of an option that also has a short one', () => {
    const frame = commanderErrorEnvelope(
      {
        code: 'commander.optionMissingArgument',
        message:
          "error: option '-b, --browser <chrome | firefox>' argument missing"
      },
      'dev'
    )
    expect(frame.error?.message).toBe('Missing value for --browser.')
    expect(frame.error?.refs).toEqual({flag: '--browser'})
  })

  it('maps a missing required argument onto E_ARGS without refs', () => {
    const frame = commanderErrorEnvelope(
      {
        code: 'commander.missingArgument',
        message: "error: missing required argument 'expression'"
      },
      'eval'
    )
    expect(frame.error?.code).toBe('E_ARGS')
    expect(frame.error?.refs).toBeUndefined()
  })
})

describe('commanderHumanError', () => {
  it('renders an unknown option as a label plus a help remedy', () => {
    const lines = humanLines(
      {
        code: 'commander.unknownOption',
        message: "error: unknown option '--nope'"
      },
      'build'
    )

    expect(lines[0]).toBe('⏵⏵⏵ Error: Unknown option --nope.')
    expect(lines[1]).toBe('Run extension build --help to see the options.')
  })

  it('restyles the closest-match suggestion as the remedy', () => {
    const lines = humanLines(
      {
        code: 'commander.unknownOption',
        message: "error: unknown option '--brower'\n(Did you mean --browser?)"
      },
      'dev'
    )

    expect(lines[0]).toBe('⏵⏵⏵ Error: Unknown option --brower.')
    expect(lines[1]).toBe('Did you mean --browser?')
  })

  it('renders an unknown command with the root help remedy', () => {
    const lines = humanLines(
      {
        code: 'commander.unknownCommand',
        message: "error: unknown command 'nonexistent-cmd'"
      },
      'nonexistent-cmd'
    )

    expect(lines[0]).toBe('⏵⏵⏵ Error: Unknown command nonexistent-cmd.')
    expect(lines[1]).toBe('Run extension --help to see the commands.')
  })

  it('keeps a command suggestion when commander computed one', () => {
    const lines = humanLines(
      {
        code: 'commander.unknownCommand',
        message: "error: unknown command 'buidl'\n(Did you mean build?)"
      },
      'buidl'
    )

    expect(lines[0]).toBe('⏵⏵⏵ Error: Unknown command buidl.')
    expect(lines[1]).toBe('Did you mean build?')
  })

  it('renders a missing option value by the flag it names', () => {
    const lines = humanLines(
      {
        code: 'commander.optionMissingArgument',
        message: "error: option '--browser <browser>' argument missing"
      },
      'dev'
    )

    expect(lines[0]).toBe('⏵⏵⏵ Error: Missing value for --browser.')
    expect(lines[1]).toBe('Run extension dev --help to see the options.')
  })

  it('falls back to the sentence-cased commander message', () => {
    const lines = humanLines(
      {
        code: 'commander.missingArgument',
        message: "error: missing required argument 'pathOrRemoteUrl'"
      },
      'create'
    )

    expect(lines[0]).toBe(
      "⏵⏵⏵ Error: Missing required argument 'pathOrRemoteUrl'."
    )

    expect(lines[1]).toBe('Run extension create --help to see the options.')
  })
})

describe('a command handed more arguments than it takes', () => {
  const excess = {
    code: 'commander.excessArguments',
    message:
      "error: too many arguments for 'dev'. Expected 1 argument but got 3: my, extension, folder."
  }

  it('names the arguments past the last one the command takes', () => {
    expect(humanLines(excess, 'dev')).toEqual([
      '⏵⏵⏵ Error: Unexpected arguments: extension, folder. extension dev takes 1 argument.',
      'Put quotes around a path that has spaces, or run extension dev --help to see the arguments.'
    ])
  })

  it('names a single extra argument in the singular', () => {
    const lines = humanLines(
      {
        code: 'commander.excessArguments',
        message:
          "error: too many arguments for 'doctor'. Expected 0 arguments but got 1: now."
      },
      'doctor'
    )

    expect(lines[0]).toBe(
      '⏵⏵⏵ Error: Unexpected argument: now. extension doctor takes no arguments.'
    )
  })

  it('keeps E_ARGS and carries the remedy in the frame', () => {
    const frame = commanderErrorEnvelope(excess, 'dev')

    expect(frame.status).toBe('usage')
    expect(frame.error?.code).toBe('E_ARGS')
    expect(frame.error?.message).toBe(
      'Unexpected arguments: extension, folder. extension dev takes 1 argument.'
    )

    expect(frame.hint).toBe(
      'Put quotes around a path that has spaces, or run extension dev --help to see the arguments.'
    )
  })

  it('falls back to the commander wording when the list cannot be read back', () => {
    const lines = humanLines(
      {
        code: 'commander.excessArguments',
        message:
          "error: too many arguments for 'dev'. Expected 1 argument but got 2: a, b, c."
      },
      'dev'
    )

    expect(lines[0]).toBe(
      "⏵⏵⏵ Error: Too many arguments for 'dev'. Expected 1 argument but got 2: a, b, c."
    )

    expect(
      commanderErrorEnvelope(
        {
          code: 'commander.excessArguments',
          message:
            'error: too many arguments. Expected 1 argument but got 2: a, b, c.'
        },
        'dev'
      ).hint
    ).toBe('Run extension dev --help to see the options.')
  })
})

describe('commanderHumanError for verbs other scaffolders use', () => {
  for (const verb of ['init', 'new']) {
    it(`points ${verb} at create`, () => {
      const lines = humanLines(
        {
          code: 'commander.unknownCommand',
          message: `error: unknown command '${verb}'`
        },
        'extension'
      )

      expect(lines[0]).toBe(`⏵⏵⏵ Error: Unknown command ${verb}.`)
      expect(lines[1]).toBe(
        'Run extension create my-extension to start a new extension.'
      )
    })
  }

  it('keeps the help remedy for any other unknown verb', () => {
    const lines = humanLines(
      {
        code: 'commander.unknownCommand',
        message: "error: unknown command 'frobnicate'"
      },
      'extension'
    )

    expect(lines[1]).toBe('Run extension --help to see the commands.')
  })
})

describe('internalErrorEnvelope', () => {
  it('frames an unhandled throw as E_INTERNAL', () => {
    const frame = internalErrorEnvelope(new TypeError('boom'), 'dev')
    expect(frame.schema).toBe(1)
    expect(frame.ok).toBe(false)
    expect(frame.status).toBe('failed')
    expect(frame.error?.code).toBe('E_INTERNAL')
    expect(frame.error?.message).toBe('boom')
    expect(frame.error?.name).toBe('TypeError')
  })

  it('frames a non-error throw too', () => {
    const frame = internalErrorEnvelope('wat', 'dev')
    expect(frame.error?.message).toBe('wat')
  })

  // start has no catch around its launch, so this is the frame it prints.
  it('names both ways out of a locked profile, as preview does', () => {
    const locked = Object.assign(new Error('The profile is in use.'), {
      code: 'E_PROFILE_LOCKED'
    })

    expect(internalErrorEnvelope(locked, 'start')).toEqual({
      schema: 1,
      ok: false,
      command: 'start',
      status: 'failed',
      value: null,
      error: {
        code: 'E_PROFILE_LOCKED',
        message: 'The profile is in use.',
        name: 'Error'
      },
      warnings: [],
      hint: 'Close the browser that has this profile open, or pass --profile <path> to use another one.'
    })
  })

  it('frames a launch with no free debugging port as failed, with the way out', () => {
    const busy = Object.assign(new Error('No free browser debugging port.'), {
      code: 'E_PORT_UNAVAILABLE'
    })

    expect(internalErrorEnvelope(busy, 'start')).toEqual({
      schema: 1,
      ok: false,
      command: 'start',
      status: 'failed',
      value: null,
      error: {
        code: 'E_PORT_UNAVAILABLE',
        message: 'No free browser debugging port.',
        name: 'Error'
      },
      warnings: [],
      hint: 'Close the browsers or sessions holding those ports, or pass --port <port> to search from another one.'
    })
  })

  it('frames a busy port under strict port as failed, with the way out', () => {
    const taken = Object.assign(new Error('Port 8761 is in use.'), {
      code: 'E_PORT_TAKEN'
    })

    expect(internalErrorEnvelope(taken, 'dev')).toEqual({
      schema: 1,
      ok: false,
      command: 'dev',
      status: 'failed',
      value: null,
      error: {
        code: 'E_PORT_TAKEN',
        message: 'Port 8761 is in use.',
        name: 'Error'
      },
      warnings: [],
      hint: 'Free the port, pass another --port, or drop --strict-port to let the dev server move to the next free one.'
    })
  })
})

// start has no catch of its own around the launch, so this is the frame it
// prints, and preview builds its frame with the same helper.
describe('a load the browser refused', () => {
  const refused = Object.assign(
    new Error(
      'Chrome refuses to load this extension, so nothing in it runs.\n' +
        'PATH /proj/dist/chrome\n' +
        'REASON Cannot install extension because it uses an unsupported manifest version.\n' +
        'Fix what the browser names, then run the command again.'
    ),
    {code: 'E_EXTENSION_LOAD_REFUSED'}
  )

  it('frames as load-refused with its own code on any command', () => {
    for (const command of ['start', 'preview', 'dev']) {
      const frame = internalErrorEnvelope(refused, command)

      expect(frame).toMatchObject({
        ok: false,
        command,
        status: LOAD_REFUSED_STATUS,
        value: null,
        hint: LOAD_REFUSED_HINT
      })

      expect(frame.error).toEqual({
        code: 'E_EXTENSION_LOAD_REFUSED',
        message: refused.message
      })
    }
  })

  it('reads the same from start as from preview, command aside', () => {
    const {command: _start, ...start} = internalErrorEnvelope(refused, 'start')
    const {command: _preview, ...preview} = loadRefusedEnvelope(
      refused,
      'preview'
    )

    expect(start).toEqual(preview)
  })

  it('keeps the remedy a producer names over the general one', () => {
    const incomplete = Object.assign(new Error('missing files'), {
      code: 'E_EXTENSION_LOAD_REFUSED',
      hint: 'Run `extension build` again, then run the command.'
    })

    expect(loadRefusedEnvelope(incomplete, 'preview').hint).toBe(
      'Run `extension build` again, then run the command.'
    )
  })

  it('tells a refused load from every other coded failure', () => {
    expect(isLoadRefused(refused)).toBe(true)
    expect(isLoadRefused(new Error('launcher exploded'))).toBe(false)
    expect(
      isLoadRefused(Object.assign(new Error('x'), {code: 'E_BROWSER_LAUNCH'}))
    ).toBe(false)
  })
})

describe('earlyExitEnvelope', () => {
  it('carries the named flag beside the sentence', () => {
    const frame = earlyExitEnvelope(
      'build',
      'E_REMOVED_FLAG',
      '--no-runner was removed. Use --no-browser instead.',
      {flag: '--no-runner'}
    )
    expect(frame.schema).toBe(1)
    expect(frame.status).toBe('usage')
    expect(frame.error?.refs).toEqual({flag: '--no-runner'})
  })
})

describe('framed-error latch', () => {
  it('marks and detects an already-framed error', () => {
    const err = new Error('framed upstream')
    expect(isErrorFramed(err)).toBe(false)
    markErrorFramed(err)
    expect(isErrorFramed(err)).toBe(true)
  })

  it('tolerates primitives', () => {
    expect(() => markErrorFramed('nope')).not.toThrow()
    expect(isErrorFramed('nope')).toBe(false)
  })
})
