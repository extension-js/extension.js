import {describe, expect, it} from 'vitest'
import {buildProject} from '../../__spec__/helpers/build-project'
import {cssProjects} from './helpers/css-project'

const makeProject = cssProjects()

const page = (sheet: string) => ({
  'package.json': JSON.stringify({private: true, name: 'missing-tool'}),
  'manifest.json': JSON.stringify({
    manifest_version: 3,
    name: 'missing-tool',
    version: '1.0.0',
    action: {default_popup: 'popup.html'}
  }),
  'popup.html': `<!doctype html><link rel="stylesheet" href="./${sheet}"><p>x</p>\n`
})

type Finding = {severity: string; code?: string; message: string}

// What the build answers with: the first line of each error and warning.
async function build(
  files: Record<string, string>,
  mode: 'production' | 'development'
) {
  const firstLine = (text: string) => text.split('\n')[0]

  try {
    const summary = (await buildProject(makeProject(files), {
      mode,
      exitOnError: false
    })) as {warnings?: string[]}

    return {errors: [], warnings: (summary.warnings ?? []).map(firstLine)}
  } catch (error) {
    const findings = (error as {diagnostics?: Finding[]}).diagnostics ?? []

    return {
      errors: findings
        .filter((finding) => finding.severity === 'error')
        .map((finding) => `${finding.code}: ${firstLine(finding.message)}`),
      warnings: []
    }
  }
}

// A sheet no installed tool can write would ship raw or empty, so the build
// that makes the store upload stops, and a development build only says so.
describe('a stylesheet whose tool the project does not have', () => {
  it.each([
    ['styles.scss', '$a: red;\n.a { color: $a; }\n', 'Sass/SCSS'],
    ['styles.less', '@a: red;\n.a { color: @a; }\n', 'Less']
  ])(
    '%s fails a production build and warns in development',
    async (sheet, source, language) => {
      const files = {...page(sheet), [sheet]: source}

      expect((await build(files, 'production')).errors).toEqual([
        `E_CSS_PREPROCESSOR_MISSING: This ${language} file was not compiled.`
      ])

      expect((await build(files, 'development')).warnings).toEqual([
        `W_CSS_PREPROCESSOR_MISSING: This ${language} file shipped uncompiled.`
      ])
    },
    120_000
  )

  it('Tailwind named in the PostCSS config fails a production build', async () => {
    const files = {
      ...page('styles.css'),
      'styles.css': '.a { color: red; }\n',
      'postcss.config.cjs':
        "module.exports = {plugins: {'@tailwindcss/postcss': {}}}\n"
    }

    expect((await build(files, 'production')).errors).toEqual([
      "E_CSS_PREPROCESSOR_MISSING: Couldn't resolve the PostCSS plugin @tailwindcss/postcss."
    ])

    expect((await build(files, 'development')).errors).toEqual([])
  }, 120_000)
})
