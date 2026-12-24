import {describe, expect, it} from 'vitest'
import {
  asCompilation,
  asCompiler,
  type TapCallback
} from '../../__spec__/helpers/rspack-fakes'
import {UpdateManifest} from '../steps/update-manifest'
import {asBrowser, type FakeSource} from './helpers/manifest-fakes'

function runUpdateManifest(opts: {
  mode: 'development' | 'production'
  browser: string
  manifest: unknown
  warnings?: Error[]
  errors?: Error[]
}) {
  const assets: Record<string, FakeSource> = {
    'manifest.json': {source: () => JSON.stringify(opts.manifest)}
  }
  const updated: Record<string, string> = {}
  const compilation = asCompilation({
    errors: opts.errors ?? [],
    warnings: opts.warnings ?? [],
    options: {mode: opts.mode},
    assets,
    getAsset: (n: string) =>
      assets[n] ? {source: assets[n].source} : undefined,
    hooks: {
      processAssets: {tap: (_opts: unknown, fn: TapCallback) => fn()}
    },
    updateAsset: (name: string, src: FakeSource) => {
      updated[name] = src.source().toString()
    }
  })
  const compiler = asCompiler({
    options: {mode: opts.mode},
    hooks: {
      thisCompilation: {tap: (_n: string, fn: TapCallback) => fn(compilation)}
    }
  })

  new UpdateManifest({
    manifestPath: '/m',
    browser: asBrowser(opts.browser)
  }).apply(compiler)

  return JSON.parse(updated['manifest.json'])
}

describe('UpdateManifest (browser-prefixed background keys)', () => {
  it('keeps a plain key field for chromium builds', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        key: 'plain-chromium-key'
      }
    })

    expect(out.key).toBe('plain-chromium-key')
  })

  it('maps chromium:key onto key for chromium builds', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        'chromium:key': 'chromium-only-key',
        'firefox:key': 'firefox-only-key'
      }
    })

    expect(out.key).toBe('chromium-only-key')
  })

  it('rewrites firefox: background scripts when using firefox:scripts', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'firefox',
      manifest: {
        manifest_version: 2,
        name: 'x',
        version: '1.0.0',
        background: {
          'firefox:scripts': ['./src/background/main.ts'],
          'chromium:service_worker': './src/background/main.ts'
        }
      }
    })

    expect(out.background?.scripts).toEqual(['background/scripts.js'])
    expect(out.background?.service_worker).toBeUndefined()
  })

  it('rewrites chromium: background service worker when using chromium:service_worker', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        background: {
          'chromium:service_worker': './src/background/main.ts',
          'firefox:scripts': ['./src/background/main.ts']
        }
      }
    })

    expect(out.background?.service_worker).toBe('background/service_worker.js')
    expect(out.background?.scripts).toBeUndefined()
  })

  it('prefers a matching prefixed key over a plain key (prefixed-after-plain)', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        key: 'plain-key',
        'chromium:key': 'chromium-only-key'
      }
    })

    expect(out.key).toBe('chromium-only-key')
  })

  it('prefers a matching prefixed key over a plain key (prefixed-before-plain)', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        'chromium:key': 'chromium-only-key',
        key: 'plain-key'
      }
    })

    expect(out.key).toBe('chromium-only-key')
  })

  it('drops a non-matching prefixed key and keeps the plain key', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        key: 'plain-key',
        'firefox:key': 'firefox-only-key'
      }
    })

    expect(out.key).toBe('plain-key')
  })

  it('resolves MV3 side_panel.default_path to canonical output path', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        manifest_version: 3,
        name: 'x',
        version: '1.0.0',
        side_panel: {
          default_path: 'src/sidebar/index.html',
          default_title: 'Panel'
        }
      }
    })

    expect(out.side_panel?.default_path).toBe('sidebar/index.html')
    expect(out.side_panel?.default_title).toBe('Panel')
  })

  for (const browser of ['brave', 'opera', 'vivaldi', 'yandex']) {
    it(`maps chromium: keys onto key for a ${browser} build`, () => {
      const out = runUpdateManifest({
        mode: 'production',
        browser,
        manifest: {
          manifest_version: 3,
          name: 'x',
          version: '1.0.0',
          'chromium:key': 'chromium-only-key',
          'firefox:key': 'firefox-only-key'
        }
      })

      expect(out.key).toBe('chromium-only-key')
    })
  }

  // The Better Lyrics case: a Chrome Web Store key must not ship to Edge Add-ons.
  describe('chrome:key for a store-bound build', () => {
    const manifest = {
      manifest_version: 3,
      name: 'x',
      version: '1.0.0',
      'chrome:key': 'chrome-web-store-key'
    }

    it('keeps the key in the chrome build without a warning', () => {
      const warnings: Error[] = []
      const out = runUpdateManifest({
        mode: 'production',
        browser: 'chrome',
        manifest,
        warnings
      })

      expect(out.key).toBe('chrome-web-store-key')
      expect(warnings).toEqual([])
    })

    for (const browser of ['edge', 'chromium', 'brave']) {
      it(`leaves the key out of the ${browser} build and names the move`, () => {
        const warnings: Error[] = []
        const out = runUpdateManifest({
          mode: 'production',
          browser,
          manifest,
          warnings
        })

        expect(out).not.toHaveProperty('key')
        expect(warnings).toHaveLength(1)
        expect(warnings[0].message).toContain('chrome:key')
        expect(warnings[0].message).toContain('chromium:key')
        expect(warnings[0].message).toContain(browser)
      })
    }

    it('stays quiet on a firefox build, which never read chrome: keys', () => {
      const warnings: Error[] = []
      const out = runUpdateManifest({
        mode: 'production',
        browser: 'firefox',
        manifest: {...manifest, manifest_version: 2},
        warnings
      })

      expect(out).not.toHaveProperty('key')
      // Only the AMO data collection notice fires for this bare manifest.
      expect(
        warnings.filter((warning) => warning.message.includes('chrome:key'))
      ).toEqual([])
    })
  })

  // A manifest_version scoped to chrome: and firefox: leaves an edge build
  // with none at all, which no browser loads.
  describe('manifest_version lost to a vendor prefix', () => {
    const manifest = {
      name: 'x',
      version: '1.0.0',
      'firefox:manifest_version': 2,
      'chrome:manifest_version': 3,
      'chrome:action': {default_title: 't'}
    }

    it('refuses the edge build and names every prefixed key', () => {
      const errors: Error[] = []
      const warnings: Error[] = []
      runUpdateManifest({
        mode: 'production',
        browser: 'edge',
        manifest,
        errors,
        warnings
      })

      expect(errors).toHaveLength(1)
      expect(errors[0].message).toContain('chrome:manifest_version')
      expect(errors[0].message).toContain('firefox:manifest_version')
      expect(errors[0].message).toContain('chromium:manifest_version')
      expect(errors[0].message).toContain('edge')
      // The dropped-key warnings still print next to the refusal.
      expect(
        warnings.filter((warning) =>
          warning.message.includes('chrome:manifest_version')
        )
      ).toHaveLength(1)
    })

    it('refuses a development build the same way', () => {
      const errors: Error[] = []
      runUpdateManifest({
        mode: 'development',
        browser: 'edge',
        manifest,
        errors
      })

      expect(errors).toHaveLength(1)
      expect(errors[0].message).toContain('chrome:manifest_version')
    })

    it('keeps manifest_version 3 for chrome and 2 for firefox', () => {
      const chromeErrors: Error[] = []
      const chrome = runUpdateManifest({
        mode: 'production',
        browser: 'chrome',
        manifest,
        errors: chromeErrors
      })
      const firefoxErrors: Error[] = []
      const firefox = runUpdateManifest({
        mode: 'production',
        browser: 'firefox',
        manifest,
        errors: firefoxErrors
      })

      expect(chromeErrors).toEqual([])
      expect(chrome.manifest_version).toBe(3)
      expect(firefoxErrors).toEqual([])
      expect(firefox.manifest_version).toBe(2)
    })

    // Chrome 151 runs an integer above 3 as Manifest V3 in silence and
    // Firefox refuses it, so the error says which, per target.
    it.each([
      ['chrome', 'Chromium loads a version above 3 as Manifest V3'],
      ['firefox', 'Firefox does not load a manifest_version above 3']
    ] as const)('refuses manifest_version 4 on a %s build and says what the browser does', (browser, sentence) => {
      const errors: Error[] = []
      runUpdateManifest({
        mode: 'production',
        browser,
        manifest: {
          name: 'x',
          version: '1.0.0',
          manifest_version: 4,
          background: {scripts: ['background.js']}
        },
        errors
      })

      expect(errors).toHaveLength(1)
      expect(errors[0].message).toContain(
        'resolved manifest_version to 4, and the build takes only the integer 2 or 3'
      )

      expect(errors[0].message).toContain(sentence)
      expect(errors[0].message).not.toContain('browsers load only')
    })

    it('refuses a resolved manifest_version that is not 2 or 3', () => {
      const errors: Error[] = []
      runUpdateManifest({
        mode: 'production',
        browser: 'chrome',
        manifest: {name: 'x', version: '1.0.0', manifest_version: '3'},
        errors
      })

      expect(errors).toHaveLength(1)
      expect(errors[0].message).toContain('"3"')
      expect(errors[0].message).toContain('only the integer 2 or 3')
      expect(errors[0].message).toContain('No browser loads that value')
    })
  })

  for (const browser of ['waterfox', 'librewolf', 'zen', 'floorp']) {
    it(`maps firefox: keys onto the key for a ${browser} build`, () => {
      const out = runUpdateManifest({
        mode: 'production',
        browser,
        manifest: {
          manifest_version: 3,
          name: 'x',
          version: '1.0.0',
          'chrome:short_name': 'chromium-only-name',
          'firefox:short_name': 'firefox-only-name'
        }
      })

      expect(out.short_name).toBe('firefox-only-name')
    })
  }

  describe('content_scripts entry emptied by a prefix', () => {
    const manifest = {
      manifest_version: 3,
      name: 'x',
      version: '1.0.0',
      content_scripts: [
        {
          matches: ['<all_urls>'],
          'chromium:js': ['content/main-world-only.js'],
          'chromium:world': 'MAIN'
        },
        {
          matches: ['https://example.com/*'],
          js: ['content/isolated-everywhere.js']
        }
      ]
    }

    it('leaves the entry out of the firefox build and names the keys', () => {
      const warnings: Error[] = []
      const out = runUpdateManifest({
        mode: 'production',
        browser: 'firefox',
        manifest,
        warnings
      })

      expect(out.content_scripts).toEqual([
        {
          matches: ['https://example.com/*'],
          js: ['content_scripts/content-1.js'],
          css: []
        }
      ])

      const dropped = warnings.filter((warning) =>
        warning.message.includes('content_scripts[0]')
      )
      expect(dropped).toHaveLength(1)
      expect(dropped[0].message).toContain('chromium:js')
      expect(dropped[0].message).toContain('chromium:world')
      expect(dropped[0].message).toContain('firefox:js')
    })

    it('leaves it out of a development build the same way', () => {
      const out = runUpdateManifest({
        mode: 'development',
        browser: 'firefox',
        manifest
      })

      expect(out.content_scripts).toHaveLength(1)
      expect(out.content_scripts[0].js).toEqual([
        'content_scripts/content-1.js'
      ])
    })

    it('ships an empty list when every entry was scoped to another browser', () => {
      const out = runUpdateManifest({
        mode: 'production',
        browser: 'firefox',
        manifest: {...manifest, content_scripts: [manifest.content_scripts[0]]}
      })

      expect(out.content_scripts).toEqual([])
    })

    it('keeps the MAIN world entry and its bridge on the chrome build', () => {
      const warnings: Error[] = []
      const out = runUpdateManifest({
        mode: 'production',
        browser: 'chrome',
        manifest,
        warnings
      })

      expect(out.content_scripts).toHaveLength(3)
      expect(out.content_scripts[1].world).toBe('MAIN')
      expect(out.content_scripts[1].js).toEqual([
        'content_scripts/content-0.js'
      ])

      expect(
        warnings.filter((warning) =>
          warning.message.includes('content_scripts[0]')
        )
      ).toEqual([])
    })
  })
})

// A prefix written on an item of a permission list scopes that one item, as
// a prefix on a key scopes the key. The browser never sees the prefix.
describe('UpdateManifest (a browser prefix on a permission item)', () => {
  const manifest = {
    manifest_version: 3,
    name: 'x',
    version: '1.0.0',
    permissions: ['storage', 'chromium:sidePanel', 'firefox:menus'],
    optional_permissions: ['edge:tabGroups', 'gecko:theme'],
    host_permissions: ['chromium:https://only.chromium/*', 'chrome://favicon/']
  }

  it.each([
    [
      'chrome',
      ['storage', 'sidePanel'],
      [],
      ['https://only.chromium/*', 'chrome://favicon/']
    ],
    [
      'edge',
      ['storage', 'sidePanel'],
      ['tabGroups'],
      ['https://only.chromium/*', 'chrome://favicon/']
    ],
    ['firefox', ['storage', 'menus'], ['theme'], ['chrome://favicon/']]
  ])('keeps for %s the items that name it, without the prefix, and drops the rest', (browser, permissions, optional, hosts) => {
    const out = runUpdateManifest({mode: 'production', browser, manifest})

    expect(out.permissions).toEqual(permissions)
    expect(out.optional_permissions).toEqual(optional)
    expect(out.host_permissions).toEqual(hosts)
    expect(JSON.stringify(out)).not.toMatch(
      /"(chromium|firefox|edge|gecko):[a-zA-Z]/
    )
  })

  it('lists a permission once when the plain and the prefixed item both name it', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {...manifest, permissions: ['sidePanel', 'chromium:sidePanel']}
    })

    expect(out.permissions).toEqual(['sidePanel'])
  })

  it('reads the items of a list that a prefixed key scoped already', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        ...manifest,
        'chromium:permissions': [
          'storage',
          'chrome:sidePanel',
          'edge:tabGroups'
        ]
      }
    })

    expect(out.permissions).toEqual(['storage', 'sidePanel'])
  })

  it('leaves a manifest with no prefixed item as it was written', () => {
    const plain = {
      ...manifest,
      permissions: ['storage', 'sidePanel'],
      optional_permissions: ['tabGroups'],
      host_permissions: ['https://*.example.com/*', 'chrome://favicon/']
    }
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: plain
    })

    expect(out.permissions).toEqual(plain.permissions)
    expect(out.optional_permissions).toEqual(plain.optional_permissions)
    expect(out.host_permissions).toEqual(plain.host_permissions)
  })

  it('leaves a string with a colon outside the permission lists alone', () => {
    const out = runUpdateManifest({
      mode: 'production',
      browser: 'chrome',
      manifest: {
        ...manifest,
        permissions: ['storage'],
        optional_permissions: [],
        host_permissions: [],
        externally_connectable: {ids: ['chromium:not-a-permission']}
      }
    })

    expect(out.externally_connectable.ids).toEqual([
      'chromium:not-a-permission'
    ])
  })
})
