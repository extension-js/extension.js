import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {
  devInjectedPermissions,
  scannedPermissions
} from '../manifest-lib/dev-injected-permissions'
import {findInjectedOnlyPermissionUses} from '../manifest-lib/permission-scan'

describe('findInjectedOnlyPermissionUses', () => {
  let tmp: string

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'injected-perm-'))
  })

  afterEach(() => {
    fs.rmSync(tmp, {recursive: true, force: true})
  })

  const write = (rel: string, content: string) => {
    const abs = path.join(tmp, rel)
    fs.mkdirSync(path.dirname(abs), {recursive: true})
    fs.writeFileSync(abs, content)

    return abs
  }

  const compilationWith = (resources: string[]) =>
    ({
      modules: resources.map((resource) => ({resource}))
    }) as unknown as Parameters<typeof findInjectedOnlyPermissionUses>[0]

  it('flags user source using an injected-only permission', () => {
    const sw = write('sw.js', 'chrome.storage.local.set({a: 1})\n')
    const hits = findInjectedOnlyPermissionUses(
      compilationWith([sw]),
      new Set(),
      ['storage', 'scripting', 'management']
    )
    expect(hits.get('storage')).toEqual({file: sw})
    expect(hits.has('scripting')).toBe(false)
  })

  it('flags chrome.tabs, which dev injects and the scan used to skip', () => {
    const sw = write(
      'sw.js',
      'chrome.tabs.query({active: true}, ([tab]) => tab.url)\n'
    )
    const hits = findInjectedOnlyPermissionUses(
      compilationWith([sw]),
      new Set(['storage']),
      devInjectedPermissions(3)
    )
    expect(hits.get('tabs')).toEqual({file: sw, line: 1, field: 'url'})
    expect(hits.has('storage')).toBe(false)
  })

  it('reads the script of a component file, not the markup around it', () => {
    const opensOnly = write(
      'src/About.svelte',
      '<script>\n  export let file\n  const open = () => {\n    if (chrome.tabs && chrome.tabs.create) chrome.tabs.create({url: file.url})\n  }\n</script>\n\n<a href={file.url} title={file.title} on:click={open}>{file.title}</a>\n'
    )
    const reads = write(
      'src/Tabs.svelte',
      '<h1>Tabs</h1>\n<script lang="ts">\n  let shown: string[] = []\n  chrome.tabs.query({}, (tabs) => {\n    shown = tabs.map((tab) => tab.url ?? "")\n  })\n</script>\n'
    )

    expect(
      findInjectedOnlyPermissionUses(compilationWith([opensOnly]), new Set(), [
        'tabs'
      ]).size
    ).toBe(0)

    expect(
      findInjectedOnlyPermissionUses(compilationWith([reads]), new Set(), [
        'tabs'
      ]).get('tabs')
    ).toMatchObject({file: reads, line: 5, field: 'url'})
  })

  it('names the same file whatever order the modules come in', () => {
    const source = 'chrome.tabs.query({}, (tabs) => console.log(tabs[0].url))\n'
    const first = write('src/a.js', source)
    const second = write('src/b.js', source)

    for (const order of [
      [first, second],
      [second, first]
    ]) {
      expect(
        findInjectedOnlyPermissionUses(compilationWith(order), new Set(), [
          'tabs'
        ]).get('tabs')?.file
      ).toBe(first)
    }
  })

  it('stays silent when the manifest declares the permission', () => {
    const sw = write('sw.js', 'browser.storage.sync.get("k")\n')
    const hits = findInjectedOnlyPermissionUses(
      compilationWith([sw]),
      new Set(['storage']),
      ['storage']
    )
    expect(hits.size).toBe(0)
  })

  it('keeps scanning for a permission the dev session no longer injects', () => {
    const sw = write('sw.js', 'chrome.management.getAll()\n')
    const hits = findInjectedOnlyPermissionUses(
      compilationWith([sw]),
      new Set(),
      scannedPermissions(3)
    )
    expect(hits.get('management')).toEqual({file: sw})
    expect([...devInjectedPermissions(3)]).not.toContain('management')
    expect([...scannedPermissions(3, 'safari')]).not.toContain('management')
  })

  it('ignores node_modules and non-script resources', () => {
    const dep = write(
      path.join('node_modules', 'lib', 'index.js'),
      'chrome.management.getAll()\n'
    )
    const css = write('style.css', 'chrome.storage {}\n')
    const hits = findInjectedOnlyPermissionUses(
      compilationWith([dep, css]),
      new Set(),
      ['storage', 'management']
    )
    expect(hits.size).toBe(0)
  })
})

describe('findInjectedOnlyPermissionUses over module file names', () => {
  it('reads .mts and .cts modules and a resource that carries a query', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-dev-scan-ext-'))
    const worker = path.join(dir, 'worker.mts')
    const legacy = path.join(dir, 'legacy.cts')
    fs.writeFileSync(worker, 'chrome.tabs.query({url: "https://*/*"})\n')
    fs.writeFileSync(legacy, 'chrome.scripting.executeScript({})\n')
    const uses = findInjectedOnlyPermissionUses(
      {
        modules: [{resource: worker}, {resource: `${legacy}?used`}]
      },
      new Set<string>(),
      ['tabs', 'scripting']
    )
    expect(uses.get('tabs')).toEqual({file: worker, line: 1, field: 'url'})
    expect(uses.get('scripting')).toEqual({file: legacy})
    fs.rmSync(dir, {recursive: true, force: true})
  })
})
