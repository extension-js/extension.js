import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterAll, describe, expect, it} from 'vitest'
import {REGISTERED_PROPERTIES_ATTRIBUTE} from '../lib/css/registered-css-properties'
import {buildProject} from './helpers/build-project'

const ROOT = fs.mkdtempSync(
  path.join(os.tmpdir(), 'extjs-build-cs-css-properties-')
)

function write(relPath: string, contents: string) {
  const abs = path.join(ROOT, relPath)
  fs.mkdirSync(path.dirname(abs), {recursive: true})
  fs.writeFileSync(abs, contents)
}

function writeFixture() {
  write(
    'package.json',
    JSON.stringify({
      private: true,
      name: 'extjs-build-cs-css-properties',
      version: '0.0.0',
      type: 'module'
    })
  )

  write(
    'manifest.json',
    JSON.stringify({
      manifest_version: 3,
      name: 'Build Spec, content script CSS that registers properties',
      version: '1.0.0',
      content_scripts: [
        {matches: ['https://a.example/*'], js: ['src/registers.js']},
        {matches: ['https://a.example/*'], js: ['src/plain.js']},
        {
          matches: ['https://a.example/*'],
          js: ['src/page-world.js'],
          world: 'MAIN'
        }
      ]
    })
  )

  write(
    'src/registers.js',
    "import href from './registers.css'\nexport default function initial() { console.log(href) }\n"
  )

  write(
    'src/plain.js',
    "import href from './plain.css'\nexport default function initial() { console.log(href) }\n"
  )

  write(
    'src/page-world.js',
    "import href from './page-world.css'\nexport default function initial() { console.log(href) }\n"
  )

  write(
    'src/registers.css',
    [
      '@property --ring-width { syntax: "<length>"; inherits: false; initial-value: 2px; }',
      '@layer theme { @property --ring-color { syntax: "<color>"; inherits: false; initial-value: red; } }',
      '.ring { outline: var(--ring-width) solid var(--ring-color); }',
      ''
    ].join('\n')
  )

  write('src/plain.css', '.ring { --ring-width: 2px; outline: 2px solid; }\n')
  write(
    'src/page-world.css',
    '@property --page-world-width { syntax: "<length>"; inherits: false; initial-value: 3px; }\n'
  )
}

async function build() {
  const previousAuthorMode = process.env.EXTENSION_AUTHOR_MODE
  Reflect.deleteProperty(process.env, 'EXTENSION_AUTHOR_MODE')

  try {
    return await buildProject(ROOT, {mode: 'production'})
  } finally {
    if (previousAuthorMode !== undefined) {
      process.env.EXTENSION_AUTHOR_MODE = previousAuthorMode
    }
  }
}

afterAll(() => {
  fs.rmSync(ROOT, {recursive: true, force: true})
})

describe('build: a content script sheet that registers CSS properties (real rspack)', () => {
  it('ships the @property rules for the document only in the scripts whose sheet has them', async () => {
    writeFixture()

    const summary = await build()
    expect(summary.errors_count).toBe(0)

    const distDir = path.join(ROOT, 'dist', 'chrome')
    const manifest = JSON.parse(
      fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8')
    ) as {content_scripts: Array<{js: string[]}>}
    const [registers, plain, pageWorld] = manifest.content_scripts.map(
      (script) => fs.readFileSync(path.join(distDir, script.js[0]), 'utf8')
    )

    expect(registers).toContain(REGISTERED_PROPERTIES_ATTRIBUTE)
    // The layer is left behind: naming it would reorder the page's layers.
    expect(registers).toContain(
      'initial-value: 2px; }\\n@property --ring-color {'
    )

    expect(plain).toContain('data:text/css;charset=utf-8,')
    expect(plain).not.toContain(REGISTERED_PROPERTIES_ATTRIBUTE)
    expect(plain).not.toContain('CSSPropertyRule')

    expect(pageWorld).toContain(REGISTERED_PROPERTIES_ATTRIBUTE)
    expect(pageWorld).toContain('@property --page-world-width')
  }, 120_000)

  it('keeps the rules out of the page when the config turns that off', async () => {
    writeFixture()
    write(
      'extension.config.js',
      'export default {registerCssPropertiesOnPage: false}\n'
    )

    const summary = await build()
    expect(summary.errors_count).toBe(0)

    const distDir = path.join(ROOT, 'dist', 'chrome')
    const manifest = JSON.parse(
      fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8')
    ) as {content_scripts: Array<{js: string[]}>}
    const registers = fs.readFileSync(
      path.join(distDir, manifest.content_scripts[0].js[0]),
      'utf8'
    )

    expect(registers).not.toContain(REGISTERED_PROPERTIES_ATTRIBUTE)
    expect(registers).toContain('--ring-width')
  }, 120_000)
})
