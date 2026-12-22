// ███╗   ███╗ █████╗ ███╗   ██╗██╗███████╗███████╗███████╗████████╗
// ████╗ ████║██╔══██╗████╗  ██║██║██╔════╝██╔════╝██╔════╝╚══██╔══╝
// ██╔████╔██║███████║██╔██╗ ██║██║█████╗  █████╗  ███████╗   ██║
// ██║╚██╔╝██║██╔══██║██║╚██╗██║██║██╔══╝  ██╔══╝  ╚════██║   ██║
// ██║ ╚═╝ ██║██║  ██║██║ ╚████║██║██║     ███████╗███████║   ██║
// ╚═╝     ╚═╝╚═╝  ╚═╝╚═╝  ╚═══╝╚═╝╚═╝     ╚══════╝╚══════╝   ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {Compilation} from '@rspack/core'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {asCompiler} from '../../../__spec__/helpers/rspack-fakes'
import * as messages from '../../messages'
import {WarnUndeclaredPermissions} from '../warn-undeclared-permissions'

// The production build scan, which runs without the dev session's injected
// permissions. A manifest that grants every site already unlocks the tab
// fields "tabs" gates, so recommending "tabs" there only widens the install
// prompt.
describe('WarnUndeclaredPermissions', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-build-tabs-'))
    file = path.join(dir, 'background.js')
    fs.writeFileSync(
      file,
      "chrome.tabs.query({url: ['http://*/*', 'https://*/*']}, (t) => console.log(t[0].url))\n"
    )
  })

  afterEach(() => {
    fs.rmSync(dir, {recursive: true, force: true})
  })

  const buildWarnings = (manifest: Record<string, unknown>) => {
    const warnings: Array<{name: string; message: string}> = []
    const text = fs.readFileSync(file, 'utf-8')
    const module = {resource: file}
    const compilation = {
      errors: [],
      warnings,
      modules: [module],
      chunkGraph: {
        getModuleChunksIterable: (m: unknown) =>
          m === module ? [{files: ['background.js']}] : []
      },
      getAssets: () => [
        {name: 'manifest.json', source: {source: () => ''}},
        {name: 'background.js', source: {source: () => text}}
      ],
      getAsset: (name: string) =>
        name === 'manifest.json'
          ? {source: () => JSON.stringify(manifest)}
          : undefined,
      assets: {'manifest.json': {source: () => JSON.stringify(manifest)}},
      hooks: {processAssets: {tap: (_o: unknown, fn: () => void) => fn()}}
    } as unknown as Compilation
    const compiler = asCompiler({
      options: {mode: 'production'},
      hooks: {
        thisCompilation: {
          tap: (_n: string, fn: (c: Compilation) => void) => fn(compilation)
        }
      }
    })

    new WarnUndeclaredPermissions({
      manifestPath: path.join(dir, 'manifest.json'),
      browser: 'chrome'
    }).apply(compiler)

    return warnings.filter(
      (w) =>
        w.name === 'UndeclaredPermissionWarning' && w.message.includes('"tabs"')
    )
  }

  it('warns about "tabs" when nothing grants the tab fields', () => {
    expect(buildWarnings({manifest_version: 3, name: 'x'})).toHaveLength(1)
  })

  it('stays quiet when host_permissions grant every site', () => {
    expect(
      buildWarnings({
        manifest_version: 3,
        name: 'x',
        permissions: ['storage', 'scripting'],
        host_permissions: ['<all_urls>']
      })
    ).toHaveLength(0)

    expect(
      buildWarnings({
        manifest_version: 3,
        name: 'x',
        host_permissions: ['*://*/*']
      })
    ).toHaveLength(0)
  })

  it('still warns when the hosts cover only some sites or only activeTab is declared', () => {
    expect(
      buildWarnings({
        manifest_version: 3,
        name: 'x',
        host_permissions: ['https://example.com/*']
      })
    ).toHaveLength(1)

    expect(
      buildWarnings({
        manifest_version: 3,
        name: 'x',
        permissions: ['activeTab']
      })
    ).toHaveLength(1)
  })

  it('stays quiet for a url filter the declared hosts cover', () => {
    const filtered = (patterns: string) =>
      fs.writeFileSync(
        file,
        `const PATTERNS = ${patterns}\nchrome.tabs.query({url: PATTERNS}, (t) => console.log(t[0].id))\n`
      )
    const hosts = (host_permissions: string[]) =>
      buildWarnings({manifest_version: 3, name: 'x', host_permissions})

    filtered("['https://example.com/*', 'https://docs.example.com/*']")
    expect(
      hosts(['https://example.com/*', 'https://docs.example.com/*'])
    ).toHaveLength(0)

    expect(hosts(['*://*.example.com/*'])).toHaveLength(0)

    filtered("'https://example.com/issues/*'")
    expect(hosts(['https://example.com/*'])).toHaveLength(0)
  })

  it('still warns for a url filter wider than the declared hosts', () => {
    const filtered = (patterns: string) =>
      fs.writeFileSync(
        file,
        `chrome.tabs.query({url: ${patterns}}, (t) => console.log(t[0].id))\n`
      )
    const hosts = (host_permissions: string[]) =>
      buildWarnings({manifest_version: 3, name: 'x', host_permissions})

    filtered("['https://example.com/*', 'https://other.test/*']")
    expect(hosts(['https://example.com/*'])).toHaveLength(1)

    filtered("'https://*.example.com/*'")
    expect(hosts(['https://example.com/*'])).toHaveLength(1)

    filtered("'http://example.com/*'")
    expect(hosts(['https://example.com/*'])).toHaveLength(1)

    filtered("'https://example.com/*'")
    expect(hosts(['https://example.com/issues/*'])).toHaveLength(1)

    filtered('somePatterns()')
    expect(hosts(['https://example.com/*'])).toHaveLength(1)
  })

  it('still warns when a covered url filter comes with a read of tab.url', () => {
    fs.writeFileSync(
      file,
      "chrome.tabs.query({url: 'https://example.com/*'}, (t) => console.log(t[0].url))\n"
    )

    expect(
      buildWarnings({
        manifest_version: 3,
        name: 'x',
        host_permissions: ['https://example.com/*']
      })
    ).toHaveLength(1)
  })

  it('says what activeTab already grants and when "tabs" is still needed', () => {
    const [warning] = buildWarnings({
      manifest_version: 3,
      name: 'x',
      permissions: ['activeTab']
    })

    expect(warning.message).toBe(
      messages.undeclaredPermissionInBuild({
        api: 'tabs',
        location: 'background.js:1',
        tabField: 'url',
        activeTabDeclared: true,
        outcome: 'unused in this shape'
      })
    )

    expect(warning.message).toContain(
      'background.js:1 reads the url of a tab, which "tabs" gates'
    )

    expect(warning.message).toContain('"activeTab" is declared')
  })
})

describe('undeclaredPermissionInBuild', () => {
  const base = {
    location: 'src/background.ts:4',
    activeTabDeclared: false,
    outcome: 'in the packaged build that call fails.'
  }

  it('names the file, the API and the line to add for any permission', () => {
    expect(
      messages.undeclaredPermissionInBuild({...base, api: 'scripting'})
    ).toBe(
      'manifest.json does not declare the "scripting" permission, but ' +
        'src/background.ts:4 uses chrome.scripting. Nothing grants it here, so ' +
        'in the packaged build that call fails. ' +
        'Add "scripting" to permissions in manifest.json.'
    )
  })

  it('tells a tab field read from a call on the namespace', () => {
    const call = messages.undeclaredPermissionInBuild({...base, api: 'tabs'})
    const read = messages.undeclaredPermissionInBuild({
      ...base,
      api: 'tabs',
      tabField: 'title'
    })

    expect(call).toContain('src/background.ts:4 uses chrome.tabs.')
    expect(read).toContain(
      'src/background.ts:4 reads the title of a tab, which "tabs" gates.'
    )

    for (const text of [call, read]) {
      expect(text).toContain('Add "tabs" to permissions in manifest.json')
      expect(text).toContain('or drop the read')
    }
  })

  it('writes sentences, with no semicolon joining two of them', () => {
    for (const activeTabDeclared of [true, false]) {
      expect(
        messages.undeclaredPermissionInBuild({
          ...base,
          api: 'tabs',
          activeTabDeclared
        })
      ).not.toContain(';')
    }
  })
})
