// ███████╗██╗  ██╗ █████╗ ██████╗ ███████╗██████╗
// ██╔════╝██║  ██║██╔══██╗██╔══██╗██╔════╝██╔══██╗
// ███████╗███████║███████║██████╔╝█████╗  ██║  ██║
// ╚════██║██╔══██║██╔══██║██╔══██╗██╔══╝  ██║  ██║
// ███████║██║  ██║██║  ██║██║  ██║███████╗██████╔╝
// ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {stripPageUrlSuffixes} from '../../lib/manifest/page-url-suffix'
import {readManifest as readSourceManifest} from '../../lib/manifest/source-manifest'
import {filterKeysForThisBrowser} from '../../lib/manifest-utils'
import {findPublicFile} from '../../lib/special-folders/resolve-public-folder'
import type {DevOptions, FilepathList, Manifest} from '../../types'
import {dropWebkitUnsupportedKeys} from '../feature-manifest/manifest-lib/filter-keys-safari'
import {isManifestAddress} from './paths'

// The manifest-fields package does not extract theme_experiment.stylesheet,
// search_provider.favicon_url or startup_pages, so the overrides promised
// output paths nothing produced. These feed the css, icons and html
// emitters so every promise is kept.

type SettingsManifest = {
  theme_experiment?: {stylesheet?: unknown}
  chrome_settings_overrides?: {
    startup_pages?: unknown
    search_provider?: {favicon_url?: unknown}
  }
}

// These fields are gecko-only in practice, so they are usually written under
// a browser prefix and a raw read would promise output paths nothing produces.
function readManifest(
  manifestPath: string,
  browser: DevOptions['browser']
): SettingsManifest {
  try {
    const manifest = filterKeysForThisBrowser(
      readSourceManifest(manifestPath),
      browser
    ) as Manifest

    // A key the Safari filter drops promises no output path at all.
    return stripPageUrlSuffixes(
      dropWebkitUnsupportedKeys(manifest, browser).manifest
    ) as SettingsManifest
  } catch {
    return {}
  }
}

function isPublicSpelling(value: string): boolean {
  return /^(?:\/public\/|(?:\.\/)?public\/)/i.test(value)
}

// Public-hosted files ship through the copier; root-absolute spellings stay
// raw for the emitters; everything else resolves from the manifest folder.
function resolveAsset(manifestDir: string, value: string): string {
  if (isPublicSpelling(value) || value.startsWith('/')) return value

  return path.isAbsolute(value) ? value : path.join(manifestDir, value)
}

function localFile(
  manifestDir: string,
  value: unknown,
  projectPath?: string
): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined
  if (isManifestAddress(value) || isPublicSpelling(value)) return undefined

  const resolved = resolveAsset(manifestDir, value)
  const manifestPath = path.join(manifestDir, 'manifest.json')
  // A ref that only public/ owns is served from there as-is.
  if (resolved.startsWith('/') && !path.isAbsolute(resolved)) return undefined

  if (
    !fs.existsSync(resolved) &&
    findPublicFile(manifestPath, projectPath, value)
  ) {
    return undefined
  }

  // Only a path written from the root is read under the manifest folder: a
  // missing file of the project is named where it would sit.
  return value.startsWith('/') && !fs.existsSync(resolved)
    ? path.join(manifestDir, resolved.slice(1))
    : resolved
}

// theme_experiment.stylesheet compiles through the css pipeline as its own
// entry, so a scss/less source still lands under its advertised .css name.
export function themeExperimentStylesheetEntries(
  manifestPath: string,
  browser: DevOptions['browser'] = 'chrome',
  projectPath?: string
): FilepathList {
  const manifest = readManifest(manifestPath, browser)
  const manifestDir = path.dirname(manifestPath)
  const file = localFile(
    manifestDir,
    manifest.theme_experiment?.stylesheet,
    projectPath
  )
  if (!file) return {}

  // A dot-file with no ending keeps its whole name, never an empty one.
  const name = path.parse(file).name

  return {[`theme_experiment/${name}`]: [file]}
}

export function settingsOverridesIconFields(
  manifestPath: string,
  browser: DevOptions['browser'] = 'chrome',
  _projectPath?: string
): FilepathList {
  const manifest = readManifest(manifestPath, browser)
  const manifestDir = path.dirname(manifestPath)
  const fav = manifest.chrome_settings_overrides?.search_provider?.favicon_url

  if (typeof fav !== 'string' || !fav.trim() || isManifestAddress(fav)) {
    return {}
  }

  return {
    'chrome_settings_overrides/favicon_url': resolveAsset(manifestDir, fav)
  }
}

export function settingsOverridesStartupPages(
  manifestPath: string,
  browser: DevOptions['browser'] = 'chrome',
  projectPath?: string
): FilepathList {
  const manifest = readManifest(manifestPath, browser)
  const manifestDir = path.dirname(manifestPath)
  const pages = manifest.chrome_settings_overrides?.startup_pages
  if (!Array.isArray(pages)) return {}

  const out: Record<string, string> = {}
  pages.forEach((page, index) => {
    const file = localFile(manifestDir, page, projectPath)
    if (file) out[`chrome_settings_overrides/startup-${index}`] = file
  })

  return out as FilepathList
}
