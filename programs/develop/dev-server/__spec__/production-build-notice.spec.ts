import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {stripAnsi} from '../../lib/strip-ansi'
import {announceProductionBuildReplaced} from '../production-build-notice'

let root: string

function write(relative: string, content: unknown) {
  const target = path.join(root, relative)
  fs.mkdirSync(path.dirname(target), {recursive: true})
  fs.writeFileSync(
    target,
    typeof content === 'string' ? content : JSON.stringify(content)
  )
}

function distPath(base = 'dist') {
  return path.join(root, base, 'chrome')
}

function readyPath() {
  return path.join(root, 'dist', 'extension-js', 'chrome', 'ready.json')
}

// What `extension build --browser chrome` leaves: a manifest, the bundles
// and a contract that names the build.
function productionBuild(base = 'dist') {
  write(`${base}/chrome/manifest.json`, {manifest_version: 3, name: 'x'})
  write(`${base}/chrome/background/service_worker.js`, 'console.log(1)\n')
  write('dist/extension-js/chrome/ready.json', {
    command: 'build',
    browser: 'chrome',
    status: 'ready',
    distPath: distPath(base)
  })
}

function announce(base = 'dist', outDirGiven = false) {
  return announceProductionBuildReplaced({
    distPath: distPath(base),
    readyPath: readyPath(),
    browser: 'chrome',
    outDirGiven
  })
}

let log: {mock: {calls: unknown[][]}}

function printed(): string {
  return stripAnsi(log.mock.calls.map((call) => call.join(' ')).join('\n'))
}

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-prod-notice-'))
  log = vi.spyOn(console, 'log').mockImplementation(() => {})
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(root, {recursive: true, force: true})
})

describe('a dev session about to compile over a production build', () => {
  it('says the production build is replaced and how to get it back', () => {
    productionBuild()

    expect(announce()).toBe(true)
    expect(log).toHaveBeenCalledTimes(1)

    const line = printed()
    expect(line).toContain(
      'holds a production build, and this dev session replaces it with a development build.'
    )

    expect(line).toContain(path.join('dist', 'chrome'))
    expect(line).toContain(
      'Run extension build --browser chrome again before you zip or upload that folder.'
    )

    expect(line).toContain('--out-dir <path>')
  })

  it('leaves out the --out-dir advice when the folder came from --out-dir', () => {
    productionBuild('build')

    expect(announce('build', true)).toBe(true)
    expect(printed()).not.toContain('--out-dir')
  })

  it('stays quiet over the output of an earlier dev session', () => {
    productionBuild()
    write('dist/chrome/extension-js-control.json', {port: 1})

    expect(announce()).toBe(false)
    expect(log).not.toHaveBeenCalled()
  })

  // Reload off writes no control file, so the contract tells it apart.
  it('stays quiet over a dev session that ran with reload off', () => {
    productionBuild()
    write('dist/extension-js/chrome/ready.json', {
      command: 'dev',
      browser: 'chrome',
      distPath: distPath()
    })

    expect(announce()).toBe(false)
  })

  it('still speaks when the last dev session wrote another folder', () => {
    productionBuild()
    write('dist/extension-js/chrome/ready.json', {
      command: 'dev',
      browser: 'chrome',
      distPath: distPath('build')
    })

    expect(announce()).toBe(true)
  })

  it('stays quiet when the folder holds no build at all', () => {
    expect(announce()).toBe(false)

    write('dist/chrome/notes.txt', 'hello')
    expect(announce()).toBe(false)
  })
})
