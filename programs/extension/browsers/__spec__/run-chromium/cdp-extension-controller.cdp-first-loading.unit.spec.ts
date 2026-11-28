import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {expectedChromiumExtensionId} from '../../browsers-lib/banner'
import {CDPExtensionController} from '../../run-chromium/cdp/cdp-extension-controller'
import * as ensureModule from '../../run-chromium/cdp/cdp-extension-controller/ensure'
import {controllerInternals} from '../cdp-controller-fakes'

describe('CDPExtensionController CDP-first loading', () => {
  const tempDirs: string[] = []

  afterEach(() => {
    vi.restoreAllMocks()

    for (const dir of tempDirs.splice(0, tempDirs.length)) {
      try {
        fs.rmSync(dir, {recursive: true, force: true})
      } catch {
        // Ignore
      }
    }
  })

  it('uses Extensions.loadUnpacked result when CDP returns an extension ID', async () => {
    const outPath = fs.mkdtempSync(
      path.join(os.tmpdir(), 'ext-cdp-first-success-')
    )
    tempDirs.push(outPath)
    fs.writeFileSync(
      path.join(outPath, 'manifest.json'),
      JSON.stringify({
        name: 'Test Extension',
        version: '2.0.0',
        manifest_version: 3
      }),
      'utf-8'
    )

    const controller = controllerInternals(
      new CDPExtensionController({
        outPath,
        browser: 'chrome',
        cdpPort: 9222,
        extensionPaths: [outPath]
      })
    )

    controller.cdp = {
      getExtensionInfo: vi.fn(async () => ({
        extensionInfo: {name: 'Test Extension', version: '2.0.0'}
      })),
      sendCommand: vi.fn(async () => ({extensionId: 'cdp-loaded-id'}))
    }

    controller.enableLogging = vi.fn(async () => {})
    controller.classifyOwnership = vi.fn(() => 'mine')

    controller.deriveExtensionIdFromTargets = vi.fn(async () => 'fallback-id')

    const info = await controller.ensureLoaded()

    expect(info.extensionId).toBe('cdp-loaded-id')
    expect(controller.deriveExtensionIdFromTargets).not.toHaveBeenCalled()
  })

  it('falls back to target derivation when Extensions.loadUnpacked is unavailable', async () => {
    const outPath = fs.mkdtempSync(
      path.join(os.tmpdir(), 'ext-cdp-first-fallback-')
    )
    tempDirs.push(outPath)
    fs.writeFileSync(
      path.join(outPath, 'manifest.json'),
      JSON.stringify({
        name: 'Fallback Extension',
        version: '1.0.0',
        manifest_version: 3
      }),
      'utf-8'
    )

    const controller = controllerInternals(
      new CDPExtensionController({
        outPath,
        browser: 'chrome',
        cdpPort: 9222,
        extensionPaths: [outPath]
      })
    )

    controller.cdp = {
      getExtensionInfo: vi.fn(async () => ({
        extensionInfo: {name: 'Fallback Extension', version: '1.0.0'}
      })),
      sendCommand: vi.fn(async () => {
        throw new Error("'Extensions.loadUnpacked' wasn't found")
      })
    }

    controller.enableLogging = vi.fn(async () => {})
    controller.classifyOwnership = vi.fn(() => 'mine')
    controller.deriveExtensionIdFromTargets = vi
      .fn()
      .mockResolvedValue('target-derived-id')

    const loadUnpackedSpy = vi.spyOn(ensureModule, 'loadUnpackedIfNeeded')

    const info = await controller.ensureLoaded()

    expect(info.extensionId).toBe('target-derived-id')
    expect(loadUnpackedSpy).toHaveBeenCalled()
    expect(controller.deriveExtensionIdFromTargets).toHaveBeenCalled()
  })

  it('does not call loadUnpacked again when extensionId is already set', async () => {
    const outPath = fs.mkdtempSync(
      path.join(os.tmpdir(), 'ext-cdp-first-cached-')
    )
    tempDirs.push(outPath)
    fs.writeFileSync(
      path.join(outPath, 'manifest.json'),
      JSON.stringify({
        name: 'Cached Extension',
        version: '1.0.0',
        manifest_version: 3
      }),
      'utf-8'
    )

    const controller = controllerInternals(
      new CDPExtensionController({
        outPath,
        browser: 'chrome',
        cdpPort: 9222,
        extensionPaths: [outPath]
      })
    )

    controller.extensionId = 'already-known-id'
    controller.cdp = {
      getExtensionInfo: vi.fn(async () => ({
        extensionInfo: {name: 'Cached Extension', version: '1.0.0'}
      }))
    }

    controller.classifyOwnership = vi.fn(() => 'mine')

    const loadUnpackedSpy = vi.spyOn(ensureModule, 'loadUnpackedIfNeeded')

    const info = await controller.ensureLoaded()

    expect(info.extensionId).toBe('already-known-id')
    expect(loadUnpackedSpy).not.toHaveBeenCalled()
  })

  function controllerForWorkerExtension(present: boolean) {
    const outPath = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-cdp-held-'))
    tempDirs.push(outPath)
    fs.writeFileSync(
      path.join(outPath, 'manifest.json'),
      JSON.stringify({
        name: 'Worker Extension',
        version: '1.0.0',
        manifest_version: 3,
        background: {service_worker: 'sw.js'}
      }),
      'utf-8'
    )

    const controller = controllerInternals(
      new CDPExtensionController({
        outPath,
        browser: 'chrome',
        cdpPort: 9222,
        extensionPaths: [outPath]
      })
    )

    const sendCommand = vi.fn(async () => ({id: 'cdp-loaded-id'}))

    controller.cdp = {
      getExtensionInfo: vi.fn(async () => ({
        extensionInfo: {name: 'Worker Extension', version: '1.0.0'}
      })),
      sendCommand
    }

    controller.enableLogging = vi.fn(async () => {})
    controller.classifyOwnership = vi.fn(() => 'mine')
    controller.waitForExtensionTarget = vi.fn(async () => present)

    return {controller, sendCommand, outPath}
  }

  const loadCalls = (sendCommand: ReturnType<typeof vi.fn>) =>
    sendCommand.mock.calls.filter(
      ([method]) => method === 'Extensions.loadUnpacked'
    )

  // A second load restarts the extension: its worker starts twice and its
  // session storage is wiped between the two, a few seconds into a preview.
  it('never loads over CDP an extension the command line switch already loaded', async () => {
    const {controller, sendCommand, outPath} =
      controllerForWorkerExtension(true)

    const info = await controller.ensureLoaded()

    expect(loadCalls(sendCommand)).toEqual([])
    expect(info.extensionId).toBe(expectedChromiumExtensionId(outPath))
  })

  it('loads over CDP when the switch left no worker for the extension', async () => {
    const {controller, sendCommand} = controllerForWorkerExtension(false)

    const info = await controller.ensureLoaded()

    expect(loadCalls(sendCommand)).toHaveLength(1)
    expect(info.extensionId).toBe('cdp-loaded-id')
  })
})
