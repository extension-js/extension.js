import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeExtensionProject} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// An env file value may name another variable. The bundle gets the value that
// variable ends with, whichever file or shell it came from.
const tempFolder = trackTempFolders()

const READS = [
  'B',
  'FORWARD',
  'SHELL',
  'DEFAULT',
  'ESCAPED',
  'QUOTED',
  'ACROSS',
  'TARGET',
  'LOOP_A',
  'UNSET',
  'LEAK'
]

function project(files: Record<string, string>) {
  return writeExtensionProject(tempFolder('extjs-env-references-'), {
    name: 'env-references',
    manifest: {
      description: '$EXTENSION_PUBLIC_B',
      background: {service_worker: 'sw.js'}
    },
    files: {
      'sw.js': READS.map(
        (name) =>
          `console.log("${name}=" + process.env.EXTENSION_PUBLIC_${name} + "|" + import.meta.env.EXTENSION_PUBLIC_${name})\n`
      ).join(''),
      ...files
    }
  })
}

async function build(
  root: string,
  mode: 'production' | 'development' = 'production'
) {
  const printed: string[] = []

  const capture = (...args: unknown[]) => {
    printed.push(args.map(String).join(' '))
  }

  const log = vi.spyOn(console, 'log').mockImplementation(capture)
  const warn = vi.spyOn(console, 'warn').mockImplementation(capture)

  let warnings: string[] = []

  try {
    const summary = await buildProject(root, {
      browser: 'chrome',
      silent: false,
      mode
    })

    warnings = summary.warnings || []
  } finally {
    log.mockRestore()
    warn.mockRestore()
  }

  const dist = path.join(root, 'dist', 'chrome')
  const bundle = fs.readFileSync(
    path.join(dist, 'background', 'service_worker.js'),
    'utf8'
  )

  return {
    // The warnings of one code, each as the text the build printed for it.
    coded: (code: string) =>
      warnings.filter((line) => line.startsWith(`${code}: `)),
    // What each read was replaced with, for process.env and import.meta.env.
    read: (name: string) =>
      new RegExp(`"${name}=([^"]*)"`).exec(bundle.replace(/\\\\/g, '\\'))?.[1],
    bundle,
    manifest: JSON.parse(
      fs.readFileSync(path.join(dist, 'manifest.json'), 'utf8')
    ) as {description: string},
    // eslint-disable-next-line no-control-regex
    text: printed.join('\n').replace(/\u001b\[[0-9;]*m/g, '')
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('build: a reference to another variable in an env file', () => {
  it('fills a reference for both ways a script reads it and for a manifest placeholder', async () => {
    const built = await build(
      project({
        '.env': `EXTENSION_PUBLIC_A=one\nEXTENSION_PUBLIC_B=\${EXTENSION_PUBLIC_A}/two\n`
      })
    )

    expect(built.read('B')).toBe('one/two|one/two')
    expect(built.manifest.description).toBe('one/two')
    expect(built.coded('W_ENV_REFERENCE_UNRESOLVED')).toEqual([])
  }, 120_000)

  it('reads later lines, other files, the shell and the build target', async () => {
    vi.stubEnv('EXTJS_SPEC_SHELL_DIR', '/from-shell')

    const built = await build(
      project({
        '.env.defaults': 'EXTENSION_PUBLIC_HOST=defaults.example\n',
        '.env': [
          'EXTENSION_PUBLIC_FORWARD=$EXTENSION_PUBLIC_LATER/forward',
          'EXTENSION_PUBLIC_LATER=later',
          `EXTENSION_PUBLIC_SHELL=\${EXTJS_SPEC_SHELL_DIR}/bin`,
          `EXTENSION_PUBLIC_ACROSS=https://\${EXTENSION_PUBLIC_HOST}/api`,
          'EXTENSION_PUBLIC_HOST=shared.example',
          `EXTENSION_PUBLIC_TARGET=\${EXTENSION_PUBLIC_BROWSER}-\${EXTENSION_PUBLIC_MODE}`,
          ''
        ].join('\n'),
        '.env.chrome': 'EXTENSION_PUBLIC_HOST=chrome.example\n'
      })
    )

    expect(built.read('FORWARD')).toBe('later/forward|later/forward')
    expect(built.read('SHELL')).toBe('/from-shell/bin|/from-shell/bin')
    expect(built.read('ACROSS')).toBe(
      'https://chrome.example/api|https://chrome.example/api'
    )

    expect(built.read('TARGET')).toBe('chrome-production|chrome-production')
  }, 120_000)

  it('takes a fallback, reads \\$ as a dollar sign and leaves a single-quoted value as written', async () => {
    const built = await build(
      project({
        '.env': [
          'EXTENSION_PUBLIC_A=one',
          `EXTENSION_PUBLIC_DEFAULT=\${EXTJS_SPEC_NEVER_SET:-fallback}`,
          'EXTENSION_PUBLIC_ESCAPED=\\$5 off',
          `EXTENSION_PUBLIC_QUOTED='\${EXTENSION_PUBLIC_A} stays'`,
          ''
        ].join('\n')
      })
    )

    expect(built.read('DEFAULT')).toBe('fallback|fallback')
    expect(built.read('ESCAPED')).toBe('$5 off|$5 off')
    expect(built.read('QUOTED')).toBe(
      `\${EXTENSION_PUBLIC_A} stays|\${EXTENSION_PUBLIC_A} stays`
    )

    expect(built.coded('W_ENV_REFERENCE_UNRESOLVED')).toEqual([])
  }, 120_000)

  it('ends on a loop and on an unset name, keeps both as written and warns once with the names', async () => {
    const built = await build(
      project({
        '.env': [
          `EXTENSION_PUBLIC_LOOP_A=\${EXTENSION_PUBLIC_LOOP_B}`,
          `EXTENSION_PUBLIC_LOOP_B=\${EXTENSION_PUBLIC_LOOP_A}`,
          `EXTENSION_PUBLIC_UNSET=https://\${EXTJS_SPEC_NEVER_SET}/v1`,
          'PRIVATE_HASH=$2b$10$abcdef',
          ''
        ].join('\n')
      })
    )

    expect(built.read('LOOP_A')).toBe(
      `\${EXTENSION_PUBLIC_LOOP_B}|\${EXTENSION_PUBLIC_LOOP_B}`
    )

    expect(built.read('UNSET')).toBe(
      `https://\${EXTJS_SPEC_NEVER_SET}/v1|https://\${EXTJS_SPEC_NEVER_SET}/v1`
    )

    expect(built.coded('W_ENV_REFERENCE_UNRESOLVED')).toHaveLength(1)
    expect(built.text).toContain(
      'EXTENSION_PUBLIC_LOOP_A in .env and EXTENSION_PUBLIC_LOOP_B in .env refer to each other, so each value is kept as written.'
    )

    expect(built.text).toContain(
      'EXTENSION_PUBLIC_UNSET in .env refers to EXTJS_SPEC_NEVER_SET, which nothing sets, so the reference is kept as written.'
    )

    // A private value never reaches the bundle, so its dollar signs earn no line.
    expect(built.text).not.toContain('PRIVATE_HASH')
  }, 120_000)

  it('fills a reference to a private variable and names one that looks like a secret in a production build', async () => {
    const env = [
      'API_TOKEN=shh-private',
      'API_HOST=api.example',
      `RELAY=\${API_TOKEN}`,
      `EXTENSION_PUBLIC_LEAK=https://user:\${RELAY}@\${API_HOST}`,
      `EXTENSION_PUBLIC_B=https://\${API_HOST}/v1`,
      ''
    ].join('\n')
    const production = await build(project({'.env': env}))

    expect(production.read('LEAK')).toBe(
      'https://user:shh-private@api.example|https://user:shh-private@api.example'
    )

    expect(production.read('B')).toBe(
      'https://api.example/v1|https://api.example/v1'
    )

    expect(production.coded('W_ENV_SECRET_PUBLIC')).toHaveLength(1)
    expect(production.text).toContain(
      'EXTENSION_PUBLIC_LEAK in .env takes its value from API_TOKEN, which looks like a secret.'
    )

    expect(production.text).not.toContain('EXTENSION_PUBLIC_B in .env')
    expect(production.text).not.toContain('shh-private')

    const development = await build(project({'.env': env}), 'development')

    expect(development.coded('W_ENV_SECRET_PUBLIC')).toEqual([])
  }, 120_000)
})
