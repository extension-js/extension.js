// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {BrowserConfig, PluginInterface} from '../browsers-types'
import {sitsInYandexFolder} from './shared-utils'

export const sharedBrowserRuntimeOptionKeys = [
  'extension',
  'browser',
  'noOpen',
  'browserFlags',
  'excludeBrowserFlags',
  'profile',
  'persistProfile',
  'keepProfileChanges',
  'copyFromProfile',
  'preferences',
  'startingUrl',
  'instanceId',
  'port',
  'dryRun',
  'logLevel',
  'logContexts',
  'logFormat',
  'logTimestamps',
  'logColor',
  'logUrl',
  'logTab'
] as const satisfies readonly (keyof PluginInterface)[]

export type SharedBrowserRuntimeOptions = Pick<
  PluginInterface,
  (typeof sharedBrowserRuntimeOptionKeys)[number]
>

export function pickSharedBrowserRuntimeOptions(
  options: SharedBrowserRuntimeOptions
): SharedBrowserRuntimeOptions {
  return sharedBrowserRuntimeOptionKeys.reduce((picked, key) => {
    ;(picked as Record<string, unknown>)[key] = (
      options as unknown as Record<string, unknown>
    )[key]

    return picked
  }, {} as SharedBrowserRuntimeOptions)
}

// What a launch opens while the starting URL waits for the extension: a page
// loaded before the install never gets its document_start content scripts.
export const LAUNCH_TAB_URL = 'about:blank'

// Firefox reads a tab an add-on just opened as about:blank until it loads,
// so the launch tab carries a fragment that no other tab has.
export const FIREFOX_LAUNCH_TAB_URL = `${LAUNCH_TAB_URL}#extension-js-launch`

// --no-open means open nothing at all, so it suppresses the starting URL the
// same way it suppresses the courtesy new-tab. Every family reads the launch
// URL through here so the two readings can never drift apart again.
export function resolveStartingUrl(options: {
  startingUrl?: string
  noOpen?: boolean
}): string | undefined {
  if (options.noOpen) return undefined

  return options.startingUrl
}

export type BrowserLaunchRequestSource = Pick<
  PluginInterface,
  | 'browser'
  | 'browserFlags'
  | 'excludeBrowserFlags'
  | 'profile'
  | 'persistProfile'
  | 'keepProfileChanges'
  | 'copyFromProfile'
  | 'preferences'
  | 'startingUrl'
  | 'noOpen'
  | 'port'
>

export type BrowserLaunchRequest = Pick<
  PluginInterface & BrowserConfig,
  | 'browser'
  | 'browserFlags'
  | 'excludeBrowserFlags'
  | 'profile'
  | 'persistProfile'
  | 'keepProfileChanges'
  | 'copyFromProfile'
  | 'preferences'
  | 'startingUrl'
  | 'noOpen'
  | 'port'
> & {
  mode: 'development' | 'production' | 'none'
}

export function buildBrowserLaunchRequest<T extends object = object>(
  options: BrowserLaunchRequestSource,
  mode: 'development' | 'production' | 'none',
  extras?: T
): BrowserLaunchRequest & T {
  return {
    browser: options.browser,
    browserFlags: options.browserFlags || [],
    excludeBrowserFlags: options.excludeBrowserFlags || [],
    profile: options.profile,
    persistProfile: options.persistProfile,
    keepProfileChanges: options.keepProfileChanges,
    copyFromProfile: options.copyFromProfile,
    preferences: options.preferences || {},
    startingUrl: options.startingUrl,
    noOpen: options.noOpen,
    port: options.port,
    mode,
    ...(extras || ({} as T))
  }
}

// A binary pinned under another browser's name is still what it is: Edge
// shows an "Installed theme, Undo" bar for the built-in theme, Opera and
// Yandex refuse it. The session's browser name cannot tell, the binary's own
// path can: the version line is read under the session's name, so a pinned
// Edge answers there as "Chromium".
const THEME_REFUSING_BINARY =
  /(^|[\\/])(microsoft[ -]edge[^\\/]*|msedge(\.exe)?|opera[^\\/]*|yandex[^\\/]*)$/i

export function withoutThemeForBinary(
  extensions: string[],
  binaryPath: string | undefined
): string[] {
  const binary = String(binaryPath || '').trim()

  if (!THEME_REFUSING_BINARY.test(binary) && !sitsInYandexFolder(binary)) {
    return extensions
  }

  return extensions.filter((extensionPath) => !isBuiltInTheme(extensionPath))
}

function isBuiltInTheme(extensionPath: string): boolean {
  return String(extensionPath).split(/[\\/]/).includes('extension-js-theme')
}

export function isThemeFolder(extensionPath: string): boolean {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(extensionPath, 'manifest.json'), 'utf-8')
    )

    return Boolean(manifest?.theme)
  } catch {
    return false
  }
}

// Opera and Yandex refuse a theme, and Opera opens a dialog over one on the
// command line, so neither is ever handed a companion theme.
const NO_THEME_BROWSERS: ReadonlySet<string> = new Set(['opera', 'yandex'])
const NO_THEME_BINARY = /(?:^|[\\/])(opera|yandex)[^\\/]*$/i

export function withoutUnsupportedThemes(
  extensions: string[],
  browser: string,
  binaryPath: string | undefined
): {extensions: string[]; refusedBy?: string; leftOut: string[]} {
  const binary = String(binaryPath || '').trim()
  const named =
    NO_THEME_BINARY.exec(binary)?.[1] ||
    (sitsInYandexFolder(binary) ? 'yandex' : '')
  const refusedBy =
    named.toLowerCase() || (NO_THEME_BROWSERS.has(browser) ? browser : '')

  if (!refusedBy) return {extensions, leftOut: []}

  const project = extensions[extensions.length - 1]
  const themes = extensions.filter(
    (extensionPath) => extensionPath !== project && isThemeFolder(extensionPath)
  )

  return {
    extensions: extensions.filter(
      (extensionPath) => !themes.includes(extensionPath)
    ),
    refusedBy,
    // Nobody asked for the built-in theme, so its absence is not news.
    leftOut: themes.filter((extensionPath) => !isBuiltInTheme(extensionPath))
  }
}

// Chrome can crash when its launch tab closes after two themes were
// installed, so one theme is loaded: the project's own, else the first listed.
export function keepOneTheme(extensions: string[]): {
  extensions: string[]
  kept?: string
  leftOut: string[]
} {
  // The project is always last, so a project that is the built-in theme
  // itself counts as the project's own.
  const project = extensions[extensions.length - 1]
  const builtIn = extensions.filter(
    (extensionPath) =>
      extensionPath !== project && isBuiltInTheme(extensionPath)
  )
  const themes = extensions.filter(
    (extensionPath) =>
      !builtIn.includes(extensionPath) && isThemeFolder(extensionPath)
  )

  if (themes.length === 0) return {extensions, leftOut: []}

  const kept = themes.includes(project) ? project : themes[0]
  const leftOut = themes.filter((extensionPath) => extensionPath !== kept)

  return {
    extensions: extensions.filter(
      (extensionPath) =>
        !builtIn.includes(extensionPath) && !leftOut.includes(extensionPath)
    ),
    kept,
    leftOut
  }
}

export function toExtensionLoadList(
  extension: PluginInterface['extension']
): string[] {
  return Array.isArray(extension) ? [...extension] : [extension]
}
