import type {Command} from 'commander'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {type RunDeps, run} from '../run'

// What each stand-in action did, in the order it happened.
const {steps, outcome} = vi.hoisted(() => ({
  steps: [] as string[],
  outcome: {exitCode: undefined as number | undefined}
}))

// An action that finishes its work and returns, the way the real ones do.
function standIn(name: string) {
  return (program: Command) => {
    program
      .command(name)
      .argument('[project]')
      .action(async () => {
        await new Promise((resolve) => setTimeout(resolve, 5))
        steps.push(`${name} finished`)

        if (outcome.exitCode !== undefined) {
          process.exitCode = outcome.exitCode
        }
      })
  }
}

vi.mock('../commands/build', () => ({registerBuildCommand: standIn('build')}))
vi.mock('../commands/install', () => ({
  registerInstallCommand: standIn('install')
}))

vi.mock('../commands/dev', () => ({registerDevCommand: standIn('dev')}))
vi.mock('../commands/start', () => ({registerStartCommand: standIn('start')}))
vi.mock('../commands/preview', () => ({
  registerPreviewCommand: standIn('preview')
}))

function fakeDeps(): RunDeps {
  return {
    exit: (code) => {
      steps.push(`exit ${code}`)
    },
    stdout: () => {},
    stderr: () => {},
    writeFrame: () => {},
    checkUpdates: async () => null,
    stderrIsTerminal: () => false
  }
}

const argv = (...args: string[]) => ['node', 'extension', ...args]

let exitCodeBefore: typeof process.exitCode

beforeEach(() => {
  steps.length = 0
  outcome.exitCode = undefined
  exitCodeBefore = process.exitCode
  vi.stubEnv('EXTENSION_TELEMETRY', '0')
  vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code}) reached the real process`)
  }) as never)
})

afterEach(() => {
  process.exitCode = exitCodeBefore
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

// A handle the project config left open keeps Node alive, so a command that
// is done ends the process itself rather than wait for the loop to empty.
describe('how run() ends a command whose action returned', () => {
  it.each([
    'build',
    'install'
  ])('ends %s with exit 0 once its work is done', async (command) => {
    expect(await run(argv(command), fakeDeps())).toBe(0)
    expect(steps).toEqual([`${command} finished`, 'exit 0'])
  })

  it('ends with the exit code the command left on the process', async () => {
    outcome.exitCode = 3

    expect(await run(argv('build'), fakeDeps())).toBe(3)
    expect(steps).toEqual(['build finished', 'exit 3'])
  })

  it.each([
    'dev',
    'start',
    'preview'
  ])('leaves %s running, since its session ends on a signal', async (command) => {
    expect(await run(argv(command), fakeDeps())).toBe(0)
    expect(steps).toEqual([`${command} finished`])
  })
})
