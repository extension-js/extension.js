import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {trackTempFolders} from '../../__spec__/helpers/temp-folders'
import {
  loadBrowserConfig,
  loadCommandConfig,
  loadProjectConfigDefaults,
  requireCommonJsCopyBesideSource
} from '../config-loader'

const makeTempFolder = trackTempFolders()

describe('config-loader', () => {
  it('keeps a top-level runtime perf budget from extension.config.js', async () => {
    const dir = makeTempFolder('tmp-extjs-budget-')
    fs.writeFileSync(
      path.join(dir, 'extension.config.js'),
      "module.exports = {perfBudgets: {runtime: 25 * 1024 * 1024, 'service-worker': 10}}\n",
      'utf-8'
    )

    const defaults = await loadProjectConfigDefaults(dir, {mode: 'production'})
    expect(defaults.perfBudgets).toEqual({
      runtime: 25 * 1024 * 1024,
      'service-worker': 10
    })
  })

  it('hands on a top-level perfBudgets that is not an object, so the budget check can refuse it', async () => {
    const dir = makeTempFolder('tmp-extjs-budget-shape-')
    fs.writeFileSync(
      path.join(dir, 'extension.config.js'),
      'module.exports = {perfBudgets: 5}\n',
      'utf-8'
    )

    const defaults = await loadProjectConfigDefaults(dir, {mode: 'production'})
    expect(defaults.perfBudgets).toBe(5)
  })

  it('keeps the switch that holds @property rules off the page', async () => {
    const dir = makeTempFolder('tmp-extjs-css-properties-')
    fs.writeFileSync(
      path.join(dir, 'extension.config.js'),
      'module.exports = {registerCssPropertiesOnPage: false}\n',
      'utf-8'
    )

    const defaults = await loadProjectConfigDefaults(dir, {mode: 'production'})
    expect(defaults.registerCssPropertiesOnPage).toBe(false)
  })

  it('loadCommandConfig on a remote URL resolves empty without walking the disk', async () => {
    // dev asks for commands.dev.* before the URL is cloned; 4.1.13 walked
    // the URL as a relative path and never returned.
    const url =
      'https://github.com/GoogleChrome/chrome-extensions-samples/tree/main/functional-samples/sample.page-redder'
    await expect(
      loadCommandConfig(url, 'dev', {mode: 'development'})
    ).resolves.toEqual({})
  })

  it('loadCommandConfig on a relative project path resolves like the absolute one', async () => {
    // A monorepo root runs `extension dev packages/extension`; the walk-up
    // from that relative start looped forever on 4.1.13 the same way.
    const root = makeTempFolder('extjs-relative-')
    const pkg = path.join(root, 'packages', 'extension')
    fs.mkdirSync(path.join(pkg, 'src'), {recursive: true})
    fs.writeFileSync(path.join(pkg, 'package.json'), '{"name":"probe"}')
    fs.writeFileSync(
      path.join(pkg, 'src', 'manifest.json'),
      '{"manifest_version":3,"name":"probe","version":"1.0.0"}'
    )

    const previous = process.cwd()
    process.chdir(root)

    try {
      await expect(
        loadCommandConfig('packages/extension', 'dev', {mode: 'development'})
      ).resolves.toEqual(
        await loadCommandConfig(pkg, 'dev', {mode: 'development'})
      )
    } finally {
      process.chdir(previous)
      fs.rmSync(root, {recursive: true, force: true})
    }
  })

  it('loadBrowserConfig returns defaults when no config present', async () => {
    const dir = makeTempFolder('tmp-extjs-')
    const cfg = await loadBrowserConfig(dir, 'chrome', {mode: 'production'})
    expect(cfg.browser).toBe('chrome')
  })

  it('loads CommonJS extension.config.js with stable __dirname when project is ESM (type: module)', async () => {
    const dir = makeTempFolder('tmp-extjs-')

    fs.writeFileSync(
      path.join(dir, 'package.json'),
      JSON.stringify({name: 'demo', type: 'module'}, null, 2),
      'utf-8'
    )

    fs.writeFileSync(
      path.join(dir, 'extension.config.js'),
      `
const path = require('path')
module.exports = {
  browser: {
    chrome: {
      profile: path.join(__dirname, 'dist', 'stable-profile')
    }
  }
}
`.trimStart(),
      'utf-8'
    )

    const cfg = await loadBrowserConfig(dir, 'chrome', {mode: 'production'})
    expect(cfg.profile).toBe(path.join(dir, 'dist', 'stable-profile'))
  })

  it('falls back to workspace-root env files when project has none', async () => {
    const workspace = makeTempFolder('tmp-extjs-ws-')
    const appDir = path.join(workspace, 'apps', 'demo-extension')
    fs.mkdirSync(appDir, {recursive: true})
    fs.writeFileSync(
      path.join(workspace, 'pnpm-workspace.yaml'),
      'packages:\n  - "apps/*"\n',
      'utf-8'
    )

    fs.writeFileSync(
      path.join(workspace, '.env'),
      'EXTENSION_PUBLIC_START_URL=https://workspace-root.example\n',
      'utf-8'
    )

    fs.writeFileSync(
      path.join(appDir, 'extension.config.mjs'),
      `
export default {
  browser: {
    chrome: {
      startingUrl: process.env.EXTENSION_PUBLIC_START_URL
    }
  }
}
`.trimStart(),
      'utf-8'
    )

    const previous = process.env.EXTENSION_PUBLIC_START_URL
    delete process.env.EXTENSION_PUBLIC_START_URL
    const cfg = await loadBrowserConfig(appDir, 'chrome', {mode: 'production'})
    expect(cfg.startingUrl).toBe('https://workspace-root.example')

    if (previous === undefined) {
      delete process.env.EXTENSION_PUBLIC_START_URL
    } else {
      process.env.EXTENSION_PUBLIC_START_URL = previous
    }
  })

  it('finds a config kept beside the manifest when the package root has none', async () => {
    const root = makeTempFolder('tmp-extjs-beside-')
    fs.mkdirSync(path.join(root, 'src'), {recursive: true})
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"demo"}')
    fs.writeFileSync(
      path.join(root, 'src', 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: 'demo', version: '1.0.0'})
    )

    fs.writeFileSync(
      path.join(root, 'src', 'extension.config.mjs'),
      "export default {browser: {firefox: {preferences: {'browser.newtabpage.enabled': true}}}}\n"
    )

    const cfg = await loadBrowserConfig(root, 'firefox', {mode: 'production'})
    expect(cfg.preferences).toEqual({'browser.newtabpage.enabled': true})
  })

  it('keeps the package-root config ahead of one beside the manifest', async () => {
    const root = makeTempFolder('tmp-extjs-both-')
    fs.mkdirSync(path.join(root, 'src'), {recursive: true})
    fs.writeFileSync(path.join(root, 'package.json'), '{"name":"demo"}')
    fs.writeFileSync(
      path.join(root, 'src', 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: 'demo', version: '1.0.0'})
    )

    fs.writeFileSync(
      path.join(root, 'extension.config.mjs'),
      "export default {browser: {firefox: {preferences: {where: 'root'}}}}\n"
    )

    fs.writeFileSync(
      path.join(root, 'src', 'extension.config.mjs'),
      "export default {browser: {firefox: {preferences: {where: 'src'}}}}\n"
    )

    const cfg = await loadBrowserConfig(root, 'firefox', {mode: 'production'})
    expect(cfg.preferences).toEqual({where: 'root'})
  })
})

describe('requireCommonJsCopyBesideSource', () => {
  it('keeps relative requires and __dirname on the project and leaves no copy', () => {
    const dir = fs.realpathSync(makeTempFolder('tmp-extjs-hashbang-'))
    fs.writeFileSync(
      path.join(dir, 'profile-name.cjs'),
      "module.exports = 'hashbang-profile'\n"
    )

    const configPath = path.join(dir, 'extension.config.js')
    fs.writeFileSync(
      configPath,
      `#!/usr/bin/env node
const path = require('path')
const name = require('./profile-name.cjs')
module.exports = {profile: path.join(__dirname, 'dist', name)}
`
    )

    try {
      expect(requireCommonJsCopyBesideSource(configPath)).toEqual({
        profile: path.join(dir, 'dist', 'hashbang-profile')
      })

      expect(fs.readdirSync(dir).sort()).toEqual([
        'extension.config.js',
        'profile-name.cjs'
      ])
    } finally {
      fs.rmSync(dir, {recursive: true, force: true})
    }
  })

  it('removes the copy when the config throws', () => {
    const dir = fs.realpathSync(makeTempFolder('tmp-extjs-throws-'))
    const configPath = path.join(dir, 'extension.config.js')
    fs.writeFileSync(configPath, "throw new Error('broken config')\n")

    try {
      expect(() => requireCommonJsCopyBesideSource(configPath)).toThrow(
        'broken config'
      )

      expect(fs.readdirSync(dir)).toEqual(['extension.config.js'])
    } finally {
      fs.rmSync(dir, {recursive: true, force: true})
    }
  })
})
