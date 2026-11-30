import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A wasm runtime such as @ffmpeg/core ships files its `exports` field does
// not list. The build resolves them like any package file, with no alias.
const tempFolder = trackTempFolders()

const REQUEST = '@ffmpeg/core/dist/esm/ffmpeg-core.js'

const ALIAS_CONFIG = [
  "const path = require('node:path')",
  '',
  'module.exports = {',
  '  config: (config) => {',
  '    config.resolve.alias = {',
  '      ...config.resolve.alias,',
  `      '${REQUEST}': path.resolve(__dirname, 'node_modules/${REQUEST}')`,
  '    }',
  '',
  '    return config',
  '  }',
  '}',
  ''
].join('\n')

// A fake package named like the real one, written here. Nothing is installed.
function project(config?: string, extra: Record<string, string> = {}) {
  const root = fs.realpathSync(tempFolder('extjs-hidden-subpath-'))

  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      private: true,
      name: 'hidden-subpath',
      version: '0.0.0'
    }),
    'node_modules/@ffmpeg/core/package.json': JSON.stringify({
      name: '@ffmpeg/core',
      version: '1.0.0',
      exports: {'.': './index.js'}
    }),
    'node_modules/@ffmpeg/core/index.js': 'export default "main"\n',
    [`node_modules/${REQUEST}`]: 'export default "HIDDEN_CORE"\n',
    'background.js': `import core from "${REQUEST}"\nconsole.log(core)\n`,
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'hidden-subpath',
      version: '1.0.0',
      background: {service_worker: 'background.js'}
    }),
    ...(config ? {'extension.config.js': config} : {}),
    ...extra
  }

  writeProjectFiles(root, files)

  return root
}

async function build(root: string) {
  const printed: string[] = []
  const spies = (['log', 'error', 'warn', 'info'] as const).map((method) =>
    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      printed.push(args.join(' '))
    })
  )

  try {
    const summary = await buildProject(root, {
      silent: undefined,
      mode: 'production'
    })

    return {printed, errors: summary.errors_count, thrown: undefined}
  } catch (error) {
    return {printed, errors: undefined, thrown: String(error)}
  } finally {
    for (const spy of spies) spy.mockRestore()
  }
}

describe('an import of a file the package exports field hides', () => {
  it('fails the build with the resolver error and names the importer', async () => {
    const root = project()
    const result = await build(root)

    expect(result.thrown).toBe('Error: Build failed with errors')
    expect(result.printed).toContain(
      '⏵⏵⏵ Build error in ./background.js 1:1-57.\n' +
        `    × Package subpath './dist/esm/ffmpeg-core.js' is not defined by "exports" in ${path.join(root, 'node_modules/@ffmpeg/core/package.json')}\n` +
        "    │ An import does not reach this file through the package's exports, so only an alias does. Create extension.config.js with:\n" +
        "    │ const path = require('node:path')\n" +
        '    │ module.exports = {\n' +
        '    │   config(config) {\n' +
        '    │     config.resolve.alias = Object.assign({}, config.resolve.alias, {\n' +
        `    │       '${REQUEST}': path.resolve(__dirname, 'node_modules/${REQUEST}')\n` +
        '    │     })\n' +
        '    │     return config\n' +
        '    │   }\n' +
        '    │ }\n'
    )
  }, 120_000)

  it('prints an alias a module config runs as pasted, then builds with it', async () => {
    const root = project(undefined, {
      'package.json': JSON.stringify({
        private: true,
        name: 'hidden-subpath',
        version: '0.0.0',
        type: 'module'
      })
    })
    const refused = await build(root)
    const printed = refused.printed.find((text) => text.includes('alias does'))
    const lines = String(printed).split('\n')
    const config = lines
      .slice(lines.findIndex((line) => line.includes('alias does')) + 1)
      .map((line) => line.replace(/^ {4}│ ?/, ''))
      .join('\n')

    expect(config).toContain("import {fileURLToPath} from 'node:url'")
    expect(config).not.toContain('__dirname')

    fs.writeFileSync(path.join(root, 'extension.config.js'), config)

    const result = await build(root)

    expect(result.thrown).toBeUndefined()
    expect(result.errors).toBe(0)
  }, 120_000)

  const hintLines = (printed: string[]) => {
    const lines = String(
      printed.find((text) => text.includes('alias does'))
    ).split('\n')

    return lines
      .slice(lines.findIndex((line) => line.includes('alias does')) + 1)
      .map((line) => line.replace(/^ {4}│ ?/, ''))
      .filter((line) => line !== '')
  }

  it('gives a config that exports settings a member to add, and it builds', async () => {
    const root = project(
      'module.exports = {\n  browser: {chrome: {preferences: {}}}\n}\n'
    )
    const refused = await build(root)
    const [importLine, ...member] = hintLines(refused.printed)

    expect(refused.printed.join('\n')).toContain(
      'add the first line at the top and the rest inside the object it exports:'
    )

    expect(member[0]).toBe('config(config) {')

    // A config this process already loaded stays loaded, so the edited file
    // goes in a project of its own, as a second run of the CLI would read it.
    const result = await build(
      project(
        `${importLine}\nmodule.exports = {\n  browser: {chrome: {preferences: {}}},\n${member.join('\n')}\n}\n`
      )
    )

    expect(result.thrown).toBeUndefined()
    expect(result.errors).toBe(0)
  }, 120_000)

  it('gives a config that has the hook only the lines to put in it', async () => {
    const root = project(
      'module.exports = {\n  config(config) {\n    return config\n  }\n}\n'
    )
    const refused = await build(root)
    const [importLine, ...assignment] = hintLines(refused.printed)

    expect(refused.printed.join('\n')).toContain(
      'add the first line at the top and the rest inside the config hook, before it returns:'
    )

    expect(assignment[0]).toBe(
      'config.resolve.alias = Object.assign({}, config.resolve.alias, {'
    )

    const result = await build(
      project(
        `${importLine}\nmodule.exports = {\n  config(config) {\n${assignment.join('\n')}\n    return config\n  }\n}\n`
      )
    )

    expect(result.thrown).toBeUndefined()
    expect(result.errors).toBe(0)
  }, 120_000)

  it('puts every alias of one build in the first block', async () => {
    const other = '@ffmpeg/core/dist/esm/other.js'
    const root = project(undefined, {
      [`node_modules/${other}`]: 'export default "OTHER"\n',
      'background.js': `import core from "${REQUEST}"\nimport other from "${other}"\nconsole.log(core, other)\n`
    })
    const result = await build(root)
    const text = result.printed.join('\n')

    expect(text.match(/Create extension\.config\.js with:/g)).toHaveLength(1)
    const block = hintLines(result.printed).join('\n')

    for (const request of [REQUEST, other]) {
      expect(block).toContain(
        `'${request}': path.resolve(__dirname, 'node_modules/${request}')`
      )
    }

    expect(
      text.match(/Only an alias reaches this file too\. The lines for/g)
    ).toHaveLength(1)

    expect(block.indexOf(`'${REQUEST}'`)).toBeLessThan(
      block.indexOf(`'${other}'`)
    )

    expect(text.indexOf('Create extension.config.js with:')).toBeLessThan(
      text.indexOf('Only an alias reaches this file too.')
    )

    expect(text.indexOf('background.js 1:1')).toBeLessThan(
      text.indexOf('background.js 2:1')
    )
  }, 120_000)

  it('keeps the query on the name it suggests', async () => {
    const root = project(undefined, {
      'node_modules/@ffmpeg/core/package.json': JSON.stringify({
        name: '@ffmpeg/core',
        version: '1.0.0',
        exports: {
          '.': './index.js',
          './core': {import: './dist/esm/ffmpeg-core.js'}
        }
      }),
      'background.js': `import core from "${REQUEST}?url"\nconsole.log(core)\n`
    })
    const result = await build(root)

    expect(result.printed.join('\n')).toContain(
      'The package exports this file as @ffmpeg/core/core?url. Import that name instead.'
    )
  }, 120_000)

  it('gives the alias for a file only a require reaches', async () => {
    const root = project(undefined, {
      'node_modules/@ffmpeg/core/package.json': JSON.stringify({
        name: '@ffmpeg/core',
        version: '1.0.0',
        exports: {
          '.': {import: './index.js', require: './dist/esm/ffmpeg-core.js'}
        }
      })
    })
    const result = await build(root)
    const text = result.printed.join('\n')

    expect(text).not.toContain('Import that name instead')
    expect(text).toContain('so only an alias does')
  }, 120_000)

  it('names the import the package exports the same file under', async () => {
    const root = project(undefined, {
      'node_modules/@ffmpeg/core/package.json': JSON.stringify({
        name: '@ffmpeg/core',
        version: '1.0.0',
        exports: {
          '.': './index.js',
          './core': {import: './dist/esm/ffmpeg-core.js'}
        }
      })
    })
    const result = await build(root)

    expect(result.thrown).toBe('Error: Build failed with errors')
    expect(result.printed.join('\n')).toContain(
      'The package exports this file as @ffmpeg/core/core. Import that name instead.'
    )
  }, 120_000)

  it('resolves a package root that carries a query through its exports', async () => {
    const root = project(undefined, {
      'background.js':
        'import core from "@ffmpeg/core?url"\nconsole.log(core)\n'
    })
    const result = await build(root)

    expect(result.thrown).toBeUndefined()
    expect(result.errors).toBe(0)

    const worker = fs.readFileSync(
      path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
      'utf8'
    )
    const emitted = /assets\/[\w.-]+\.js/.exec(worker)?.[0]

    expect(emitted).toBeDefined()
    expect(
      fs.readFileSync(
        path.join(root, 'dist', 'chrome', String(emitted)),
        'utf8'
      )
    ).toContain('main')
  }, 120_000)

  it('builds once extension.config.js sets an alias to the file', async () => {
    const root = project(ALIAS_CONFIG)
    const result = await build(root)

    expect(result.thrown).toBeUndefined()
    expect(result.errors).toBe(0)
    expect(
      fs.readFileSync(
        path.join(root, 'dist', 'chrome', 'background', 'service_worker.js'),
        'utf8'
      )
    ).toContain('HIDDEN_CORE')
  }, 120_000)
})
