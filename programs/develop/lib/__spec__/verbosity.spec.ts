import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {
  debugLine,
  errorLine,
  errorLineAt,
  fatalLine,
  holdHumanLines,
  holdVerbosity,
  humanError,
  humanLine,
  humanLineAt,
  humanWarn,
  infoLine,
  isDebug,
  parseVerbosity,
  prints,
  setVerbosity,
  VERBOSITY_LEVELS,
  type Verbosity,
  verbosity,
  warnLine
} from '../messaging'

const ENV = [
  'EXTENSION_VERBOSITY',
  'EXTENSION_VERBOSITY_HOLDS',
  'EXTENSION_DEBUG',
  'EXTENSION_AUTHOR_MODE',
  'EXTENSION_OUTPUT'
]

let out: string[]
let err: string[]

beforeEach(() => {
  out = []
  err = []

  for (const name of ENV) vi.stubEnv(name, undefined)

  vi.spyOn(console, 'log').mockImplementation((...parts) => {
    out.push(parts.join(' '))
  })

  vi.spyOn(console, 'warn').mockImplementation((...parts) => {
    err.push(parts.join(' '))
  })

  vi.spyOn(console, 'error').mockImplementation((...parts) => {
    err.push(parts.join(' '))
  })

  vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
    err.push(String(chunk).replace(/\n$/, ''))

    return true
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('the level in force', () => {
  it('is info when nothing asks for another', () => {
    expect(verbosity()).toBe('info')
    expect(isDebug()).toBe(false)
  })

  it.each(VERBOSITY_LEVELS)('is %s when the variable names it', (level) => {
    vi.stubEnv('EXTENSION_VERBOSITY', level)

    expect(verbosity()).toBe(level)
    expect(isDebug()).toBe(level === 'debug')
  })

  it('reads the variable in any case and ignores a value off the list', () => {
    vi.stubEnv('EXTENSION_VERBOSITY', ' WARN ')
    expect(verbosity()).toBe('warn')

    vi.stubEnv('EXTENSION_VERBOSITY', 'loud')
    expect(verbosity()).toBe('info')
    expect(parseVerbosity('loud')).toBeUndefined()
  })

  it('is debug under the older debug variables', () => {
    vi.stubEnv('EXTENSION_DEBUG', '1')
    expect(verbosity()).toBe('debug')

    vi.stubEnv('EXTENSION_DEBUG', undefined)
    vi.stubEnv('EXTENSION_AUTHOR_MODE', 'true')
    expect(verbosity()).toBe('debug')
  })

  it('lets a named level win over the older debug variables', () => {
    vi.stubEnv('EXTENSION_DEBUG', '1')
    setVerbosity('warn')

    expect(verbosity()).toBe('warn')
    expect(isDebug()).toBe(false)
  })

  it('holds a level until it is released, the quietest hold first', () => {
    const releaseWarn = holdVerbosity('warn')
    expect(verbosity()).toBe('warn')

    const releaseSilent = holdVerbosity('silent')
    expect(verbosity()).toBe('silent')

    releaseWarn()
    expect(verbosity()).toBe('silent')

    releaseSilent()
    releaseSilent()
    expect(verbosity()).toBe('info')
    expect(process.env.EXTENSION_VERBOSITY_HOLDS).toBeUndefined()
  })

  it('holds the human lines of a silent build and leaves its warnings', () => {
    const out = vi.spyOn(console, 'log').mockImplementation(() => {})
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const release = holdHumanLines()

    humanLine('L')
    humanLineAt('warn', 'L')
    warnLine('W')

    expect(verbosity()).toBe('info')
    expect(out).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalledTimes(1)

    release()
    release()
    humanLine('L')

    expect(out).toHaveBeenCalledTimes(1)
    expect(process.env.EXTENSION_VERBOSITY_HOLDS).toBeUndefined()
  })

  it('lets a named level win over a hold', () => {
    const release = holdVerbosity('silent')

    setVerbosity('info')
    expect(verbosity()).toBe('info')

    release()
  })

  it('shares the level with a second copy of the module', async () => {
    vi.resetModules()

    const copy = await import('../../../extension/helpers/messaging')

    setVerbosity('error')
    expect(copy.verbosity()).toBe('error')

    const release = copy.holdVerbosity('silent')

    vi.stubEnv('EXTENSION_VERBOSITY', undefined)
    expect(verbosity()).toBe('silent')

    release()
    expect(verbosity()).toBe('info')
  })

  it.each([
    ['silent', []],
    ['error', ['error']],
    ['warn', ['error', 'warn']],
    ['info', ['error', 'warn', 'info']],
    ['debug', ['error', 'warn', 'info', 'debug']]
  ] as const)('at %s prints the severities %j', (level, kept) => {
    setVerbosity(level)

    expect(
      (['error', 'warn', 'info', 'debug'] as const).filter((line) =>
        prints(line)
      )
    ).toEqual(kept)
  })
})

type Sink = {
  name: string
  write: () => void
  stream: 'out' | 'err'
  from: Verbosity
}

const SINKS: Sink[] = [
  {name: 'humanLine', write: () => humanLine('L'), stream: 'out', from: 'info'},
  {name: 'infoLine', write: () => infoLine('L'), stream: 'out', from: 'info'},
  {name: 'debugLine', write: () => debugLine('L'), stream: 'out', from: 'info'},
  {
    name: 'errorLineAt info',
    write: () => errorLineAt('info', 'L'),
    stream: 'err',
    from: 'info'
  },
  {
    name: 'errorLineAt warn',
    write: () => errorLineAt('warn', 'L'),
    stream: 'err',
    from: 'warn'
  },
  {name: 'humanWarn', write: () => humanWarn('L'), stream: 'err', from: 'warn'},
  {name: 'warnLine', write: () => warnLine('L'), stream: 'err', from: 'warn'},
  {
    name: 'humanLineAt warn',
    write: () => humanLineAt('warn', 'L'),
    stream: 'out',
    from: 'warn'
  },
  {
    name: 'humanError',
    write: () => humanError('L'),
    stream: 'err',
    from: 'error'
  },
  {
    name: 'errorLine',
    write: () => errorLine('L'),
    stream: 'err',
    from: 'error'
  },
  {
    name: 'humanLineAt error',
    write: () => humanLineAt('error', 'L'),
    stream: 'out',
    from: 'error'
  },
  {
    name: 'fatalLine',
    write: () => fatalLine('L'),
    stream: 'err',
    from: 'silent'
  }
]

describe.each(SINKS)('$name', ({write, stream, from}) => {
  it.each(VERBOSITY_LEVELS)('at %s', (level) => {
    setVerbosity(level)
    write()

    const kept =
      VERBOSITY_LEVELS.indexOf(level) >= VERBOSITY_LEVELS.indexOf(from)

    expect({out, err}).toEqual({
      out: kept && stream === 'out' ? ['L'] : [],
      err: kept && stream === 'err' ? ['L'] : []
    })
  })

  it('prints with no level asked for, as it did before levels', () => {
    write()

    expect([...out, ...err]).toEqual(['L'])
  })
})

describe('a machine that owns stdout', () => {
  beforeEach(() => vi.stubEnv('EXTENSION_OUTPUT', 'json'))

  it('moves the stdout sinks to stderr and still obeys the level', () => {
    humanLine('info')
    humanLineAt('warn', 'warn')
    expect({out, err}).toEqual({out: [], err: ['info', 'warn']})

    err.length = 0
    setVerbosity('error')
    humanLine('info')
    humanLineAt('warn', 'warn')
    humanLineAt('error', 'error')
    expect({out, err}).toEqual({out: [], err: ['error']})
  })

  it('keeps a warning off the streams at every level', () => {
    setVerbosity('debug')
    humanWarn('warn')

    expect({out, err}).toEqual({out: [], err: []})
  })
})
