import * as fs from 'node:fs'
import os from 'node:os'
import * as path from 'node:path'
import {rspack} from '@rspack/core'
import {afterEach, describe, expect, it} from 'vitest'
import {
  hasConfigFile,
  loadBrowserConfig,
  loadCommandConfig,
  loadCustomConfig
} from '../config-loader'
import {hasProjectPlugin} from '../project-plugins'

const created: string[] = []

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  created.push(dir)

  return dir
}

afterEach(() => {
  for (const d of created) {
    try {
      fs.rmSync(d, {recursive: true, force: true})
    } catch {
      // Ignore
    }
  }

  created.length = 0
})

describe('get-extension-config defaults', () => {
  it('returns identity config when no user config exists', async () => {
    const tmp = makeTempDir('extjs-config-')
    const identity = await loadCustomConfig(tmp, {
      browser: 'chrome',
      mode: 'production',
      command: 'build',
      rspack
    })
    const obj = {a: 1}
    expect(identity(obj as unknown as Parameters<typeof identity>[0])).toEqual(
      obj
    )

    expect(await loadCommandConfig(tmp, 'dev', {mode: 'development'})).toEqual(
      {}
    )

    const browser = await loadBrowserConfig(tmp, 'chrome', {mode: 'production'})
    expect(browser.browser).toBe('chrome')
    expect(await hasConfigFile(tmp)).toBe(false)
  })
})

describe('project plugins', () => {
  it('marks a plugin the config hook adds, and none of the base ones', async () => {
    const tmp = makeTempDir('extjs-config-plugins-')
    fs.writeFileSync(path.join(tmp, 'package.json'), '{"name":"x"}')
    fs.writeFileSync(
      path.join(tmp, 'extension.config.js'),
      'module.exports = {config: (config) => {config.plugins.push({apply() {}}); return config}}'
    )

    const hook = await loadCustomConfig(tmp, {
      browser: 'chrome',
      mode: 'production',
      command: 'build',
      rspack
    })
    const base = {apply() {}}
    const changed = hook({plugins: [base]})

    expect(changed.plugins).toHaveLength(2)
    expect(hasProjectPlugin([base])).toBe(false)
    expect(hasProjectPlugin(changed.plugins)).toBe(true)
  })
})
