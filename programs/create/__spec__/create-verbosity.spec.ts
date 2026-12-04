import * as fs from 'node:fs/promises'
import * as os from 'node:os'
import * as path from 'node:path'
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest'
import {leveledLogger, logWarning} from '../lib/leveled-logger'

const savedEnv = {
  GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL,
  GIT_CONFIG_SYSTEM: process.env.GIT_CONFIG_SYSTEM,
  EXTENSION_ENV: process.env.EXTENSION_ENV
}

let root = ''
let logged: string[]
let failed: string[]

const logger = {
  log: (...parts: unknown[]) => logged.push(parts.map(String).join(' ')),
  error: (...parts: unknown[]) => failed.push(parts.map(String).join(' '))
}

// A git with no committer identity, so the scaffold warns that it made no
// first commit and every run has one warning among its progress lines.
beforeAll(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'extjs-create-level-'))

  const configPath = path.join(root, 'gitconfig')

  await fs.writeFile(configPath, '[init]\n\tdefaultBranch = main\n')
  process.env.GIT_CONFIG_GLOBAL = configPath
  process.env.GIT_CONFIG_SYSTEM = '/dev/null'
  process.env.EXTENSION_ENV = 'test'
})

afterAll(async () => {
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }

  await fs.rm(root, {recursive: true, force: true})
})

beforeEach(() => {
  logged = []
  failed = []
  vi.stubEnv('EXTENSION_VERBOSITY_HOLDS', undefined)
  vi.stubEnv('EXTENSION_DEBUG', undefined)
  vi.stubEnv('EXTENSION_AUTHOR_MODE', undefined)
  vi.stubEnv('GIT_AUTHOR_NAME', undefined)
  vi.stubEnv('GIT_AUTHOR_EMAIL', undefined)
  vi.stubEnv('GIT_COMMITTER_NAME', undefined)
  vi.stubEnv('GIT_COMMITTER_EMAIL', undefined)
  vi.stubEnv('EMAIL', undefined)
})

afterEach(() => vi.unstubAllEnvs())

async function create(level?: string) {
  vi.stubEnv('EXTENSION_VERBOSITY', level)

  const {extensionCreate} = await import('../module')
  const dir = path.join(root, `app-${level ?? 'unset'}`)
  const result = await extensionCreate(dir, {
    template: 'javascript',
    install: false,
    cliVersion: '4.1.12',
    logger
  })

  return {dir, result}
}

const WARNING = /no git user identity/

describe('what create prints through its logger at each level', () => {
  it('prints the progress and the warning with no level asked for', async () => {
    const {dir} = await create()

    expect(logged.length).toBeGreaterThan(3)
    expect(logged.join('\n')).toContain('Extension.js')
    expect(logged.filter((line) => WARNING.test(line))).toHaveLength(1)
    await expect(fs.stat(path.join(dir, 'package.json'))).resolves.toBeTruthy()
  }, 120_000)

  it('prints the warning alone at warn', async () => {
    const {dir} = await create('warn')

    expect(logged).toHaveLength(1)
    expect(logged[0]).toMatch(WARNING)
    expect(failed).toEqual([])
    await expect(fs.stat(path.join(dir, 'package.json'))).resolves.toBeTruthy()
  }, 120_000)

  it.each([
    'silent',
    'error'
  ])('prints nothing at %s and scaffolds the same project', async (level) => {
    const {dir, result} = await create(level)

    expect({logged, failed}).toEqual({logged: [], failed: []})
    expect(result.projectPath).toBe(dir)
    await expect(
      fs
        .stat(path.join(dir, 'manifest.json'))
        .catch(() => fs.stat(path.join(dir, 'src', 'manifest.json')))
    ).resolves.toBeTruthy()
  }, 120_000)

  it('still rejects with its message at silent', async () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'silent')

    const {extensionCreate} = await import('../module')
    const taken = path.join(root, 'taken')

    await fs.mkdir(taken, {recursive: true})
    await fs.writeFile(path.join(taken, 'README.md'), 'mine\n')

    await expect(
      extensionCreate(taken, {template: 'javascript', install: false, logger})
    ).rejects.toThrow(/already contains files/)

    expect({logged, failed}).toEqual({logged: [], failed: []})
  }, 120_000)
})

describe('the level check in front of an injected logger', () => {
  it.each([
    ['silent', {logged: [], failed: []}],
    ['error', {logged: [], failed: ['error']}],
    ['warn', {logged: ['warning'], failed: ['error']}],
    ['info', {logged: ['progress', 'warning'], failed: ['error']}],
    ['debug', {logged: ['progress', 'warning'], failed: ['error']}]
  ])('at %s keeps %j', (level, kept) => {
    vi.stubEnv('EXTENSION_VERBOSITY', level)

    const leveled = leveledLogger(logger)

    leveled.log('progress')
    logWarning(leveled, 'warning')
    leveled.error('error')

    expect({logged, failed}).toEqual(kept)
  })

  it('sends a warning to the progress sink of a logger with no level check', () => {
    vi.stubEnv('EXTENSION_VERBOSITY', 'silent')

    logWarning(logger, 'warning')

    expect(logged).toEqual(['warning'])
  })
})
