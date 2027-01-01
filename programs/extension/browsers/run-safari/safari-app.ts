// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {spawnSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

// Which Safari a run drives. Every step goes by this one record, so the
// driver, the Settings scripts and the registry read never part ways.
export interface SafariApp {
  // The process name, the scripting name and the title of the app menu.
  name: string
  bundleId: string
  // What starts the app's WebDriver service: a command name or a path.
  driver: string
  // The part of a process command line that names the app's own executable.
  executableMark: string
  // The app bundle --safari-binary named, when it named a readable one.
  appPath?: string
  pinned: boolean
}

export const SYSTEM_SAFARI: SafariApp = {
  name: 'Safari',
  bundleId: 'com.apple.Safari',
  driver: 'safaridriver',
  executableMark: '/Safari.app/Contents/MacOS/Safari',
  pinned: false
}

export interface SafariAppProbes {
  readInfoKey(infoPlist: string, key: string): string | null
  exists(file: string): boolean
}

// An XML Info.plist is read as text, which works on every platform. Apps
// that ship a binary one, as Safari does, are read through plutil.
export function readXmlInfoKey(text: string, key: string): string | null {
  if (!text.trimStart().startsWith('<?xml')) return null

  const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(
    `<key>${escaped}</key>\\s*<string>([^<]*)</string>`
  ).exec(text)

  return match ? match[1].trim() || null : null
}

function readInfoKeyFromFile(infoPlist: string, key: string): string | null {
  try {
    const fromXml = readXmlInfoKey(fs.readFileSync(infoPlist, 'utf8'), key)
    if (fromXml) return fromXml
  } catch {
    return null
  }

  try {
    const result = spawnSync(
      'plutil',
      ['-extract', key, 'raw', '-o', '-', infoPlist],
      {encoding: 'utf8', timeout: 5000}
    )
    const value = String(result.stdout || '').trim()

    return result.status === 0 && value ? value : null
  } catch {
    return null
  }
}

const machineProbes: SafariAppProbes = {
  readInfoKey: readInfoKeyFromFile,
  exists: (file) => fs.existsSync(file)
}

// `--safari-binary` takes the app bundle or the executable inside it.
export function appBundleOf(binary: string): string | null {
  const match = /^(.*?\.app)(\/|$)/.exec(String(binary || '').trim())

  return match ? match[1] : null
}

// Answers null when the path names no app bundle whose Info.plist can be
// read, so the caller can say that the system Safari is driven instead.
export function readPinnedSafariApp(
  binary: string,
  probes: SafariAppProbes = machineProbes
): SafariApp | null {
  const appPath = appBundleOf(binary)
  if (!appPath) return null

  const infoPlist = path.join(appPath, 'Contents', 'Info.plist')
  const bundleId = probes.readInfoKey(infoPlist, 'CFBundleIdentifier')
  const executable = probes.readInfoKey(infoPlist, 'CFBundleExecutable')
  if (!bundleId || !executable) return null

  const name = probes.readInfoKey(infoPlist, 'CFBundleName') || executable
  // Safari Technology Preview ships its driver beside its executable. The
  // system Safari keeps its driver on PATH and has none in its bundle.
  const bundled = path.join(appPath, 'Contents', 'MacOS', 'safaridriver')

  return {
    name,
    bundleId,
    driver: probes.exists(bundled) ? bundled : SYSTEM_SAFARI.driver,
    executableMark: `/${path.basename(appPath)}/Contents/MacOS/${executable}`,
    appPath,
    pinned: true
  }
}

export function resolveSafariApp(
  binary?: string,
  probes: SafariAppProbes = machineProbes
): SafariApp {
  if (!binary) return SYSTEM_SAFARI

  return readPinnedSafariApp(binary, probes) || SYSTEM_SAFARI
}

// Safari keeps its per-extension switches in its own container, in a folder
// named after the last part of its bundle id.
export function safariExtensionRegistryPath(app: SafariApp): string {
  const folder = app.bundleId.slice(app.bundleId.lastIndexOf('.') + 1)

  return path.join(
    os.homedir(),
    'Library/Containers',
    app.bundleId,
    'Data/Library',
    folder,
    'WebExtensions/Extensions.plist'
  )
}

function runsExecutable(args: string, app: SafariApp): boolean {
  const line = args.trim()
  const at = line.indexOf(app.executableMark)
  if (at < 0) return false

  // The executable ends at the mark, so a helper inside the bundle and an
  // app whose name only starts the same way are both left out.
  const rest = line.slice(at + app.executableMark.length)

  return rest === '' || /^\s/.test(rest)
}

function hasAutomationFlag(args: string): boolean {
  return args.trim().split(/\s+/).includes('--automation')
}

// safaridriver raises Safari with `--automation` in its argv, which is the one
// mark that tells its instance from a Safari the user opened.
export function isAutomationSafariArgs(
  args: string,
  app: SafariApp = SYSTEM_SAFARI
): boolean {
  if (!hasAutomationFlag(args)) return false
  if (runsExecutable(args, app)) return true

  // A stand-in started by its bare name carries no bundle path.
  return !app.pinned && args.trim().split(/\s+/)[0] === app.name
}

export function isRegularSafariArgs(
  args: string,
  app: SafariApp = SYSTEM_SAFARI
): boolean {
  return runsExecutable(args, app) && !hasAutomationFlag(args)
}
