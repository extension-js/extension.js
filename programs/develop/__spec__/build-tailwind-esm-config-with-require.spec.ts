import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// A Tailwind config written as an ES module that also calls require(), in
// a "type": "module" project whose PostCSS config is a .cjs file.

const tempFolder = trackTempFolders()
const skipInstall = process.env.EXTENSION_SKIP_INSTALL

beforeEach(() => {
  process.env.EXTENSION_SKIP_INSTALL = 'true'
})

afterEach(() => {
  if (skipInstall === undefined) delete process.env.EXTENSION_SKIP_INSTALL
  else process.env.EXTENSION_SKIP_INSTALL = skipInstall
})

describe('a Tailwind config that mixes export default and require()', () => {
  it('runs Tailwind and reports no unreadable PostCSS config', async () => {
    const root = tempFolder('extjs-tailwind-esm-require-')

    writeProjectFiles(root, {
      'package.json': JSON.stringify({
        private: true,
        name: 'tailwind-esm-require',
        version: '0.0.0',
        type: 'module'
      }),
      'manifest.json': JSON.stringify({
        manifest_version: 3,
        name: 'tailwind-esm-require',
        version: '1.0.0',
        action: {default_popup: 'popup.html'}
      }),
      'popup.html':
        '<!doctype html><html><head><link rel="stylesheet" href="popup.css"></head><body></body></html>\n',
      'popup.css': 'body { color: red }\n',
      'postcss.config.cjs': 'module.exports = {plugins: {tailwindcss: {}}}\n',
      'tailwind.config.js':
        'const path = require("node:path")\nexport default {content: [path.join(".", "*.html")], theme: {}}\n',
      'node_modules/tailwindcss/package.json': JSON.stringify({
        name: 'tailwindcss',
        version: '3.4.0',
        main: 'index.js'
      }),
      'node_modules/tailwindcss/index.js':
        'module.exports = function () {\n  return {\n    postcssPlugin: "tailwindcss",\n    Once(root) {\n      root.append(".standin { --mark: STANDIN_TAILWIND_RAN }")\n    }\n  }\n}\nmodule.exports.postcss = true\n'
    })

    const summary = await buildProject(root, {mode: 'production'})
    const out = path.join(root, 'dist', 'chrome')
    const sheets = fs
      .readdirSync(out, {recursive: true})
      .map(String)
      .filter((file) => file.endsWith('.css'))
      .map((file) => fs.readFileSync(path.join(out, file), 'utf8'))
      .join('\n')

    expect(summary.errors_count).toBe(0)
    expect(
      ((summary.warnings || []) as string[]).filter((text) =>
        text.includes('Could not load the PostCSS config')
      )
    ).toEqual([])

    expect(sheets).toContain('STANDIN_TAILWIND_RAN')
  }, 120_000)
})
