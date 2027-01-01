// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {
  appBundleOf,
  isAutomationSafariArgs,
  isRegularSafariArgs,
  readPinnedSafariApp,
  readXmlInfoKey,
  resolveSafariApp,
  type SafariAppProbes,
  SYSTEM_SAFARI,
  safariExtensionRegistryPath
} from '../../run-safari/safari-app'
import {
  createSafariTools,
  SAFARI_EXTENSION_REGISTRY_PATH
} from '../../run-safari/safari-launch/tools'
import {scriptForApp} from '../../run-safari/safari-ui/tools'

const PREVIEW_APP = '/Applications/Safari Technology Preview.app'
const PREVIEW_EXE = `${PREVIEW_APP}/Contents/MacOS/Safari Technology Preview`
const PREVIEW_DRIVER = path.join(
  PREVIEW_APP,
  'Contents',
  'MacOS',
  'safaridriver'
)
const SYSTEM_EXE =
  '/System/Volumes/Preboot/Cryptexes/App/System/Applications/Safari.app/Contents/MacOS/Safari'

// What the two Safari bundles answer on macOS 26, read on 2026-12-31.
function probesFor(
  info: Record<string, string>,
  files: string[] = []
): SafariAppProbes {
  return {
    readInfoKey: (_file, key) => info[key] ?? null,
    exists: (file) => files.includes(file)
  }
}

const previewProbes = probesFor(
  {
    CFBundleIdentifier: 'com.apple.SafariTechnologyPreview',
    CFBundleExecutable: 'Safari Technology Preview',
    CFBundleName: 'Safari Technology Preview'
  },
  [PREVIEW_DRIVER]
)

const preview = resolveSafariApp(PREVIEW_EXE, previewProbes)

describe('the Safari --safari-binary names', () => {
  it('takes the app bundle or the executable inside it', () => {
    expect(appBundleOf(PREVIEW_EXE)).toBe(PREVIEW_APP)
    expect(appBundleOf(PREVIEW_APP)).toBe(PREVIEW_APP)
    expect(appBundleOf(`${PREVIEW_APP}/`)).toBe(PREVIEW_APP)
    expect(appBundleOf('/usr/local/bin/safari')).toBeNull()
  })

  it('Safari Technology Preview: its own name, bundle id and driver', () => {
    expect(preview).toEqual({
      name: 'Safari Technology Preview',
      bundleId: 'com.apple.SafariTechnologyPreview',
      driver: PREVIEW_DRIVER,
      executableMark:
        '/Safari Technology Preview.app/Contents/MacOS/Safari Technology Preview',
      appPath: PREVIEW_APP,
      pinned: true
    })
  })

  it('a Safari with no driver in its bundle keeps the driver on PATH', () => {
    const system = readPinnedSafariApp(
      '/Applications/Safari.app',
      probesFor({
        CFBundleIdentifier: 'com.apple.Safari',
        CFBundleExecutable: 'Safari',
        CFBundleName: 'Safari'
      })
    )

    expect(system).toMatchObject({
      name: 'Safari',
      bundleId: 'com.apple.Safari',
      driver: 'safaridriver',
      executableMark: '/Safari.app/Contents/MacOS/Safari',
      pinned: true
    })
  })

  it('answers null for a path with no readable app, never a guess', () => {
    expect(readPinnedSafariApp('/usr/local/bin/safari', previewProbes)).toBe(
      null
    )

    expect(readPinnedSafariApp(PREVIEW_APP, probesFor({}))).toBeNull()
    expect(resolveSafariApp(PREVIEW_APP, probesFor({}))).toBe(SYSTEM_SAFARI)
    expect(resolveSafariApp(undefined)).toBe(SYSTEM_SAFARI)
  })

  it('reads an XML Info.plist without plutil', () => {
    const xml =
      '<?xml version="1.0"?>\n<plist><dict>\n<key>CFBundleIdentifier</key>\n\t<string>com.example.Browser</string>\n</dict></plist>'

    expect(readXmlInfoKey(xml, 'CFBundleIdentifier')).toBe(
      'com.example.Browser'
    )

    expect(readXmlInfoKey(xml, 'CFBundleName')).toBeNull()
    expect(readXmlInfoKey('bplist00\u0000', 'CFBundleIdentifier')).toBeNull()
  })
})

describe('where each Safari keeps its extension switches', () => {
  it('reads the registry in the container of the Safari that is driven', () => {
    expect(SAFARI_EXTENSION_REGISTRY_PATH).toBe(
      path.join(
        os.homedir(),
        'Library/Containers/com.apple.Safari/Data/Library/Safari/WebExtensions/Extensions.plist'
      )
    )

    expect(safariExtensionRegistryPath(preview)).toBe(
      path.join(
        os.homedir(),
        'Library/Containers/com.apple.SafariTechnologyPreview/Data/Library/SafariTechnologyPreview/WebExtensions/Extensions.plist'
      )
    )
  })
})

describe('telling the two Safaris apart in the process list', () => {
  const previewAutomation = `${PREVIEW_EXE} -ApplePersistenceIgnoreStateQuietly YES --automation`
  const systemAutomation = `${SYSTEM_EXE} -ApplePersistenceIgnoreStateQuietly YES --automation`

  it('the automation Preview is not counted as the system Safari', () => {
    expect(isAutomationSafariArgs(previewAutomation)).toBe(false)
    expect(isAutomationSafariArgs(previewAutomation, preview)).toBe(true)
    expect(isAutomationSafariArgs(systemAutomation)).toBe(true)
    expect(isAutomationSafariArgs(systemAutomation, preview)).toBe(false)
  })

  it('a regular window of one is not a regular window of the other', () => {
    expect(isRegularSafariArgs(PREVIEW_EXE)).toBe(false)
    expect(isRegularSafariArgs(PREVIEW_EXE, preview)).toBe(true)
    expect(isRegularSafariArgs(SYSTEM_EXE, preview)).toBe(false)
    expect(isRegularSafariArgs(previewAutomation, preview)).toBe(false)
  })

  it('leaves out the helpers that live inside the bundle', () => {
    expect(
      isRegularSafariArgs(
        `${PREVIEW_APP}/Contents/MacOS/SafariSyncService`,
        preview
      )
    ).toBe(false)

    expect(
      isAutomationSafariArgs(`${PREVIEW_DRIVER} -p 47611 --automation`, preview)
    ).toBe(false)
  })
})

describe('the driver the tools start', () => {
  let scratch = ''

  afterEach(() => {
    if (scratch) fs.rmSync(scratch, {recursive: true, force: true})

    scratch = ''
  })

  it('spawns the driver of the app, by the path the app gave', async () => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-safari-app-'))
    const missing = path.join(scratch, 'No Safari.app', 'safaridriver')
    const tools = createSafariTools({...preview, driver: missing})
    const driver = await tools.startWebDriver(47611)

    expect(driver.ok).toBe(false)
    expect(driver.output).toContain(missing)
    expect(driver.output).toContain('ENOENT')
  })
})

describe('which Safari a Settings script drives', () => {
  const source = 'const SCRIPT = {"kind":"running"}\nconst se = 1'

  it('the system Safari gets the script as written', () => {
    expect(scriptForApp(source, SYSTEM_SAFARI)).toBe(source)
  })

  it('another Safari is named on the first line, before the header', () => {
    expect(scriptForApp(source, preview)).toBe(
      `const SAFARI_APP = "Safari Technology Preview"\n${source}`
    )
  })
})
