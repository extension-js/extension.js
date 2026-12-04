// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import type {BuildToolchain} from './build-toolchain'
import {toMachineText} from './machine-text'

/**
 * What the injected Safari packager reports back about the app it produced.
 * `bundleIdDerived` is the load-bearing one: a generated `dev.extensionjs.*`
 * identifier comes from the app name, so every project built from the same
 * source shares it and the first registration takes it.
 */
export interface SafariPackageSummary {
  appName?: string
  bundleId?: string
  bundleIdDerived?: boolean
  /** The CFBundleShortVersionString and CFBundleVersion the app carries,
   * stamped from the manifest version. */
  version?: string
  appPath?: string
  xcodeProjectPath?: string
  macOsOnly?: boolean
}

// What the addons.mozilla.org store check did, so a consumer can tell a
// clean lint from one that never ran. Only a Gecko production build lints.
export type AddonLintSummary =
  | {status: 'linted'; findings: number}
  | {status: 'missing'}
  | {status: 'failed'; reason: string}
  | {status: 'skipped'; reason: 'disabled' | 'mode' | 'browser'}

export type BuildSummary = {
  browser: string
  buildType: 'production' | 'development'
  /** Absolute dist directory the build emitted into. Hosts that shell out
   * would otherwise have to re-derive `<project>/dist/<browser>` themselves. */
  output_path?: string
  /** The files the extension ships. Source maps are counted apart. */
  total_assets: number
  total_bytes: number
  largest_asset_bytes: number
  /** The `.map` files in the output folder, which no zip carries. Absent
   * when the build wrote none. */
  source_map_assets?: number
  source_map_bytes?: number
  warnings_count: number
  errors_count: number
  /** Plain-text warning messages (ANSI-stripped, capped) so programmatic
   * consumers get a structured channel instead of scraping stdout. */
  warnings?: string[]
  /** What failed after the compile, such as an archive that was asked for
   * and not written. Absent on a green build. */
  errors?: string[]
  /** Present only for safari/webkit-based builds that ran the packager. */
  safari?: SafariPackageSummary
  addon_lint?: AddonLintSummary
  /** The Node and package manager versions the build ran under, for the
   * reviewer note that asks a store to rebuild and compare. */
  toolchain?: BuildToolchain
  /** Archives this build wrote, with their promoted paths. The name is
   * rewritten from the manifest, so a caller reads it here rather than
   * composing it. Absent when neither --zip nor --zip-source was asked for. */
  zip_artifacts?: Array<{
    kind: 'source' | 'dist'
    path: string
    size: number
    files_count: number
    /** The entry names of a source archive, as the archive stores them. */
    files?: string[]
    /** The folder a source archive starts at, when the build uses files
     * outside the project and the archive starts above it. */
    root?: string
    /** The project folder inside that root, with forward slashes. */
    project_dir?: string
    /** How many entries come from outside the project folder. */
    outside_files_count?: number
  }>
}

export const MAX_SUMMARY_WARNINGS = 20

// eslint-disable-next-line no-control-regex
const ANSI_PATTERN = /\u001b\[[0-9;]*m/g

// The bundler heads a loader's report with the loader's absolute path, which
// names a folder inside the installed package and nothing in the project.
export function stripLoaderWrapper(message: string): string {
  return message.replace(
    /^(\s*(?:[×⚠]\s*)?)Module (?:Warning|Error) \(from [^\n]*\):\s*(?:│ ?)?/,
    '$1'
  )
}

export function getBuildSummary(
  browser: string,
  info: {
    assets?: Array<{size?: number}>
    warnings?: unknown[]
    errors?: unknown[]
  } | null,
  outputPath?: string,
  outputFiles?: Array<{size: number; name?: string}>,
  codes?: ReadonlyMap<string, string>,
  projectPath?: string
): Omit<BuildSummary, 'buildType'> {
  // The stats list leaves out source maps, so the files found in the output
  // folder are what the totals count whenever the folder could be read.
  const emitted: Array<{size?: number; name?: string}> = outputFiles?.length
    ? outputFiles
    : info?.assets || []
  // A map is a debugging aid beside the extension, not a file it ships.
  const isSourceMap = (asset: {name?: string}) =>
    typeof asset.name === 'string' && /\.map$/i.test(asset.name)
  const assets = emitted.filter((asset) => !isSourceMap(asset))
  const sourceMaps = emitted.filter(isSourceMap)
  const warnings = (info?.warnings || [])
    .slice(0, MAX_SUMMARY_WARNINGS)
    .map((warning) => {
      const message =
        warning && typeof warning === 'object'
          ? String((warning as {message?: unknown}).message ?? '')
          : String(warning ?? '')
      const raw = message.replace(ANSI_PATTERN, '').trim()
      const code = codes?.get(raw)
      const text = toMachineText(raw, projectPath)

      // A warning that resolves to a code reads the way the frame's own
      // warnings do: the code, a colon, the text with no terminal frame.
      return code && text ? `${code}: ${text}` : text
    })
    .filter(Boolean)

  return {
    browser,
    ...(outputPath ? {output_path: outputPath} : {}),
    total_assets: assets.length,
    total_bytes: assets.reduce((n, a) => n + (a.size || 0), 0),
    largest_asset_bytes: assets.reduce((m, a) => Math.max(m, a.size || 0), 0),
    ...(sourceMaps.length
      ? {
          source_map_assets: sourceMaps.length,
          source_map_bytes: sourceMaps.reduce((n, a) => n + (a.size || 0), 0)
        }
      : {}),
    warnings_count: (info?.warnings || []).length,
    errors_count: (info?.errors || []).length,
    ...(warnings.length ? {warnings} : {})
  }
}
