import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {defined} from '../../__spec__/helpers/defined'
import {BoringPlugin} from '../boring'

type DoneTap = (stats: unknown) => void

function makeCompiler() {
  let doneTap: DoneTap | undefined
  const compiler = {
    hooks: {
      watchClose: {tap: vi.fn()},
      done: {
        tap: (_name: string, fn: DoneTap) => {
          doneTap = fn
        }
      }
    },
    modifiedFiles: new Set<string>(),
    options: {context: '/project'}
  }

  return {compiler, getDoneTap: () => defined(doneTap, 'the done tap')}
}

function makeStats({hasErrors = false} = {}) {
  return {
    hasErrors: () => hasErrors,
    hasWarnings: () => false,
    compilation: {
      name: undefined as string | undefined,
      startTime: 1000,
      endTime: 1042,
      modifiedFiles: new Set<string>()
    }
  }
}

describe('BoringPlugin done tap vs invalid manifest JSON', () => {
  let tmpDir: string
  let manifestPath: string
  let logSpy: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'boring-spec-'))
    manifestPath = path.join(tmpDir, 'manifest.json')
    logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined)
  })

  afterEach(() => {
    logSpy.mockRestore()
    fs.rmSync(tmpDir, {recursive: true, force: true})
  })

  it('does not throw when the manifest on disk is invalid JSON', () => {
    fs.writeFileSync(manifestPath, '{ "manifest_version": 3, "name": "Trunc')
    const {compiler, getDoneTap} = makeCompiler()
    new BoringPlugin({
      manifestPath,
      browser: 'chromium',
      browserLaunchEnabled: false
    }).apply(compiler as never)

    expect(() => getDoneTap()(makeStats({hasErrors: true}))).not.toThrow()
    expect(logSpy).toHaveBeenCalledTimes(1)
    expect(String(logSpy.mock.calls[0][0])).toContain('Extension')
  })

  it('falls back to the last successfully parsed name mid-save', () => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({manifest_version: 3, name: 'My App', version: '1.0.0'})
    )

    const {compiler, getDoneTap} = makeCompiler()
    new BoringPlugin({
      manifestPath,
      browser: 'chromium',
      browserLaunchEnabled: false
    }).apply(compiler as never)

    getDoneTap()(makeStats())
    expect(String(logSpy.mock.calls[0][0])).toContain('My App')

    fs.writeFileSync(manifestPath, '{ "name": "My App, "version"')
    expect(() => getDoneTap()(makeStats({hasErrors: true}))).not.toThrow()
    expect(String(logSpy.mock.calls[1][0])).toContain('My App')
  })

  it('keeps the last name when a mid-save manifest parses to empty', () => {
    fs.writeFileSync(
      manifestPath,
      JSON.stringify({manifest_version: 3, name: 'My App', version: '1.0.0'})
    )

    const {compiler, getDoneTap} = makeCompiler()
    new BoringPlugin({
      manifestPath,
      browser: 'chromium',
      browserLaunchEnabled: false
    }).apply(compiler as never)

    getDoneTap()(makeStats())
    expect(String(logSpy.mock.calls[0][0])).toContain('My App')

    // parse-json-safe maps empty input to {} without throwing, so the
    // fallback must not depend on the parse failing.
    fs.writeFileSync(manifestPath, '')
    getDoneTap()(makeStats())
    expect(String(logSpy.mock.calls[1][0])).toContain('My App')

    fs.writeFileSync(manifestPath, '{}')
    getDoneTap()(makeStats())
    expect(String(logSpy.mock.calls[2][0])).toContain('My App')
  })

  it('prints the default_locale value for a __MSG_ manifest name', () => {
    fs.mkdirSync(path.join(tmpDir, '_locales', 'en'), {recursive: true})
    fs.writeFileSync(
      path.join(tmpDir, '_locales', 'en', 'messages.json'),
      JSON.stringify({extName: {message: 'Lance'}})
    )

    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        manifest_version: 3,
        name: '__MSG_extName__',
        default_locale: 'en',
        version: '0.1.0'
      })
    )

    const {compiler, getDoneTap} = makeCompiler()
    new BoringPlugin({
      manifestPath,
      browser: 'chromium',
      browserLaunchEnabled: false
    }).apply(compiler as never)

    getDoneTap()(makeStats())
    const line = String(logSpy.mock.calls[0][0])
    expect(line).toContain('Lance compiled')
    expect(line).not.toContain('__MSG_')
  })

  it('reads a __MSG_ manifest name from a locales folder kept in public/', () => {
    fs.mkdirSync(path.join(tmpDir, 'public', '_locales', 'en_US'), {
      recursive: true
    })

    fs.writeFileSync(
      path.join(tmpDir, 'public', '_locales', 'en_US', 'messages.json'),
      JSON.stringify({extName: {message: 'Calendar Helper'}})
    )

    fs.writeFileSync(
      manifestPath,
      JSON.stringify({
        manifest_version: 3,
        name: '__MSG_extName__',
        default_locale: 'en_US',
        version: '0.1.0'
      })
    )

    const {compiler, getDoneTap} = makeCompiler()
    compiler.options.context = tmpDir
    new BoringPlugin({
      manifestPath,
      browser: 'chromium',
      browserLaunchEnabled: false
    }).apply(compiler as never)

    getDoneTap()(makeStats())
    const line = String(logSpy.mock.calls[0][0])
    expect(line).toContain('Calendar Helper compiled')
    expect(line).not.toContain('__MSG_')
  })
})
