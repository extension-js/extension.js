import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {setupCompilerDoneDiagnostics} from '../done-diagnostics'

let err: string[]

function fakeCompiler() {
  let done: ((stats: unknown) => void) | undefined

  return {
    compiler: {
      hooks: {
        done: {tap: (_: string, cb: (stats: unknown) => void) => (done = cb)}
      }
    },
    fire: (stats: unknown) => done?.(stats)
  }
}

function stats(found: {errors: boolean; warnings: boolean}) {
  return {
    hasErrors: () => found.errors,
    hasWarnings: () => found.warnings,
    toString: (asked: {errors: boolean; warnings: boolean}) =>
      [
        ...(found.warnings && asked.warnings
          ? ['WARNING in ./content.js', 'THE_WARNING_MARK', '']
          : []),
        ...(found.errors && asked.errors
          ? ['ERROR in ./content.js', 'THE_ERROR_MARK', '']
          : [])
      ].join('\n'),
    toJson: () => ({warnings: [], assets: [{name: 'x'}], entrypoints: {a: {}}})
  }
}

// What one compile of a dev session prints, by what the compile found.
function compile(found: {errors: boolean; warnings: boolean}): string {
  const {compiler, fire} = fakeCompiler()

  setupCompilerDoneDiagnostics(compiler as never, 8080)
  fire(stats(found))

  return err.join('\n')
}

beforeEach(() => {
  err = []
  vi.stubEnv('EXTENSION_VERBOSITY', undefined)
  vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)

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

describe('the diagnostics of a dev compile at each level', () => {
  it('prints nothing at silent, where a failed compile does not end the session', () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'silent')

    expect(compile({errors: true, warnings: true})).toBe('')
    expect(compile({errors: false, warnings: true})).toBe('')
  })

  it('prints the errors and no warning at error', () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'error')

    const failed = compile({errors: true, warnings: true})

    expect(failed).toContain('THE_ERROR_MARK')
    expect(failed).not.toContain('THE_WARNING_MARK')

    err = []
    expect(compile({errors: false, warnings: true})).toBe('')
  })

  it.each([
    'warn',
    'info',
    undefined
  ])('prints the errors and the warnings at %s', (level) => {
    vi.stubEnv('EXTENSION_VERBOSITY', level)

    const failed = compile({errors: true, warnings: true})

    expect(failed).toContain('THE_ERROR_MARK')
    expect(failed).toContain('THE_WARNING_MARK')

    err = []
    expect(compile({errors: false, warnings: true})).toContain(
      'THE_WARNING_MARK'
    )
  })
})
