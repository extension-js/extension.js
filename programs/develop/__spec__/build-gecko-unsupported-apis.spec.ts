import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

// One source manifest serves MV3 on Chromium and MV2 on Firefox. A background
// that reads chrome.sidePanel and chrome.action ships fine on Chromium, and
// addons-linter flags both on the Firefox build, so the production build for
// Firefox names them first, once per file per API. A build-time browser
// branch compiles the calls out, and then the build stays quiet.
const tempFolder = trackTempFolders()

function stripAnsi(value: string): string {
  // eslint-disable-next-line no-control-regex
  return value.replace(/\[[0-9;]*m/g, '')
}

const UNGUARDED = [
  'chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true})',
  'chrome.action.onClicked.addListener(() => {',
  '  chrome.sidePanel.open({windowId: 1})',
  '})',
  ''
].join('\n')

const GUARDED = [
  'const isFirefoxLike =',
  "  import.meta.env.EXTENSION_PUBLIC_BROWSER === 'firefox' ||",
  "  import.meta.env.EXTENSION_PUBLIC_BROWSER === 'gecko-based'",
  'if (isFirefoxLike) {',
  '  browser.browserAction.onClicked.addListener(() => {',
  '    browser.sidebarAction.open()',
  '  })',
  '} else {',
  '  chrome.sidePanel.setPanelBehavior({openPanelOnActionClick: true})',
  '  chrome.action.onClicked.addListener(() => {',
  '    chrome.sidePanel.open({windowId: 1})',
  '  })',
  '}',
  ''
].join('\n')

const DROPPED_PERMISSION_CALLS = [
  'chrome.debugger.onDetach.addListener(() => {})',
  'async function ensureDocument() {',
  '  await chrome.offscreen.createDocument({',
  "    url: 'offscreen.html',",
  "    reasons: ['DOM_PARSER'],",
  "    justification: 'parse'",
  '  })',
  '}',
  'ensureDocument()',
  ''
].join('\n')

function project(background: string, permissions?: string[]) {
  const root = tempFolder('extjs-gecko-apis-')
  fs.writeFileSync(
    path.join(root, 'package.json'),
    JSON.stringify({private: true, name: 'panel', version: '0.0.0'})
  )

  fs.writeFileSync(path.join(root, 'background.js'), background)
  fs.writeFileSync(
    path.join(root, 'manifest.json'),
    JSON.stringify({
      name: 'panel',
      version: '1.0.0',
      'chromium:manifest_version': 3,
      'firefox:manifest_version': 2,
      browser_specific_settings: {gecko: {id: 'panel@example.com'}},
      background: {service_worker: 'background.js'},
      ...(permissions ? {permissions} : {})
    })
  )

  return root
}

async function build(root: string, browser: 'chrome' | 'firefox') {
  const lines: string[] = []
  const originalLog = console.log
  const originalWarn = console.warn
  const originalError = console.error
  console.log = (...args: unknown[]) => lines.push(args.join(' '))
  console.warn = (...args: unknown[]) => lines.push(args.join(' '))
  console.error = (...args: unknown[]) => lines.push(args.join(' '))
  let summary: {errors_count: number; warnings?: string[]}

  try {
    // The linter would repeat the same two findings, this spec is about
    // the build naming them on its own.
    summary = await buildProject(root, {
      browser,
      silent: false,
      mode: 'production',
      addonLint: false
    })
  } finally {
    console.log = originalLog
    console.warn = originalWarn
    console.error = originalError
  }

  expect(summary.errors_count).toBe(0)

  return {summary, output: stripAnsi(lines.join('\n'))}
}

const count = (haystack: string, needle: string) =>
  haystack.split(needle).length - 1

describe('Chromium-only API use on a Firefox build', () => {
  it('firefox MV2: names sidePanel and action once each, from the source file', async () => {
    const {summary, output} = await build(project(UNGUARDED), 'firefox')

    expect(count(output, 'background.js uses chrome.sidePanel')).toBe(1)
    expect(count(output, 'background.js uses chrome.action')).toBe(1)
    expect(output).toContain('sidebar_action')
    expect(output).toContain('browserAction')

    const warnings = summary.warnings || []
    expect(
      warnings.filter((w) => w.includes('uses chrome.sidePanel'))
    ).toHaveLength(1)

    expect(
      warnings.filter((w) => w.includes('uses chrome.action'))
    ).toHaveLength(1)
  }, 180_000)

  it('chromium MV3: stays quiet, both APIs are native there', async () => {
    const {summary, output} = await build(project(UNGUARDED), 'chrome')

    expect(output).not.toContain('uses chrome.sidePanel')
    expect(output).not.toContain('uses chrome.action')
    expect(
      (summary.warnings || []).filter((w) => w.includes('uses chrome.'))
    ).toEqual([])
  }, 180_000)

  it('firefox MV2: stays quiet when a build-time branch compiles the calls out', async () => {
    const root = project(GUARDED)
    const {summary, output} = await build(root, 'firefox')

    expect(output).not.toContain('uses chrome.sidePanel')
    expect(output).not.toContain('uses chrome.action')
    expect(
      (summary.warnings || []).filter((w) => w.includes('uses chrome.'))
    ).toEqual([])

    // The bundle really dropped them, which is what the silence rests on.
    const distDir = path.join(root, 'dist', 'firefox')
    const manifest = JSON.parse(
      fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8')
    )
    const script = fs.readFileSync(
      path.join(distDir, manifest.background.scripts[0]),
      'utf8'
    )
    expect(script).not.toContain('sidePanel')
    expect(script).toContain('browserAction')
  }, 180_000)

  it('firefox: names the calls behind a dropped permission and never says nothing was lost', async () => {
    const {summary, output} = await build(
      project(DROPPED_PERMISSION_CALLS, ['offscreen', 'debugger', 'storage']),
      'firefox'
    )

    expect(output).toContain('permissions.offscreen')
    expect(output).toContain('permissions.debugger')
    expect(output).not.toContain('lost nothing it could have run')
    expect(output).toContain(
      'Firefox has no chrome.offscreen or chrome.debugger, so code that calls either throws there'
    )

    expect(count(output, 'background.js uses chrome.offscreen')).toBe(1)
    expect(count(output, 'background.js uses chrome.debugger')).toBe(1)

    const warnings = summary.warnings || []
    expect(
      warnings.filter((w) => w.includes('uses chrome.offscreen'))
    ).toHaveLength(1)

    expect(
      warnings.filter((w) => w.includes('uses chrome.debugger'))
    ).toHaveLength(1)
  }, 180_000)

  it('chromium: says nothing about a namespace it ships', async () => {
    const {output} = await build(
      project(DROPPED_PERMISSION_CALLS, ['offscreen', 'debugger', 'storage']),
      'chrome'
    )

    expect(output).not.toContain('uses chrome.offscreen')
    expect(output).not.toContain('uses chrome.debugger')
  }, 180_000)
})
