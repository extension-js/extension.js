// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  Compilation,
  type Compiler,
  DefinePlugin,
  EntryPlugin,
  ExternalsPlugin,
  javascript as rspackJavascript,
  library as rspackLibrary,
  sources,
  WebpackError
} from '@rspack/core'
import {
  isChromiumBasedBrowser,
  isGeckoBasedBrowser,
  isWebkitBasedBrowser
} from '../../../lib/constants'
import {templateCopiedAsset} from '../../../lib/copied-asset-env'
import {resolveDevelopDistFile} from '../../../lib/develop-context'
import {TRACED_COPY_SOURCE} from '../../../lib/duplicate-output-files'
import {
  type EmittedCompilation,
  type EmittedModule,
  emittedFilesOf,
  readProjectSource
} from '../../../lib/emitted-evidence'
import {importMetaUrlForEmitPath} from '../../../lib/import-meta-url'
import {withoutPageUrlSuffix} from '../../../lib/manifest/page-url-suffix'
import {readManifest as readSourceManifest} from '../../../lib/manifest/source-manifest'
import {filterKeysForThisBrowser} from '../../../lib/manifest-utils'
import {sourceFileMayShip} from '../../../lib/public-private-files'
import {removeOutputFile} from '../../../lib/remove-output-file'
import {
  excludedFiles,
  isExcludedEntry
} from '../../../lib/special-folders/folders-config'
import {
  type CompileMode,
  getSpecialFoldersDataForProjectRoot
} from '../../../lib/special-folders/get-data'
import type {DevOptions} from '../../../types'
import {webkitDroppedSurfacePages} from '../../feature-manifest/manifest-lib/webkit-unsupported-keys'
import {declaredResourceSource} from '../../feature-web-resources/web-resources-lib/resolve-war'
import {isClassicScript} from '../../shared/classic-concat'
import {
  setWorkerImports,
  workerImportLoadOrder
} from '../../shared/gecko-worker-imports'
import {
  keepPagePath,
  namesPagePath,
  pageServedAtAuthoredPath
} from '../../shared/kept-page-paths'
import {getResolvedManifestFieldsData} from '../../shared/manifest-fields'
import {afterRootAbsoluteRefs} from '../../shared/root-absolute-refs-emitter'
import {scannableSourcePath} from '../../shared/scannable-source-path'
import {
  collectModuleSpecifiers,
  createLocalImportResolver,
  isLocalScriptSource,
  type LocalImportResolver,
  readScriptText
} from '../../shared/script-graph'
import * as messages from '../messages'
import {INJECTED_CLASSIC_QUERY} from '../scripts-lib/completion-value'
import {
  climbsOutOfSheetRoot,
  noteInjectedSheetTarget,
  noteNamedInjectedSheet,
  notePublicInjectedSheet
} from '../scripts-lib/injected-sheet-urls'
import {
  keptChildCompilesFor,
  watchWhatChildRead
} from '../scripts-lib/kept-child-compiles'
import {keepCompletionValueOf} from './keep-completion-value'
import {
  blankComments,
  escapeRegExp,
  forgetBlankedSources,
  type ImportedModuleReader,
  isConstantReference,
  type LiteralLookup,
  literalLookup,
  pureStringLiteral,
  type ResolvedLiteral,
  readBalancedArgs,
  readBalancedLiteral,
  skipString,
  splitTopLevelArgs,
  unescapeStringBody,
  withoutHtmlComments
} from './source-literals'
import {
  assetFilesNamedBy,
  extractPathLiterals,
  isShippableNamedFile,
  spelledPath,
  toRuntimePathReference
} from './warn-unshipped-runtime-assets'

export type {ImportedModuleReader} from './source-literals'

// Structural view of the manifest fields the tracer reads; values stay
// unknown and are validated at each use site.
interface TracedManifest {
  background?: {
    service_worker?: unknown
    page?: unknown
    scripts?: unknown[]
    type?: unknown
  }
  action?: {default_popup?: unknown}
  browser_action?: {default_popup?: unknown}
  page_action?: {default_popup?: unknown}
  options_page?: unknown
  options_ui?: {page?: unknown}
  devtools_page?: unknown
  side_panel?: {default_path?: unknown}
  sidebar_action?: {default_panel?: unknown}
  chrome_url_overrides?: Record<string, unknown>
  content_scripts?: Array<{js?: unknown[]; css?: unknown[]}>
  web_accessible_resources?: unknown
}

const EMITTED_WORKER_PATH = 'background/service_worker.js'
const EMITTED_BACKGROUND_SCRIPTS_PATH = 'background/scripts.js'
// Keys the browsers define. Strings under any other key ship verbatim in the
// output manifest, and extensions read them back with runtime.getManifest().
const STANDARD_MANIFEST_KEYS = new Set([
  'action',
  'app',
  'applications',
  'author',
  'automation',
  'background',
  'bluetooth',
  'browser_action',
  'browser_specific_settings',
  'chrome_settings_overrides',
  'chrome_url_overrides',
  'commands',
  'content_capabilities',
  'content_scripts',
  'content_security_policy',
  'converted_from_user_script',
  'cross_origin_embedder_policy',
  'cross_origin_opener_policy',
  'current_locale',
  'declarative_net_request',
  'default_locale',
  'description',
  'developer',
  'devtools_page',
  'dictionaries',
  'differential_fingerprint',
  'display_in_launcher',
  'display_in_new_tab_page',
  'event_rules',
  'export',
  'externally_connectable',
  'file_browser_handlers',
  'file_system_provider_capabilities',
  'homepage_url',
  'host_permissions',
  'icon_variants',
  'icons',
  'import',
  'incognito',
  'input_components',
  'key',
  'kiosk',
  'kiosk_enabled',
  'kiosk_only',
  'l10n',
  'manifest_version',
  'minimum_chrome_version',
  'minimum_edge_version',
  'minimum_opera_version',
  'nacl_modules',
  'name',
  'oauth2',
  'offline_enabled',
  'omnibox',
  'optional_host_permissions',
  'optional_permissions',
  'options_page',
  'options_ui',
  'page_action',
  'permissions',
  'platforms',
  'protocol_handlers',
  'replacement_web_app',
  'requirements',
  'sandbox',
  'short_name',
  'side_panel',
  'sidebar_action',
  'signature',
  'sockets',
  'storage',
  'system_indicator',
  'theme',
  'theme_experiment',
  'trial_tokens',
  'tts_engine',
  'update_url',
  'url_handlers',
  'usb_printers',
  'user_scripts',
  'version',
  'version_name',
  'web_accessible_resources',
  'webview'
])
const STANDARD_BACKGROUND_KEYS = new Set([
  'page',
  'persistent',
  'preferred_environment',
  'scripts',
  'service_worker',
  'type'
])
// importScripts chains resolve against the worker URL, so depth only grows
// through files importing further files, 8 hops is far beyond real usage.
const MAX_TRACE_DEPTH = 8
// One folder of a few hundred icons is a real project, so the limit only
// stops a prefix that would take in a whole tree of files.
const MAX_PREFIX_NAMED_FILES = 1000
// The copies the getURL trace reads on: scripts, pages and sheets.
const SCANNED_COPY = /\.(?:js|mjs|html?|css|less)$/i
const FONT_FILE = /\.(?:woff2?|ttf|otf|eot)$/i
// The names a font license ships under, with any ending.
const LICENSE_FILE = /^(?:licen[sc]e|copying|notice)|^ofl\.txt$/i
const SCRIPT_SRC = /<script\b[^>]*?\bsrc\s*=\s*(["'])([^"']+)\1/gi
const SOURCE_SIBLING_EXTENSIONS = ['.ts', '.mts', '.tsx', '.jsx', '.mjs']
const STYLESHEET_SIBLING_EXTENSIONS = ['.scss', '.sass', '.less']
// Sources the compiler rewrites to .js: a runtime literal naming one asks the
// browser for a path the build never emits.
const COMPILED_TO_JS_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.jsx',
  '.mts',
  '.cts',
  '.mtsx',
  '.mjsx',
  '.mjs',
  '.cjs'
])
// Spellings the browser will not execute at all (Chrome serves .ts as
// video/mp2t and refuses it as a script), unlike .mjs and .cjs.
const SOURCE_ONLY_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.jsx',
  '.mts',
  '.cts',
  '.mtsx',
  '.mjsx'
])
const SCRIPT_EXTENSIONS = new Set([
  '.js',
  '.cjs',
  '.mjs',
  '.jsx',
  '.mjsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.mtsx'
])
// What a page shows or reads as it is. A script is the compiler's, and a
// name the tooling owns is never a file of the extension.
const WEB_ASSET_FILE =
  /\.(?:html?|css|less|png|apng|jpe?g|gif|svg|webp|avif|ico|cur|bmp|woff2?|ttf|otf|eot|mp3|m4a|aac|flac|wav|ogg|oga|opus|mp4|m4v|mov|ogv|webm|vtt|json|txt|csv|xml|pdf|wasm)$/i
const PROJECT_META_FILE =
  /^(?:manifest|package|package-lock|npm-shrinkwrap|[jt]sconfig(?:\.[\w-]+)?|biome|deno|turbo|lerna|nx|composer|bower|vercel|renovate|firebase|wrangler|tslint|typedoc|nodemon)\.jsonc?$|\.config\.[a-z]+$/i

// Where a traced literal was found, which fixes how the browser executes it.
type LoadContext = 'importScripts' | 'injected' | 'getURL' | 'html' | 'worker'
// importScripts and injection payloads always run as classic scripts. A getURL
// or HTML target is loaded the way its author wrote it, so the file decides.
type TracedLoad = 'classic' | 'by-shape'
type TracedFormat = 'module' | 'classic'

export type TracedFilePlan =
  | {kind: 'copy'; sourcePath: string; emitPath: string}
  | {
      kind: 'compile'
      sourcePath: string
      emitPath: string
      format: TracedFormat
      spelledAs?: string
    }
  | {kind: 'skip'; reason: 'emitted' | 'public'; emitPath: string}
  | {
      kind: 'skip'
      reason: 'compiled-elsewhere'
      emitPath: string
      spelledAs: string
    }
  | {kind: 'missing'; emitPath: string}

// A path a script of a compiled page hands to an injection call. Gecko
// reads it against the page, which the build moved away from its source.
export interface PageInjectedPath {
  // The compiled page as the output names it, without its extension.
  page: string
  // The folder the page was written in. A page with a base element is
  // never listed, since the element moves what a relative path means.
  sourceDir: string
  literal: string
  // Read off a script whose call names no file itself.
  open: boolean
}

export interface CompileRequest {
  sourcePath: string
  emitPath: string
  format: TracedFormat
  context: LoadContext
}

// The two handles a child compilation needs. TraceRun satisfies it, and so
// does any other plugin holding a compilation.
interface CompileHost {
  compilation: Compilation
  compiler: Compiler
}

interface ApplyContext {
  context: LoadContext
  onMissing: () => void
  onSourceSpelling: (emitPath: string, spelledAs: string) => void
  // The file exists and the build may not copy it. Left out, the miss speaks.
  onWithheld?: () => void
}

interface HeldReport {
  to: 'warnings' | 'errors'
  name: string
  file: string
  message: string
  source: string
}

// What the trace put in each output folder on its last good compile. It
// outlives a compiler, so a session restart still knows what to remove.
const writtenByOutputPath = new Map<string, Set<string>>()
const writtenByCompilation = new WeakMap<object, Set<string>>()

// A watch session never cleans its output, so a copy whose source or
// reference is gone would stay there and still load in the browser.
function pruneGoneCopies(compiler: Compiler, compilation: Compilation) {
  if (!compiler.watchMode) return

  const outputPath = compiler.options.output?.path
  const written = writtenByCompilation.get(compilation)

  if (!outputPath || !written || compilation.errors.length > 0) return

  const emitted = assetNamesOf(compilation)

  for (const name of writtenByOutputPath.get(outputPath) || []) {
    if (!emitted.has(name)) removeOutputFile(outputPath, name)
  }

  writtenByOutputPath.set(outputPath, written)
}

function withoutQuery(file: string): string {
  return file.replace(/[?#].*$/, '')
}

function sameFileBytes(one: string, other: string): boolean {
  const first = readFileOrUndefined(one)
  const second = readFileOrUndefined(other)

  return Boolean(first && second && first.equals(second))
}

// The scripts the project asked to ship as they are, by their path on disk.
function shippedAsItIs(compilation: Compilation): string[] {
  const files: string[] = []

  // A stand-in compilation in a unit spec lists no modules.
  for (const module of compilation.modules ?? []) {
    const {type, resource} = module as {type?: string; resource?: string}

    if (type !== 'asset/resource' || !resource) continue

    const file = withoutQuery(resource)

    if (/\.m?js$/i.test(file)) files.push(file)
  }

  return files.sort()
}

function readFileOrUndefined(file: string): Buffer | undefined {
  try {
    return fs.readFileSync(file)
  } catch {
    return undefined
  }
}

function sameBytes(run: TraceRun, name: string, file: string): boolean {
  const there = run.compilation.getAsset(name)?.source.buffer()
  const ours = readFileOrUndefined(file)

  return Boolean(there && ours && there.equals(ours))
}

function sourceFilenameOf(asset: object | undefined): string {
  const {info} = (asset ?? {}) as {info?: {sourceFilename?: unknown}}

  return String(info?.sourceFilename || '')
}

// A package file the project imported with `?url` ships as it is, under a
// hashed name the project hands on. What it reads beside itself is the
// package's own fallback, which the project's explicit URLs replace.
function isPackageFileShippedAsBytes(asset: object): boolean {
  return /(?:^|[\\/])node_modules[\\/]/.test(sourceFilenameOf(asset))
}

export class TraceRuntimeLoadedFiles {
  public readonly manifestPath: string
  public readonly browser: DevOptions['browser']
  private readonly namingSources = new Map<string, string>()
  private readonly keptScans = new KeptScans()
  private readonly onScan?: ScanListener
  private readonly pageInjectedPaths?: () => PageInjectedPath[]

  constructor(options: {
    manifestPath: string
    browser?: DevOptions['browser']
    // Told of every scan that reads a script, for a spec to count.
    onScan?: ScanListener
    // The paths the scripts of each compiled page hand to an injection call.
    pageInjectedPaths?: () => PageInjectedPath[]
  }) {
    this.manifestPath = options.manifestPath
    this.browser = options.browser || 'chrome'
    this.onScan = options.onScan
    this.pageInjectedPaths = options.pageInjectedPaths
  }

  apply(compiler: Compiler) {
    compiler.hooks.thisCompilation.tap(
      TraceRuntimeLoadedFiles.name,
      (compilation) => {
        // SUMMARIZE runs after minification: copied files stay verbatim
        // (classic scripts share globals) and the scan sees final user bundles.
        const held: TraceRun[] = []
        let run: TraceRun | undefined
        let read: Set<string> | undefined

        afterRootAbsoluteRefs(compilation, async () => {
          if (!run || !read) return

          const late = run
            .rereadScripts()
            .map((asset) => asset.name)
            .filter((name) => !read?.has(name))
          if (late.length === 0) return

          try {
            await this.traceRounds(run, new Set(late))
            run.sayMisses()
          } finally {
            writtenByCompilation.set(compilation, run.written)
            forgetBlankedSources()
          }
        })

        compilation.hooks.processAssets.tapPromise(
          {
            name: TraceRuntimeLoadedFiles.name,
            stage: Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE
          },
          async () => {
            // Only a watching compiler builds again, so a single build
            // keeps no answer and digests no text.
            const kept = compiler.watchMode ? this.keptScans : undefined

            run = new TraceRun(
              compilation,
              compiler,
              path.dirname(this.manifestPath),
              kept,
              this.onScan
            )

            held.push(run)

            try {
              await this.traceRounds(run)
              read = new Set(run.jsAssets().map((asset) => asset.name))

              run.sayMisses()

              if (isGeckoBasedBrowser(String(this.browser))) {
                setWorkerImports(
                  compilation,
                  workerImportLoadOrder(
                    run.workerImports,
                    EMITTED_WORKER_PATH
                  ).filter((distRel) => Boolean(compilation.getAsset(distRel)))
                )
              }
            } finally {
              writtenByCompilation.set(compilation, run.written)
              forgetBlankedSources()
              kept?.sweep()
            }
          }
        )

        // After the content hashes are final, so the names are the output's.
        compilation.hooks.processAssets.tapPromise(
          {
            name: TraceRuntimeLoadedFiles.name,
            stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
          },
          async () => {
            for (const run of held.splice(0)) run.sayHeldReports()

            pruneGoneCopies(compiler, compilation)
          }
        )
      }
    )
  }

  // Sources that need the bundler are compiled once per round, then their
  // output is scanned like any other bundle, since it can load files too.
  private async traceRounds(run: TraceRun, only?: Set<string>) {
    for (let round = 0; round <= MAX_TRACE_DEPTH; round++) {
      if (!only) this.traceManifestNamedFiles(run)
      if (!only) this.traceDeclaredResourceScripts(run)

      this.traceWorkerImportScripts(run, only)
      this.traceInjectedFilePayloads(run, only)
      if (!only) this.shipUrlModuleImports(run)

      this.traceFetchedFiles(run, only)
      this.traceGetURLFiles(run, only)
      this.keepAuthoredPagePaths(run, only)
      this.traceServedPageLinks(run)
      this.traceKeptPageFetches(run, only)
      this.tracePageWorkers(run, only)
      this.traceNamedFiles(run, only)
      this.tracePrefixNamedFiles(run, only)
      this.traceWebpackChunkSiblings(run, only)
      const emitted = await run.flushCompiles()
      if (emitted.length === 0) break

      only = new Set(emitted)
    }
  }

  // The manifest and the page maps are read from disk, so a run reads each
  // once and every phase and round of it sees the same answer.
  private manifestOf(run: TraceRun): TracedManifest | undefined {
    return run.once('manifest', () => this.readManifest())
  }

  private readManifest(): TracedManifest | undefined {
    try {
      // A popup or worker declared under a browser prefix is invisible to a
      // raw read: the popup then ships twice and the worker's imports go untraced.
      return filterKeysForThisBrowser(
        readSourceManifest(this.manifestPath),
        this.browser
      ) as TracedManifest
    } catch {
      return undefined
    }
  }

  // A worker that calls importScripts.apply(null, getManifest().background.X)
  // names its files under a custom manifest key, so those files ship too.
  private traceManifestNamedFiles(run: TraceRun) {
    const manifest = this.manifestOf(run) as Record<string, unknown> | undefined
    if (!manifest) return

    const seen = run.seen.getURL

    for (const {key, literal} of customManifestFileReferences(manifest)) {
      const distRel = resolveExtensionPath(literal, '')
      if (!distRel || seen.has(distRel)) continue

      const plan = run.plan({
        sourceRel: distRel,
        distRel,
        loadsAs: 'by-shape'
      })
      // A string under a custom key is a file only when one exists at that
      // path. Anything else is the extension's own data and stays untouched.
      if (plan.kind === 'missing') continue

      seen.add(distRel)

      run.apply(plan, {
        context: 'getURL',
        onMissing: () => {},
        onSourceSpelling: () => {},
        // The value names a real file, so the build says why it is absent.
        onWithheld: () =>
          run.warn(
            'ManifestNamedFileNotShipped',
            'manifest.json',
            messages.manifestNamedFileNotShipped(key, literal, distRel)
          )
      })
    }
  }

  // A page fetches a listed resource by its address alone, so no import
  // reaches a script the project keeps as TypeScript or JSX. It builds here.
  private traceDeclaredResourceScripts(run: TraceRun) {
    const declared = this.manifestOf(run)?.web_accessible_resources
    if (!Array.isArray(declared)) return

    const seen = run.seen.getURL
    const resources = declared.flatMap((entry) =>
      typeof entry === 'string'
        ? [entry]
        : Array.isArray(entry?.resources)
          ? entry.resources
          : []
    )

    for (const resource of resources) {
      if (typeof resource !== 'string' || /[*?[\]{}]/.test(resource)) continue

      const distRel = resolveExtensionPath(
        resource.replace(/\.(?:[cm]?tsx?|jsx)$/i, '.js'),
        ''
      )
      if (!distRel || !/\.js$/i.test(distRel) || seen.has(distRel)) continue
      if (run.hasAsset(distRel)) continue
      // A file written as JavaScript ships as written, by the copy step.
      if (isFile(path.join(run.manifestDir, distRel))) continue

      const plan = run.plan({sourceRel: distRel, distRel, loadsAs: 'by-shape'})
      if (plan.kind !== 'compile') continue

      seen.add(distRel)

      run.apply(plan, {
        context: 'getURL',
        onMissing: () => {},
        onSourceSpelling: () => {},
        onWithheld: () => {}
      })
    }
  }

  private traceWorkerImportScripts(run: TraceRun, only?: Set<string>) {
    const manifest = this.manifestOf(run)
    const workerRef = manifest?.background?.service_worker
    // Module workers cannot legally call importScripts.
    if (!workerRef || manifest?.background?.type === 'module') return

    const workerAsset = run.compilation.getAsset(EMITTED_WORKER_PATH)
    if (!workerAsset) return

    const sourceWorkerPath = unixify(String(workerRef)).replace(/^\/+/, '')
    // Later rounds scan the deps compiled for the worker in the previous
    // round; copied deps chain inline below since their text is at hand.
    const roots = only
      ? [...only].filter((name) => run.workerScope.has(name))
      : [EMITTED_WORKER_PATH]

    let pending: Array<{name: string; content: string}> = []

    for (const name of roots) {
      const asset = run.compilation.getAsset(name)
      if (asset) pending.push({name, content: run.textOf(asset)})
    }

    const seen = run.seen.importScripts

    for (let depth = 0; depth < MAX_TRACE_DEPTH && pending.length; depth++) {
      const next: Array<{name: string; content: string}> = []

      for (const {name: importer, content} of pending) {
        // A path a constant names is held to what a literal is. A path
        // only listed is a guess, kept when it is a file.
        const {named, candidates} = importScriptsVariablePaths(content)
        const listed = candidates.filter((literal) => {
          const rel = resolveExtensionPath(literal, sourceWorkerPath)

          return Boolean(rel) && isFile(path.join(run.manifestDir, String(rel)))
        })

        for (const literal of [
          ...extractImportScriptsLiterals(content),
          ...named,
          ...listed
        ]) {
          const sourceRel = resolveExtensionPath(literal, sourceWorkerPath)
          const distRel = resolveExtensionPath(literal, EMITTED_WORKER_PATH)
          if (!sourceRel || !distRel || seen.has(distRel)) continue

          seen.add(distRel)
          run.workerImports.push({importer, file: distRel})

          const plan = run.plan({sourceRel, distRel, loadsAs: 'classic'})
          const copied = run.apply(plan, {
            context: 'importScripts',
            onMissing: () =>
              run.warn(
                'ImportScriptsDependencyMissing',
                EMITTED_WORKER_PATH,
                messages.importScriptsDependencyMissing(
                  sourceWorkerPath,
                  literal,
                  sourceRel
                )
              ),
            onSourceSpelling: (emitPath) =>
              run.warn(
                'ImportScriptsCompiledSource',
                EMITTED_WORKER_PATH,
                messages.compiledSourceSpelling(
                  EMITTED_WORKER_PATH,
                  'importScripts',
                  literal,
                  emitPath
                )
              )
          })

          // Imported classic scripts may chain further importScripts calls;
          // those still resolve against the worker URL, not the file's own.
          if (copied != null) {
            next.push({name: distRel, content: copied})
            run.workerScope.add(distRel)
          }

          // wasm-bindgen --target no-modules pairs X.js with X_bg.wasm via a
          // computed fetch, so copy the sibling through when it exists.
          if (
            plan.kind !== 'missing' &&
            !run.withheld.has(distRel) &&
            sourceRel.endsWith('.js')
          ) {
            run.copySibling(
              path.join(
                run.manifestDir,
                sourceRel.replace(/\.js$/, '_bg.wasm')
              ),
              distRel.replace(/\.js$/, '_bg.wasm')
            )
          }
        }
      }

      pending = next
    }
  }

  // A worker started from a plain string is asked for beside the page, and
  // the build moved the page, so the file ships where the page now asks.
  private tracePageWorkers(run: TraceRun, only?: Set<string>) {
    const seen = run.seen.workers
    const missed = new Set<string>()
    let pages:
      | {loaders: Map<string, string[]>; sources: Map<string, string>}
      | undefined

    // Where a page script runs: each page that loads it, and the path an
    // author kept for a page the build serves there too.
    const addressesOf = (assetName: string): WorkerScope[] => {
      pages ??= {
        loaders: run.pagesLoadingScripts(),
        sources: new Map(
          [
            ...run.once('surfacePages', () =>
              this.surfacePageOutputs(run.manifestDir)
            )
          ].map(([sourceRel, output]) => [output, sourceRel])
        )
      }

      const callers =
        run.callerAddresses(assetName, pages.loaders, pages.sources, null) ?? []

      return callers.flatMap((caller) => [
        caller,
        ...[...run.servedPages]
          .filter(([, output]) => output === caller.dist)
          .map(([authored]) => ({dist: authored, source: authored}))
      ])
    }

    const read = (
      assetName: string,
      content: string,
      scope: WorkerScope
    ): PendingWorkerScan => ({
      assetName,
      starts: extractWorkerStarts(content),
      imports: workerImportPathsOf(content),
      callers: [scope],
      scope
    })

    // Ships one file a worker start or an importScripts call names. `scope`
    // is the worker the file runs in, left out when the file is the worker.
    const ship = (
      assetName: string,
      call: string,
      literal: string,
      base: WorkerScope,
      loadsAs: TracedLoad,
      scope?: WorkerScope
    ): PendingWorkerScan | undefined => {
      const distRel = resolveExtensionPath(literal, base.dist)
      const beside = resolveExtensionPath(literal, base.source)
      if (!distRel || !beside || seen.has(distRel)) return undefined

      seen.add(distRel)

      const sourceRel =
        [beside, `public/${beside}`].find((rel) =>
          isFile(path.join(run.manifestDir, rel))
        ) ?? beside
      const plan = run.plan({sourceRel, distRel, loadsAs})
      const runsIn = scope ?? {dist: plan.emitPath, source: sourceRel}
      const page = /\.html?$/i.test(base.dist) ? base.dist : undefined

      const copied = run.apply(plan, {
        context: 'worker',
        onMissing: () => {
          // One absent file is one warning, however many pages ask for it.
          if (missed.has(sourceRel) || !/\.[a-zA-Z0-9]{1,8}$/.test(distRel)) {
            return
          }

          missed.add(sourceRel)

          // The output holds the file at the path the source layout gives.
          if (beside !== distRel && run.hasAsset(beside)) {
            run.warn(
              'PageWorkerFileNotBesidePage',
              assetName,
              messages.workerFileNotBesideCaller(
                assetName,
                call,
                literal,
                distRel,
                beside,
                page
              )
            )

            return
          }

          run.warn(
            'PageWorkerFileMissing',
            assetName,
            messages.workerFileMissing(
              run.authoredName(assetName, literal),
              call,
              literal,
              distRel,
              this.missingFileHint(run, sourceRel).expectedPath,
              page
            )
          )
        },
        onWithheld: run.sayNotShipped(assetName, literal, distRel),
        onSourceSpelling: (emitPath) =>
          run.warn(
            'PageWorkerCompiledSource',
            assetName,
            messages.compiledSourceSpelling(assetName, call, literal, emitPath)
          )
      })

      // A compiled file is read in the next round, once its output exists.
      if (plan.kind === 'compile') {
        run.pageWorkerScopes.set(plan.emitPath, runsIn)
      }

      return copied == null ? undefined : read(distRel, copied, runsIn)
    }

    let pending: PendingWorkerScan[] = []

    for (const asset of run.jsAssets(only)) {
      // A script in a web page starts a worker against the site, and a
      // service worker has no constructor to start one with.
      if (
        asset.name === EMITTED_WORKER_PATH ||
        asset.name.startsWith('content_scripts/') ||
        asset.name.startsWith('scripts/') ||
        isPackageFileShippedAsBytes(asset)
      ) {
        continue
      }

      const scope = run.pageWorkerScopes.get(asset.name)
      const starts = run.scan(asset, 'workers', extractWorkerStarts)
      const imports = scope
        ? run.scan(asset, 'workerImports', workerImportPathsOf)
        : []
      if (starts.length === 0 && imports.length === 0) continue

      pending.push({
        assetName: asset.name,
        starts,
        imports,
        callers: scope ? [scope] : addressesOf(asset.name),
        scope
      })
    }

    for (let depth = 0; depth < MAX_TRACE_DEPTH && pending.length; depth++) {
      const next: PendingWorkerScan[] = []

      for (const {assetName, starts, imports, callers, scope} of pending) {
        for (const {literal, call, loadsAs} of starts) {
          for (const caller of callers) {
            const found = ship(assetName, call, literal, caller, loadsAs)

            if (found) next.push(found)
          }
        }

        // An imported file chains further calls, and those still resolve
        // against the worker URL, not the file's own.
        for (const literal of scope ? imports : []) {
          const found = ship(
            assetName,
            'importScripts()',
            literal,
            scope as WorkerScope,
            'classic',
            scope
          )

          if (found) next.push(found)
        }
      }

      pending = next
    }
  }

  // `?url` ships one file under a hashed name. A module among them asks the
  // browser for what it imports beside that copy, so those files ship there too.
  private shipUrlModuleImports(run: TraceRun) {
    const context = String(run.compiler.options.context || run.manifestDir)
    const queue = run.compilation
      .getAssets()
      .filter((asset) => /\.m?js$/i.test(asset.name) && sourceFilenameOf(asset))
      .map((asset) => ({
        name: unixify(asset.name),
        file: path.resolve(context, withoutQuery(sourceFilenameOf(asset))),
        text: asset.source.source().toString()
      }))

    // Two files of one name and the same bytes ship as one asset, which names
    // one of them only. The other has imports of its own to ship or refuse.
    for (const file of shippedAsItIs(run.compilation)) {
      if (queue.some((entry) => entry.file === file)) continue

      const twin = queue.find(
        (entry) =>
          path.basename(entry.file) === path.basename(file) &&
          sameFileBytes(entry.file, file)
      )

      if (twin) queue.push({...twin, file})
    }

    const shippedFrom = new Map(queue.map((entry) => [entry.name, entry.file]))

    for (let entry = queue.shift(); entry; entry = queue.shift()) {
      const folder = path.posix.dirname(entry.name)
      const unshipped: messages.UnshippedImport[] = []
      const taken: messages.TakenImport[] = []

      // Only an import the module cannot load without: one made in a call is
      // a fallback the page may never take, as a threaded core's worker has.
      for (const literal of new Set(
        extractStaticImportLiterals(entry.text, {calls: false})
      )) {
        if (literal.startsWith('/')) continue

        const name = path.posix.join(folder, literal)
        const file = path.resolve(path.dirname(entry.file), literal)

        if (shippedFrom.get(name) === file) continue

        if (name.startsWith('../')) {
          unshipped.push({literal, aboveRoot: true})

          continue
        }

        const bytes = readFileOrUndefined(file)

        if (!bytes) {
          unshipped.push({literal, notOnDisk: file})

          continue
        }

        // A name another file already has is not ours to replace, and with
        // other bytes there this module would run that file in place of its own.
        if (run.hasAsset(name)) {
          if (!sameBytes(run, name, file)) {
            taken.push({literal, name, by: shippedFrom.get(name)})
          }

          continue
        }

        shippedFrom.set(name, file)
        run.emit(name, new sources.RawSource(bytes))
        run.watch(file)

        if (/\.m?js$/i.test(name)) {
          queue.push({name, file, text: bytes.toString('utf8')})
        }
      }

      const module = path.basename(entry.file)

      if (unshipped.length > 0) {
        run.warn(
          'UrlModuleShippedWithoutImports',
          entry.name,
          messages.urlModuleImportsNotShipped(entry.name, module, unshipped)
        )
      }

      if (taken.length > 0) {
        run.fail(
          'UrlModuleImportNameTaken',
          entry.name,
          messages.urlModuleImportNameTaken(
            entry.name,
            module,
            entry.file,
            taken
          )
        )
      }
    }
  }

  // fetch() reads bytes, so a fetched file is data whatever its extension and
  // is always copied as-is.
  private traceFetchedFiles(run: TraceRun, only?: Set<string>) {
    const {compilation, manifestDir} = run
    const seen = run.seen.fetched

    // fetch() resolves against the PAGE URL, and pages get relocated in dist,
    // so the entry's source dir approximates the author's lost relative base.
    const entrySourceDirs = run.entrySourceDirs

    // Content scripts (and injected scripts/ helpers) run inside web pages,
    // where a relative fetch() resolves against the WEBSITE, untraceable.
    const jsAssets = run
      .jsAssets(only)
      .filter(
        (asset) =>
          !asset.name.startsWith('content_scripts/') &&
          !asset.name.startsWith('scripts/') &&
          !isPackageFileShippedAsBytes(asset)
      )

    for (const asset of jsAssets) {
      for (const literal of run.scan(
        asset,
        'fetched',
        extractFetchedFileLiterals
      )) {
        // Runtime resolution base is the asset's own URL directory: page
        // scripts sit beside their page in dist, workers fetch off the worker URL.
        const distRel = resolveExtensionPath(
          literal,
          ownAddressOf(run, asset.name)
        )
        if (!distRel || seen.has(distRel)) continue

        seen.add(distRel)

        if (compilation.getAsset(distRel)) continue
        // public/ files land at the output root via the special-folders
        // pipeline.
        if (fs.existsSync(path.join(manifestDir, 'public', distRel))) continue

        const fsRel = fetchLiteralToFsPath(literal)
        const rootRel = resolveExtensionPath(literal, '')
        const entryDir = entrySourceDirs.get(asset.name.replace(/\.js$/i, ''))
        const candidates = [
          // Source layout already mirrors the emitted layout.
          path.join(manifestDir, distRel),
          // Author-relative to the (relocated) page's source dir.
          entryDir && fsRel && !fsRel.startsWith('/')
            ? path.resolve(entryDir, fsRel)
            : null,
          // Author-relative to the extension root (Chrome clamps ../ at the
          // origin root, so this matches real resolution for root pages).
          rootRel ? path.join(manifestDir, rootRel) : null
        ].filter((candidate): candidate is string => Boolean(candidate))

        const abs = candidates.find(
          (candidate) =>
            !path.relative(manifestDir, candidate).startsWith('..') &&
            isFile(candidate)
        )

        // Only extensioned paths warn: a bare "/v1/users"-style literal is far
        // likelier an API route than a file the author expected in the package.
        const missing =
          /\.[a-zA-Z0-9]{1,8}$/.test(distRel) && !SERVER_ENDPOINT.test(distRel)
            ? () =>
                run.warn(
                  'RuntimeFetchedFileMissing',
                  asset.name,
                  messages.fetchedFileDependencyMissing(
                    run.authoredName(asset.name, literal),
                    literal,
                    distRel
                  )
                )
            : undefined

        if (abs) {
          run.shipCopy(
            abs,
            distRel,
            missing ?? run.sayNotShipped(asset.name, literal, distRel)
          )

          continue
        }

        if (missing) run.miss(distRel, missing)
      }
    }
  }

  // The page each manifest surface names, by the path the author wrote it
  // at, to the path the page pipeline emits it under.
  // The hint names where the file would resolve from, relative to the
  // project, and says so when it already exists outside the manifest folder.
  private missingFileHint(
    run: TraceRun,
    distRel: string
  ): {expectedPath: string; foundOutside?: string} {
    const projectPath =
      (run.compilation.options?.context as string | undefined) ??
      run.manifestDir
    const expectedPath =
      unixify(
        path.relative(projectPath, path.join(run.manifestDir, distRel))
      ) || distRel
    const outside = path.join(projectPath, distRel)
    const foundOutside =
      path.relative(run.manifestDir, outside).startsWith('..') &&
      fs.existsSync(outside)
        ? unixify(path.relative(projectPath, outside))
        : undefined

    return {expectedPath, foundOutside}
  }

  // A path a page script sets is read against the page, so the folder that
  // counts is the one the page was written in, not the one its script is in.
  private sourceDirOf(run: TraceRun, base: string): string | undefined {
    const pageDirs = run.once('pageSourceDirs', () => {
      const dirs = new Map<string, string>()

      for (const [sourceRel, output] of run.once('surfacePages', () =>
        this.surfacePageOutputs(run.manifestDir)
      )) {
        dirs.set(output, path.join(run.manifestDir, path.dirname(sourceRel)))
      }

      return dirs
    })

    return (
      pageDirs.get(base) ??
      run.entrySourceDirs.get(base.replace(/\.(?:js|html)$/i, ''))
    )
  }

  private surfacePageOutputs(manifestDir: string): Map<string, string> {
    const outputs = new Map<string, string>()

    try {
      const pages = getResolvedManifestFieldsData({
        manifestPath: this.manifestPath,
        browser: this.browser
      }).html as Record<string, string | undefined>

      for (const [feature, source] of Object.entries(pages)) {
        if (!source) continue

        const sourceRel = unixify(path.relative(manifestDir, source))
        if (sourceRel.startsWith('..')) continue

        outputs.set(sourceRel, `${feature}.html`)
      }
    } catch {
      // A manifest the fields reader rejects has no surface pages to copy.
    }

    return outputs
  }

  // Every page the build compiles away from the path its author wrote, with
  // each compiled page that source feeds. The background page is not one.
  private relocatedPagesOf(run: TraceRun): Map<string, string[]> {
    return run.once('relocatedPages', () =>
      this.relocatedPageOutputs(run.manifestDir)
    )
  }

  private relocatedPageOutputs(manifestDir: string): Map<string, string[]> {
    const relocated = new Map<string, string[]>()

    try {
      const pages = getResolvedManifestFieldsData({
        manifestPath: this.manifestPath,
        browser: this.browser
      }).html as Record<string, string | undefined>

      for (const [feature, source] of Object.entries(pages)) {
        if (!source || feature === 'background/index') continue

        const authored = unixify(path.relative(manifestDir, source))
        const output = `${feature}.html`
        if (authored.startsWith('..') || authored === output) continue

        relocated.set(authored, [...(relocated.get(authored) ?? []), output])
      }
    } catch {
      // A manifest the fields reader rejects moves no page.
    }

    return relocated
  }

  // Every page the pages/ folder compiles under a name other than the path
  // its author wrote, such as pages/x/index.html built as pages/x.html.
  private folderPageOutputs(run: TraceRun): Map<string, string> {
    const outputs = new Map<string, string>()

    try {
      const pages =
        getSpecialFoldersDataForProjectRoot(
          (run.compiler.options?.context as string | undefined) ||
            run.manifestDir,
          undefined,
          run.compiler.options?.mode as CompileMode | undefined
        ).pages ?? {}

      for (const [feature, source] of Object.entries(pages)) {
        if (typeof source !== 'string') continue

        const projectRoot =
          (run.compiler.options?.context as string | undefined) ||
          run.manifestDir
        const beside = unixify(path.relative(run.manifestDir, source))
        // The folder sits beside package.json, above a manifest kept in src/.
        const authored = beside.startsWith('..')
          ? unixify(path.relative(projectRoot, source))
          : beside
        const output = `${feature}.html`
        if (authored.startsWith('..') || authored === output) continue

        outputs.set(authored, output)
      }
    } catch {
      // A folder that cannot be read has no page to serve.
    }

    return outputs
  }

  // A script that holds the path a page was written at compares it with
  // sender.url or location, so the page has to open at that same path.
  private keepAuthoredPagePaths(run: TraceRun, only?: Set<string>) {
    const relocated = this.relocatedPagesOf(run)
    if (relocated.size === 0) return

    for (const asset of run.jsAssets(only)) {
      const text = run.textOf(asset)
      const mentioned = [...relocated.keys()].filter((authored) =>
        text.includes(authored)
      )
      if (mentioned.length === 0) continue

      const literals = run.scan(asset, 'paths', pathLiteralsOf)

      for (const authored of mentioned) {
        const literal = literals.find((value) => namesPagePath(value, authored))
        if (!literal) continue

        const outputs = relocated.get(authored) ?? []
        if (!servePageAtAuthoredPath(run, authored, outputs)) continue

        // Read once per session: a dev rebuild keeps the page the same way.
        const mentionedIn =
          this.namingSources.get(literal) ??
          run.sourceNaming(literal) ??
          asset.name

        this.namingSources.set(literal, mentionedIn)

        for (const output of outputs) {
          if (!run.hasAsset(output)) continue

          keepPagePath(run.compilation, {output, authored, mentionedIn})
        }
      }
    }
  }

  // A kept page asks from the folder its author wrote it in, so a relative
  // fetch in its scripts reads the layout of the source folder.
  private traceKeptPageFetches(run: TraceRun, only?: Set<string>) {
    if (run.servedPages.size === 0) return

    const pages = run.pagesLoadingScripts()
    const seen = run.seen.fetched

    for (const asset of run.jsAssets(only)) {
      const bases = (pages.get(asset.name) ?? []).filter((page) =>
        run.servedPages.has(page)
      )
      if (bases.length === 0) continue

      for (const literal of run.scan(
        asset,
        'fetched',
        extractFetchedFileLiterals
      )) {
        for (const base of bases) {
          const distRel = resolveExtensionPath(literal, base)
          if (!distRel || seen.has(distRel)) continue

          seen.add(distRel)

          if (run.hasAsset(distRel)) continue
          if (isFile(path.join(run.manifestDir, 'public', distRel))) continue

          const abs = path.join(run.manifestDir, distRel)

          if (isFile(abs)) {
            run.shipCopy(
              abs,
              distRel,
              run.sayNotShipped(asset.name, literal, distRel)
            )
          }
        }
      }
    }
  }

  // The root paths web_accessible_resources files ship at: a sibling folder
  // file the WAR step emits later in the compilation is not missing.
  private webAccessibleOutputs(run: TraceRun): Set<string> {
    const outputs = new Set<string>()
    const declared = this.manifestOf(run)?.web_accessible_resources
    if (!Array.isArray(declared)) return outputs

    const projectPath = run.compilation.options?.context as string | undefined

    for (const entry of declared) {
      const resources =
        typeof entry === 'string'
          ? [entry]
          : Array.isArray(entry?.resources)
            ? entry.resources
            : []

      for (const resource of resources) {
        if (typeof resource !== 'string') continue

        const file = declaredResourceSource(
          this.manifestPath,
          projectPath,
          resource
        )
        if (file) outputs.add(file.output)
      }
    }

    return outputs
  }

  private traceGetURLFiles(
    run: TraceRun,
    only?: Set<string>,
    served?: BuiltPageLinks[]
  ) {
    const manifest = this.manifestOf(run)
    const declaredSurfaces = manifestDeclaredSourcePaths(manifest)
    // A WebKit build emits no page for a key its filter drops unless a script
    // opens it, so a literal the entry scan missed names a missing file.
    const droppedPages = new Map(
      isWebkitBasedBrowser(String(this.browser))
        ? webkitDroppedSurfacePages(
            manifest as Record<string, unknown> | undefined
          ).map((page) => [page.path, page] as const)
        : []
    )
    const surfacePages = run.once('surfacePages', () =>
      this.surfacePageOutputs(run.manifestDir)
    )
    const relocatedPages = this.relocatedPagesOf(run)
    const folderPages = run.once('folderPages', () =>
      this.folderPageOutputs(run)
    )
    let shippedByWar: Set<string> | undefined
    const seen = run.seen.getURL
    // One source may feed two manifest keys, and each built page is its own.
    const pageSources = new Map([
      ...[...relocatedPages].flatMap(([sourceRel, outputs]) =>
        outputs.map((output) => [output, sourceRel] as const)
      ),
      ...[...surfacePages].map(
        ([sourceRel, output]) => [output, sourceRel] as const
      )
    ])
    const relocatedSurfaceRefs: Array<{
      assetName: string
      literal: string
      distRel: string
    }> = []

    type Ref = {
      literal: string
      baseRel: string
      isStaticImport?: boolean
      isRuntimeSurface?: boolean
      // Set when the browser asks beside the caller: where the file must
      // sit, the places its author may have kept it, and a silent miss.
      distRel?: string | null
      sourceRels?: Array<string | null>
      quiet?: boolean
      // The file sits at another path than the one asked for, so a page is
      // told from a declared one by where its author wrote it.
      moved?: boolean
      // A plain string names the file: a miss says nothing, a served copy
      // answers a link to a compiled page, and a guess says it guessed.
      named?: boolean
      serves?: boolean
      guessed?: boolean
    }
    let loaders: Map<string, string[]> | undefined

    const surfaceRefs = (
      {literal, reads}: SurfaceReference,
      item: {assetName: string; copied?: boolean}
    ): Ref[] => {
      const atRoot: Ref = {literal, baseRel: '', isRuntimeSurface: true}
      const moved = (bare?: boolean): Ref => ({
        ...atRoot,
        // Gecko runs background.scripts, never the worker, and its page
        // sits at the root, so the worker file's paths are read from there.
        baseRel:
          item.copied ||
          (item.assetName === EMITTED_WORKER_PATH &&
            isGeckoBasedBrowser(String(this.browser)))
            ? ''
            : movedPageSourceBase(
                run,
                pageSources,
                item.assetName,
                literal,
                bare
              )
      })
      const address = item.copied
        ? 'unknown'
        : surfaceAddress(reads, String(this.browser))

      if (reads !== 'image' && address === 'root') {
        // A file kept beside the page still ships when the root has none.
        const rootRel = resolveExtensionPath(literal, '')
        const atRootExists =
          rootRel != null &&
          (declaredSurfaces.has(rootRel) ||
            run.hasAsset(rootRel) ||
            isFile(path.join(run.manifestDir, rootRel)) ||
            isFile(path.join(run.manifestDir, 'public', rootRel)))

        return [atRootExists ? atRoot : moved()]
      }

      if (reads === 'page') return [moved(address === 'own')]

      if (address === 'root' || literal.trim().startsWith('/')) return [moved()]

      loaders ??= run.pagesLoadingScripts()
      const callers = run.callerAddresses(
        item.assetName,
        loaders,
        pageSources,
        manifest?.background?.service_worker
      )
      if (reads !== 'image' || !callers) return [moved()]

      const rootRel = resolveExtensionPath(literal, '')
      const beside = callers.map((caller, index) => ({
        ...atRoot,
        distRel: resolveExtensionPath(literal, caller.dist),
        sourceRels: [
          resolveExtensionPath(literal, caller.source),
          rootRel,
          rootRel && `public/${rootRel}`
        ],
        // One absent file is one warning, however many pages ask for it.
        quiet: index > 0
      }))

      return address === 'own' ? beside : [...beside, {...atRoot, quiet: true}]
    }

    // getURL literals resolve against the extension ROOT regardless of context,
    // so, unlike relative fetch(), content scripts are traceable here.
    type PendingScan =
      | {
          kind: 'js'
          content: string
          assetName: string
          copied?: boolean
          asset?: ScannedAsset
          // Where the copy was written, when it ships at another path, and
          // the page that loads it.
          sourceBase?: string
          page?: WorkerScope
        }
      | {
          kind: 'html'
          content: string
          baseRel: string
          sourceBase?: string
          // A compiled page, read for the pages it links to and no more.
          links?: boolean
        }
      | {
          kind: 'css'
          content: string
          baseRel: string
          sourceBase?: string
          injected?: string
        }

    const climbingSaid = new Set<string>()
    let pending: PendingScan[] = served ?? [
      ...run.jsAssets(only).map((asset) => ({
        kind: 'js' as const,
        content: run.textOf(asset),
        assetName: asset.name,
        asset
      })),
      // A sheet an injection call ships names fonts and images too. Firefox
      // reads them from where the sheet sits, so they are followed from there.
      ...run.takeInjectedSheets().map((sheet) => ({
        kind: 'css' as const,
        injected: sheet.baseRel,
        ...sheet
      })),
      // A link in a compiled page is asked for beside that page, once.
      ...(only ? [] : this.builtPageLinks(run, pageSources, folderPages)),
      // The bundler leaves an address spelled with the extension's id as
      // written, so the file it names is shipped from here.
      ...extensionIdAddressedSheets(run)
    ]

    // A copy written away from its source asks beside the copy for what its
    // author kept beside the source.
    const besideCopy = (
      literal: string,
      baseRel: string,
      sourceBase?: string
    ): Partial<Ref> =>
      sourceBase && sourceBase !== baseRel
        ? {
            distRel: resolveExtensionPath(literal, baseRel),
            sourceRels: [resolveExtensionPath(literal, sourceBase)],
            moved: true
          }
        : {}

    // Copied files chain: a getURL'd classic script can call getURL again or
    // import() a module, and a copied HTML page has subresources. Compiled
    // files chain through the next round instead, once their output exists.
    for (let depth = 0; depth < MAX_TRACE_DEPTH && pending.length; depth++) {
      const next: PendingScan[] = []

      for (const item of pending) {
        const refs: Ref[] =
          item.kind === 'js'
            ? [
                ...(item.asset
                  ? run.scan(item.asset, 'getURL', extractGetURLLiterals)
                  : extractGetURLLiterals(item.content)
                ).map((literal) => ({
                  literal,
                  baseRel: ''
                })),
                // Runtime-set surfaces (setPopup, setIcon) are not manifest
                // refs, and each browser reads their path from its own place.
                ...(item.asset
                  ? run.scan(
                      item.asset,
                      'surfaces',
                      extractRuntimeSurfaceReferences
                    )
                  : extractRuntimeSurfaceReferences(item.content)
                ).flatMap((ref) => surfaceRefs(ref, item)),
                // Only files WE copied verbatim: emitted bundles had their
                // imports resolved by the bundler already.
                ...(item.copied
                  ? extractStaticImportLiterals(item.content).map(
                      (literal) => ({
                        literal,
                        baseRel: item.assetName,
                        isStaticImport: true,
                        ...besideCopy(literal, item.assetName, item.sourceBase)
                      })
                    )
                  : []),
                ...this.stringNamedRefs(run, item, {
                  declared: (rel) =>
                    declaredSurfaces.has(rel) || folderPages.has(rel),
                  callers: (assetName) => {
                    loaders ??= run.pagesLoadingScripts()

                    return run.callerAddresses(
                      assetName,
                      loaders,
                      pageSources,
                      manifest?.background?.service_worker
                    )
                  }
                })
              ]
            : item.kind === 'html' && item.links
              ? [
                  ...[
                    ...extractInlineImportLiterals(item.content),
                    ...extractScriptCompiledSheetLiterals(item.content)
                  ].map((literal) => ({
                    literal,
                    baseRel: item.baseRel,
                    ...besideCopy(literal, item.baseRel, item.sourceBase)
                  })),
                  ...extractPageLinkLiterals(item.content).flatMap(
                    (literal) => {
                      const sourceRel = resolveExtensionPath(
                        literal,
                        item.sourceBase ?? item.baseRel
                      )

                      // A page the build compiles is served, any other is copied.
                      if (
                        !sourceRel ||
                        !(
                          declaredSurfaces.has(sourceRel) ||
                          folderPages.has(sourceRel) ||
                          run.stringNamedSource(sourceRel, true)
                        )
                      ) {
                        return []
                      }

                      return [
                        {
                          literal,
                          baseRel: item.baseRel,
                          distRel: resolveExtensionPath(literal, item.baseRel),
                          sourceRels: [sourceRel],
                          moved: true,
                          named: true,
                          serves: true
                        }
                      ]
                    }
                  ),
                  // A link to a file that is no page is asked for beside the
                  // page as well, and the file ships there as written.
                  ...extractFileLinkLiterals(item.content).flatMap(
                    (literal) => {
                      const sourceRel = resolveExtensionPath(
                        literal,
                        item.sourceBase ?? item.baseRel
                      )

                      if (!sourceRel || !run.stringNamedSource(sourceRel)) {
                        return []
                      }

                      return [
                        {
                          literal,
                          baseRel: item.baseRel,
                          distRel: resolveExtensionPath(literal, item.baseRel),
                          sourceRels: [sourceRel],
                          moved: true,
                          named: true
                        }
                      ]
                    }
                  )
                ]
              : (item.kind === 'html'
                  ? [
                      ...new Set([
                        ...extractHtmlSubresourceLiterals(item.content),
                        ...extractPageLinkLiterals(item.content)
                      ])
                    ]
                  : extractCssSubresourceLiterals(item.content)
                ).map((literal) => ({
                  literal,
                  baseRel: item.baseRel,
                  ...besideCopy(literal, item.baseRel, item.sourceBase)
                }))

        const assetName = item.kind === 'js' ? item.assetName : item.baseRel

        for (const {
          literal,
          baseRel,
          isStaticImport,
          isRuntimeSurface,
          distRel: besideCaller,
          sourceRels,
          quiet,
          moved,
          named,
          serves,
          guessed
        } of refs) {
          const distRel =
            besideCaller === undefined
              ? resolveExtensionPath(literal, baseRel)
              : besideCaller
          if (!distRel) continue

          // A target climbing out of the extension root stays as written and
          // is said once, whether or not a file sits there, confirming none.
          if (
            item.kind === 'css' &&
            item.injected &&
            climbsOutOfSheetRoot(literal, baseRel)
          ) {
            const said = `${baseRel}\n${literal}`

            if (!climbingSaid.has(said)) {
              climbingSaid.add(said)
              run.sayNotShipped(assetName, literal, distRel)()
            }

            continue
          }

          // The visited page fetches what an injected sheet names, so the
          // manifest step hears of each file. An @import is not fetched.
          if (
            item.kind === 'css' &&
            item.injected &&
            !/\.css$/i.test(distRel)
          ) {
            noteInjectedSheetTarget(run.compilation, item.injected, distRel)
          }

          const sourceRel =
            sourceRels?.find(
              (rel) => rel && isFile(path.join(run.manifestDir, rel))
            ) ||
            sourceRels?.[0] ||
            distRel

          if (isRuntimeSurface && baseRel && item.kind === 'js') {
            relocatedSurfaceRefs.push({
              assetName: item.assetName,
              literal,
              distRel
            })
          }

          if (seen.has(distRel)) continue

          seen.add(distRel)

          const droppedOwner = droppedPages.get(distRel)

          if (droppedOwner) {
            // A page a script opens keeps compiling; only its key goes.
            if (item.kind === 'js' && !run.hasAsset(distRel)) {
              run.warn(
                'WebkitDroppedPageOpened',
                assetName,
                messages.webkitDroppedPageOpened(
                  assetName,
                  literal,
                  droppedOwner,
                  String(this.browser)
                )
              )
            }

            continue
          }

          // Manifest-declared page and background surfaces are compiled and
          // relocated by the main pipeline, copying their raw sources would
          // ship duplicates. A page is also served where the literal asks for
          // it: its compiled markup names its script and sheet from the root.
          const pageRel = moved ? sourceRel : distRel

          if (declaredSurfaces.has(pageRel)) {
            const output = surfacePages.get(pageRel)

            // A bare string that spells the page is the kept-path step's.
            if (!named || serves) {
              servePageAtAuthoredPath(
                run,
                distRel,
                relocatedPages.get(pageRel) ?? (output ? [output] : [])
              )
            }

            continue
          }

          // A pages/ folder page is compiled too. Its source copied as
          // written would ship a second page that loads uncompiled scripts.
          const folderPage = folderPages.get(pageRel)

          if (folderPage && run.hasAsset(folderPage)) {
            if (!named || serves) {
              servePageAtAuthoredPath(run, distRel, [folderPage])
            }

            continue
          }

          // getURL paths are root-anchored, so source and dist paths match.
          const plan = run.plan({sourceRel, distRel, loadsAs: 'by-shape'})
          // Warn only for extensioned getURL misses found in JS: HTML
          // misses are the page author's problem, extensionless args
          // often origin math.
          const missSpeaks =
            item.kind === 'js' && /\.[a-zA-Z0-9]{1,8}$/.test(distRel)

          // A page copied as written is compiled by nobody, so a script or
          // sheet it loads beside itself is checked here or nowhere.
          const copiedPageLoads =
            item.kind === 'html' &&
            !item.links &&
            !literal.startsWith('/') &&
            /\.(?:m?js|css)$/i.test(distRel)

          const sayMissing = () => {
            const {expectedPath, foundOutside} = this.missingFileHint(
              run,
              sourceRel
            )

            if (copiedPageLoads) {
              run.warn(
                'CopiedPageFileMissing',
                assetName,
                messages.copiedPageFileMissing(
                  item.sourceBase ?? assetName,
                  literal,
                  expectedPath,
                  foundOutside
                )
              )

              return
            }

            // A surface is a reference like a page's own, so strict
            // references fail the build over it the same way.
            const fails =
              !isStaticImport &&
              Boolean(isRuntimeSurface) &&
              process.env.EXTENSION_STRICT_REFS === 'true'

            run[fails ? 'fail' : 'warn'](
              isStaticImport
                ? 'RuntimeStaticImportFileMissing'
                : isRuntimeSurface
                  ? 'RuntimeSetSurfaceFileMissing'
                  : 'RuntimeGetURLFileMissing',
              assetName,
              isStaticImport
                ? messages.staticImportDependencyMissing(
                    assetName,
                    literal,
                    expectedPath,
                    foundOutside
                  )
                : isRuntimeSurface
                  ? messages.runtimeSetSurfaceDependencyMissing(
                      run.authoredName(assetName, literal),
                      literal,
                      expectedPath,
                      foundOutside
                    )
                  : messages.getURLDependencyMissing(
                      run.authoredName(assetName, literal),
                      literal,
                      expectedPath,
                      foundOutside
                    )
            )
          }

          const copied = run.apply(plan, {
            context: item.kind === 'js' ? 'getURL' : 'html',
            onMissing: () => {
              if (quiet || named) return

              shippedByWar ??= this.webAccessibleOutputs(run)
              if (shippedByWar.has(distRel)) return

              if (missSpeaks || copiedPageLoads) sayMissing()
            },
            // A withheld file is said where a miss stays quiet, since the
            // file is there and the author cannot tell why it did not ship.
            onWithheld: () => {
              if (quiet) return

              if (missSpeaks && !named) sayMissing()
              else run.sayNotShipped(assetName, literal, distRel)()
            },
            onSourceSpelling: (emitPath) =>
              run.warn(
                'RuntimeGetURLCompiledSource',
                assetName,
                messages.compiledSourceSpelling(
                  assetName,
                  item.kind === 'html'
                    ? 'an HTML src/href attribute'
                    : 'chrome.runtime.getURL()',
                  literal,
                  emitPath
                )
              )
          })

          // No page that runs the markup is known, so the root is a guess.
          if (guessed && plan.kind === 'copy' && run.hasAsset(distRel)) {
            run.warn(
              'MarkupStringFileAddressGuessed',
              assetName,
              messages.markupStringFileAddressGuessed(
                assetName,
                literal,
                distRel
              )
            )
          }

          if (copied == null) continue

          const sourceBase = sourceRel === distRel ? undefined : sourceRel

          if (/\.(?:js|mjs)$/i.test(distRel)) {
            next.push({
              kind: 'js',
              content: copied,
              assetName: distRel,
              copied: true,
              sourceBase,
              page:
                item.kind === 'html'
                  ? {
                      dist: item.baseRel,
                      source: item.sourceBase ?? item.baseRel
                    }
                  : item.kind === 'js'
                    ? item.page
                    : undefined
            })
          } else if (/\.html?$/i.test(distRel)) {
            next.push({
              kind: 'html',
              content: copied,
              baseRel: distRel,
              sourceBase
            })
          } else if (/\.(?:css|less)$/i.test(distRel)) {
            // A sheet copied as written still asks for its fonts and images,
            // and one an injected sheet imports lands on the same page.
            next.push({
              kind: 'css',
              content: copied,
              baseRel: distRel,
              sourceBase,
              injected: item.kind === 'css' ? item.injected : undefined
            })
          }
        }
      }

      pending = next
    }

    for (const ref of relocatedSurfaceRefs) {
      const target = declaredSurfaces.has(ref.distRel)
        ? surfacePages.get(ref.distRel) || ref.distRel
        : ref.distRel

      if (!run.hasAsset(target)) continue

      // The page moved, the query and fragment it was opened with did not.
      rewriteStringLiteral(
        run.compilation,
        ref.assetName,
        ref.literal,
        `/${target}${ref.literal.match(/[?#].*$/)?.[0] ?? ''}`
      )

      run.forgetText(ref.assetName)
    }
  }

  // A page served at a second address asks beside that address for what
  // it links to, and a page such a link serves has links of its own.
  private traceServedPageLinks(run: TraceRun) {
    for (let depth = 0; depth < MAX_TRACE_DEPTH; depth++) {
      const pages = this.servedPageLinks(run)
      if (pages.length === 0) return

      this.traceGetURLFiles(run, undefined, pages)
    }
  }

  private servedPageLinks(run: TraceRun): BuiltPageLinks[] {
    const pages: BuiltPageLinks[] = []
    const written = new Map<string, string>()

    for (const [authored, output] of [
      ...run.once('surfacePages', () =>
        this.surfacePageOutputs(run.manifestDir)
      ),
      ...run.once('folderPages', () => this.folderPageOutputs(run))
    ]) {
      written.set(output, authored)
    }

    for (const [authored, outputs] of this.relocatedPagesOf(run)) {
      for (const output of outputs) written.set(output, authored)
    }

    for (const [address, output] of run.servedPages) {
      if (run.followedPages.has(address)) continue

      run.followedPages.add(address)

      const asset = run.compilation.getAsset(address)
      const source = written.get(output)
      if (!asset || !source) continue

      const content = withoutHtmlComments(asset.source.source().toString())
      if (!hasFollowedMarkup(content)) continue

      pages.push({
        kind: 'html',
        content,
        baseRel: address,
        sourceBase: source,
        links: true
      })
    }

    return pages
  }

  // The pages a compiled page links to, read from its markup as shipped.
  // The link is asked for beside the page, which the build may have moved.
  private builtPageLinks(
    run: TraceRun,
    pageSources: Map<string, string>,
    folderPages: Map<string, string>
  ): BuiltPageLinks[] {
    const pages: BuiltPageLinks[] = []
    const folderSources = new Map(
      [...folderPages].map(([authored, output]) => [output, authored])
    )

    for (const asset of run.compilation.getAssets()) {
      if (!/\.html?$/i.test(asset.name)) continue

      const page = unixify(asset.name)
      const source =
        pageSources.get(page) ??
        folderSources.get(page) ??
        (isFile(path.join(run.manifestDir, page)) ? page : undefined)
      if (!source) continue

      const content = withoutHtmlComments(asset.source.source().toString())

      this.noteAttributeNamedPages(run, page, source, content)

      // A base element moves what every link of the page means.
      if (!hasFollowedMarkup(content)) continue

      pages.push({
        kind: 'html',
        content,
        baseRel: page,
        sourceBase: source,
        links: true
      })
    }

    return pages
  }

  // An attribute of the author's own that holds the path of a page beside
  // this one is a link only a script knows, so the build can name it at most.
  private noteAttributeNamedPages(
    run: TraceRun,
    page: string,
    source: string,
    content: string
  ) {
    for (const match of content.matchAll(ATTRIBUTE_NAMED_PAGE_RE)) {
      const [, attribute, , value] = match
      if (LINK_ATTRIBUTES.has(attribute.toLowerCase())) continue

      const sourceRel = path.posix.normalize(
        path.posix.join(path.posix.dirname(source), value)
      )
      const target = resolveExtensionPath(value, page)

      if (
        !target ||
        sourceRel.startsWith('..') ||
        !isFile(path.join(run.manifestDir, sourceRel))
      ) {
        continue
      }

      run.attributeNamedPages.set(`${page}\0${target}`, {
        page,
        attribute,
        value,
        target,
        sourceRel
      })
    }
  }

  // The files a script names in a plain string: a page spelled as a path,
  // and what a piece of markup in a string asks for through src or href.
  private stringNamedRefs(
    run: TraceRun,
    item: {
      assetName: string
      content: string
      copied?: boolean
      asset?: ScannedAsset
      page?: WorkerScope
    },
    ask: {
      declared: (sourceRel: string) => boolean
      callers: (assetName: string) => WorkerScope[] | undefined
    }
  ): StringNamedRef[] {
    if (item.asset && isPackageFileShippedAsBytes(item.asset)) return []

    const {asset} = item
    const pagePaths = asset
      ? run.scan(asset, 'pagePaths', extractPagePathLiterals)
      : extractPagePathLiterals(item.content)
    const markupPaths = asset
      ? run.scan(asset, 'markupPaths', extractMarkupAttributePaths)
      : extractMarkupAttributePaths(item.content)
    // A script in a web page resolves a relative path against the site.
    const inWebPage =
      item.assetName.startsWith('content_scripts/') ||
      item.assetName.startsWith('scripts/')
    const pageNames = inWebPage
      ? []
      : asset
        ? run.scan(asset, 'pageNames', extractPageNameLiterals)
        : extractPageNameLiterals(item.content)

    if (
      pagePaths.length === 0 &&
      markupPaths.length === 0 &&
      pageNames.length === 0
    ) {
      return []
    }

    const refs: StringNamedRef[] = []
    // The pages that run the script. A worker shows no markup itself.
    const pages = inWebPage
      ? []
      : item.copied
        ? item.page
          ? [item.page]
          : []
        : (ask.callers(item.assetName) ?? []).filter(
            (caller) => !/\.m?js$/i.test(caller.dist)
          )

    const add = (
      literal: string,
      baseRel: string,
      distRel: string | null,
      sourceRel: string | null,
      more: {serves?: boolean; guessed?: boolean} = {}
    ) => {
      if (!distRel || !sourceRel) return false

      // A page the build compiles is served to a link and never copied.
      if (
        ask.declared(sourceRel)
          ? !more.serves
          : !run.stringNamedSource(sourceRel)
      ) {
        return false
      }

      refs.push({
        literal,
        baseRel,
        distRel,
        sourceRels: [sourceRel],
        moved: true,
        named: true,
        ...more
      })

      return true
    }

    if (pagePaths.length > 0) {
      // A path a call already reads is shipped by the trace of that call.
      const called = new Set(
        [
          ...(asset
            ? run.scan(asset, 'getURL', extractGetURLLiterals)
            : extractGetURLLiterals(item.content)),
          ...(asset
            ? run.scan(asset, 'surfaces', extractRuntimeSurfaceReferences)
            : extractRuntimeSurfaceReferences(item.content)
          ).map((ref) => ref.literal)
        ].map((literal) => literal.split(/[?#]/)[0])
      )

      for (const literal of pagePaths) {
        if (called.has(literal)) continue

        const reference = toRuntimePathReference(literal)
        if (!reference?.folder || reference.file) continue

        const rootRel = `${reference.folder}/${reference.namePrefix}`

        add(literal, '', rootRel, rootRel)

        for (const page of literal.startsWith('/') ? [] : pages) {
          const sourceRel = resolveExtensionPath(literal, page.source)

          if (sourceRel !== rootRel) {
            add(
              literal,
              page.dist,
              resolveExtensionPath(literal, page.dist),
              sourceRel
            )
          }
        }
      }
    }

    // A name kept in a constant and opened by a helper of the project
    // proves no call. Held beside the manifest, it is a page of the extension.
    for (const literal of pageNames) add(literal, '', literal, literal)

    for (const literal of inWebPage ? [] : markupPaths) {
      const rooted = literal.startsWith('/')

      for (const page of rooted ? [{dist: '', source: ''}] : pages) {
        const distRel = resolveExtensionPath(literal, page.dist)

        // The file sits beside the page as written, or where it is asked for.
        if (
          !add(
            literal,
            page.dist,
            distRel,
            resolveExtensionPath(literal, page.source),
            {serves: true}
          )
        ) {
          add(literal, page.dist, distRel, distRel, {serves: true})
        }
      }

      if (rooted || pages.length > 0) continue

      const rootRel = resolveExtensionPath(literal, '')

      add(literal, '', rootRel, rootRel, {guessed: true})
    }

    return refs
  }

  // A path kept as a plain string and handed on to fetch or setIcon proves
  // no call, yet it names a file the extension reads, so the file ships.
  private traceNamedFiles(run: TraceRun, only?: Set<string>) {
    const {manifestDir} = run
    const seen = run.seen.named
    const pages = run.pagesLoadingScripts()

    for (const asset of run.jsAssets(only)) {
      // A script in a web page resolves a relative path against the site,
      // so only the root of the extension is a place it can mean.
      const inWebPage =
        asset.name.startsWith('content_scripts/') ||
        asset.name.startsWith('scripts/')
      const loaders = pages.get(asset.name)
      const bases = inWebPage
        ? []
        : (loaders ?? [ownAddressOf(run, asset.name)])
      // The build hash is a string of every dev entry, so the whole list is
      // new on each build. The paths in it and what they prove are not.
      const literals = run.scan(asset, 'namedPaths', (text) => {
        const placedByCall = new Set(
          extractRuntimeSurfaceReferences(text).map((ref) => ref.literal)
        )

        return run.scan(asset, 'paths', pathLiteralsOf).filter((literal) => {
          const file = toRuntimePathReference(literal)?.file
          if (file === undefined || !isShippableNamedFile(file)) return false

          // A bare name handed to a call the tracer reads is placed by
          // that call, which knows where the browser asks for it.
          return file.includes('/') || !placedByCall.has(literal)
        })
      })
      const forms = run.scan(asset, 'forms', (text) =>
        provenReferenceForms(
          text,
          run.scan(asset, 'paths', pathLiteralsOf),
          run
            .scan(asset, 'surfaces', extractRuntimeSurfaceReferences)
            .map((ref) => ({
              literal: ref.literal,
              form: surfaceAddress(ref.reads, String(this.browser))
            }))
        )
      )
      // Where a script reads from is known for the background and for a
      // script its pages name, unless a base element moves what a path means.
      const ownAddressKnown = loaders
        ? !loaders.some((page) => run.hasBaseElement(page))
        : asset.name === EMITTED_WORKER_PATH ||
          asset.name === EMITTED_BACKGROUND_SCRIPTS_PATH

      for (const literal of literals) {
        const file = toRuntimePathReference(literal)?.file
        if (!file) continue

        const form = inWebPage ? undefined : forms.get(literal)
        const targets =
          form === 'own' && ownAddressKnown
            ? []
            : [{distRel: file, sources: [path.join(manifestDir, file)]}]

        for (const base of form === 'root' ? [] : bases) {
          const distRel = resolveExtensionPath(literal, base)
          if (!distRel) continue

          // A page the build moved asks from its new folder for a file the
          // author placed next to the old one.
          const entryDir = this.sourceDirOf(run, base)

          targets.push({
            distRel,
            sources: [
              path.join(manifestDir, distRel),
              ...(entryDir && !literal.startsWith('/')
                ? [path.resolve(entryDir, spelledPath(literal) ?? literal)]
                : [])
            ]
          })
        }

        for (const {distRel, sources: candidates} of targets) {
          if (seen.has(distRel)) continue
          if (run.hasAsset(distRel)) continue
          if (isFile(path.join(manifestDir, 'public', distRel))) continue

          const abs = candidates.find(
            (candidate) =>
              !path.relative(manifestDir, candidate).startsWith('..') &&
              isFile(candidate) &&
              !run.isNamedModule(candidate)
          )
          if (!abs) continue

          seen.add(distRel)
          run.shipCopy(
            abs,
            distRel,
            run.sayNotShipped(asset.name, literal, distRel)
          )
        }
      }
    }
  }

  // A path a script finishes at runtime, as 'img/notif_' + kind + '.png',
  // names every asset that starts that way, so each ships where it is read.
  private tracePrefixNamedFiles(run: TraceRun, only?: Set<string>) {
    const {manifestDir} = run
    const seen = run.seen.named
    const pages = run.pagesLoadingScripts()

    for (const asset of run.jsAssets(only)) {
      const inWebPage =
        asset.name.startsWith('content_scripts/') ||
        asset.name.startsWith('scripts/')
      const bases = inWebPage
        ? []
        : (pages.get(asset.name) ?? [ownAddressOf(run, asset.name)])
      // A prefix a markup string holds is cut out of a longer string, so
      // the walk over whole strings never meets it.
      const inMarkup = inWebPage
        ? []
        : run.scan(asset, 'markupPrefixes', extractMarkupAttributePrefixes)
      const literals = run.scan(asset, 'namedPrefixes', () =>
        [
          ...new Set([
            ...run.scan(asset, 'paths', pathLiteralsOf),
            ...inMarkup.map((prefix) => prefix.literal)
          ])
        ].filter((literal) => {
          const reference = toRuntimePathReference(literal)

          return Boolean(reference && !reference.file && reference.folder)
        })
      )
      // A prefix only ever handed to getURL is read from the root alone.
      const fromRoot = run.scan(asset, 'rootPrefixes', (text) =>
        pathsEveryMentionFollows(text, literals, OPENS_GET_URL)
      )

      // Set as an element's address in a page whose own address is known,
      // a prefix is read from that page alone.
      const fromPage = run.scan(asset, 'pagePrefixes', (text) => {
        const set = new Set(
          pathsEveryMentionFollows(text, literals, SETS_ELEMENT_ADDRESS)
        )
        const written = new Set(
          pathsEveryMentionFollows(text, literals, WRITES_MARKUP_ADDRESS)
        )

        return literals.filter(
          (literal) => set.has(literal) || written.has(literal)
        )
      })
      const loaders = pages.get(asset.name)
      const pageAddressKnown =
        !inWebPage &&
        Boolean(loaders?.length) &&
        !loaders?.some((page) => run.hasBaseElement(page))

      const ship = (abs: string, distRel: string, literal: string) => {
        if (seen.has(distRel) || run.hasAsset(distRel)) return
        if (isFile(path.join(manifestDir, 'public', distRel))) return
        if (!isFile(abs) || run.isNamedModule(abs)) return

        seen.add(distRel)
        run.shipCopy(
          abs,
          distRel,
          run.sayNotShipped(asset.name, literal, distRel)
        )
      }

      for (const literal of literals) {
        const reference = toRuntimePathReference(literal)
        if (!reference || reference.file) continue

        const foldersToo = inMarkup.some(
          (prefix) => prefix.literal === literal && prefix.foldersToo
        )
        const names = assetFilesNamedBy(manifestDir, reference, {foldersToo})
        // A prefix that takes in this many files is left to the warning.
        if (names.length > MAX_PREFIX_NAMED_FILES) continue

        const pageAlone =
          pageAddressKnown &&
          fromPage.includes(literal) &&
          !literal.startsWith('/')

        for (const name of pageAlone ? [] : names) {
          const rootRel = `${reference.folder}/${name}`

          ship(path.join(manifestDir, rootRel), rootRel, literal)
        }

        if (fromRoot.includes(literal) || literal.startsWith('/')) continue

        // A page or worker the build moved asks from its new folder, for
        // files kept at the root or beside where its source sits.
        for (const base of bases) {
          const besideBase = resolveExtensionPath(`${reference.folder}/-`, base)
          if (!besideBase) continue

          const folderRel = path.posix.dirname(besideBase)
          const entryDir = this.sourceDirOf(run, base)
          const besideSource = entryDir
            ? path.relative(
                manifestDir,
                path.resolve(entryDir, reference.folder)
              )
            : ''
          const nearby =
            besideSource && !besideSource.startsWith('..')
              ? assetFilesNamedBy(
                  manifestDir,
                  {
                    folder: unixify(besideSource),
                    namePrefix: reference.namePrefix
                  },
                  {foldersToo}
                )
              : []

          if (nearby.length > MAX_PREFIX_NAMED_FILES) continue

          for (const name of nearby) {
            ship(
              path.join(manifestDir, besideSource, name),
              `${folderRel}/${name}`,
              literal
            )
          }

          // A script kept in a folder of its own never read the root's
          // files by a relative path, so the move owes it no copy of them.
          if (
            entryDir &&
            path.resolve(entryDir) !== path.resolve(manifestDir)
          ) {
            // Chromium asks beside the worker, where the author kept none,
            // so the call fails in the source too and the fix is theirs.
            if (
              base === EMITTED_WORKER_PATH &&
              nearby.length === 0 &&
              names.length > 0 &&
              !isGeckoBasedBrowser(String(this.browser))
            ) {
              run.warn(
                'WorkerRelativePathMissesRootFiles',
                asset.name,
                messages.workerRelativePathMissesRootFiles(
                  asset.name,
                  literal,
                  unixify(path.relative(manifestDir, entryDir)),
                  reference.folder
                )
              )
            }

            continue
          }

          for (const name of names) {
            ship(
              path.join(manifestDir, reference.folder, name),
              `${folderRel}/${name}`,
              literal
            )
          }
        }
      }
    }
  }

  // Prebuilt webpack bundles are finished output, so their numeric chunks are
  // copied as-is.
  private traceWebpackChunkSiblings(run: TraceRun, only?: Set<string>) {
    const {manifestDir, entrySourceDirs} = run

    for (const asset of run.jsAssets(only)) {
      if (!run.scan(asset, 'chunkRuntime', hasWebpackChunkLoadingRuntime)) {
        continue
      }

      // Prebuilt webpack bundles address lazy chunks by NUMERIC id via
      // publicPath concat, so literal tracing is blind; copy numeric siblings.
      const assetDirRel = path.posix.dirname(unixify(asset.name))
      const sourceDirs = new Set<string>()
      const entryDir = entrySourceDirs.get(asset.name.replace(/\.js$/i, ''))
      if (entryDir) sourceDirs.add(entryDir)

      // Copied-verbatim assets keep their source-relative path in dist.
      sourceDirs.add(path.dirname(path.join(manifestDir, asset.name)))

      for (const sourceDir of sourceDirs) {
        if (path.relative(manifestDir, sourceDir).startsWith('..')) continue

        let siblings: string[]

        try {
          siblings = fs.readdirSync(sourceDir)
        } catch {
          continue
        }

        for (const file of siblings) {
          if (!/^\d+\.(?:js|css)(?:\.map)?$/.test(file)) continue

          const abs = path.join(sourceDir, file)
          // publicPath is "" (page-relative) in some prebuilt bundles and
          // "/" (root-anchored) in others, emit at both resolutions.
          run.copySibling(abs, file)

          if (assetDirRel && assetDirRel !== '.') {
            run.copySibling(abs, `${assetDirRel}/${file}`)
          }
        }
      }
    }
  }

  private traceInjectedFilePayloads(run: TraceRun, only?: Set<string>) {
    const seen = run.seen.injected

    const inject = (assetName: string, literal: string) => {
      const distRel = resolveExtensionPath(literal, '')
      if (!distRel || seen.has(distRel)) return

      seen.add(distRel)

      const plan = run.plan({
        sourceRel: distRel,
        distRel,
        loadsAs: 'classic'
      })

      run.injectedPlans.set(distRel, plan)

      const copied = run.apply(plan, {
        context: 'injected',
        onMissing: () =>
          run.warn(
            'InjectedScriptFilesMissing',
            assetName,
            messages.injectedFileDependencyMissing(
              assetName,
              literal,
              distRel,
              sourceNamedElsewhere(run.manifestDir, distRel)
            )
          ),
        // The literal spells the source of a file this build compiles, so
        // the browser would request a path that is not in the output.
        onSourceSpelling: (emitPath) =>
          run.warn(
            'InjectedScriptCompiledSource',
            assetName,
            messages.injectedCompiledSourceLiteral(assetName, literal, emitPath)
          )
      })

      run.noteInjectedSheet(distRel, copied, plan)
    }

    for (const asset of run.jsAssets(only)) {
      for (const literal of run.scan(asset, 'injected', (text) =>
        extractInjectedFileLiterals(text)
      )) {
        inject(asset.name, literal)
      }
    }

    // A path with a computed folder and a fixed file name stands for that
    // file in each folder of the project, once some script injects files.
    const injects = run
      .jsAssets()
      .some((asset) =>
        run.scan(asset, 'injects', (text) => INJECTION_CALL.test(text))
      )

    for (const asset of injects ? run.jsAssets(only) : []) {
      for (const tail of run.scan(asset, 'injectedTails', (text) =>
        extractComputedFolderFileTails(text)
      )) {
        const folders = foldersHolding(run.manifestDir, tail)
        if (folders.length > MAX_FOLDERS_OF_A_FIXED_NAME) continue

        for (const folder of folders) inject(asset.name, `${folder}/${tail}`)
      }
    }

    // A bundle keeps an imported constant as a member of its module, so
    // those paths are read from the sources, once per build.
    if (only) return

    const named = run.sourceInjectedFiles()

    for (const {literal, sourceName} of named.constants) {
      const distRel = resolveExtensionPath(literal, '')
      if (!distRel || seen.has(distRel)) continue

      seen.add(distRel)

      const plan = run.plan({sourceRel: distRel, distRel, loadsAs: 'classic'})

      run.injectedPlans.set(distRel, plan)

      // Held to what a literal is, the warning naming the source file.
      const copied = run.apply(plan, {
        context: 'injected',
        onMissing: () =>
          run.warn(
            'InjectedScriptFilesMissing',
            sourceName,
            messages.injectedFileDependencyMissing(
              sourceName,
              literal,
              distRel,
              sourceNamedElsewhere(run.manifestDir, distRel)
            )
          ),
        onSourceSpelling: (emitPath) =>
          run.warn(
            'InjectedScriptCompiledSource',
            sourceName,
            messages.injectedCompiledSourceLiteral(
              sourceName,
              literal,
              emitPath
            )
          )
      })

      run.noteInjectedSheet(distRel, copied, plan)
    }

    // A call that takes its files from a value names none, so each string
    // of its script that is a script or sheet of the project ships for it.
    for (const literal of named.open) {
      const distRel = resolveExtensionPath(literal, '')

      if (!distRel || seen.has(distRel) || !run.injectableSource(distRel)) {
        continue
      }

      seen.add(distRel)

      const plan = run.plan({sourceRel: distRel, distRel, loadsAs: 'classic'})

      run.injectedPlans.set(distRel, plan)

      const copied = run.apply(plan, QUIET_INJECTION)

      run.noteInjectedSheet(distRel, copied, plan)
    }

    if (isGeckoBasedBrowser(String(this.browser))) {
      this.shipBesideMovedPages(run)
    }
  }

  // Gecko reads the path of an injection call against the page that makes
  // it, so the file ships beside a page the build moved, as the root copy does.
  private shipBesideMovedPages(run: TraceRun) {
    const {manifestDir} = run
    const seen = new Set<string>()

    for (const found of this.pageInjectedPaths?.() ?? []) {
      const page = `${found.page}.html`
      const fromRoot = resolveExtensionPath(found.literal, '')
      const fromPage = resolveExtensionPath(found.literal, page)

      if (!fromRoot || !fromPage || fromRoot === fromPage) continue
      if (seen.has(fromPage)) continue

      seen.add(fromPage)

      const rootPlan = run.injectedPlans.get(fromRoot)
      const inPublic = path.join(manifestDir, 'public', fromRoot)
      let plan: TracedFilePlan | undefined
      let sourceRel = fromRoot

      // A public/ file is in the output before the trace plans anything.
      if (isFile(inPublic)) {
        plan = {kind: 'copy', sourcePath: inPublic, emitPath: fromPage}
        sourceRel = `public/${fromRoot}`
      } else if (rootPlan?.kind === 'copy') {
        plan = {...rootPlan, emitPath: fromPage}
      } else if (rootPlan?.kind === 'compile') {
        plan = {
          ...rootPlan,
          emitPath:
            rootPlan.emitPath === fromRoot
              ? fromPage
              : (compiledSourceEmittedPath(fromPage) ?? fromPage),
          spelledAs: undefined
        }
      } else if (!rootPlan || rootPlan.kind === 'missing') {
        // No file at the root: the one beside the page as written is what
        // Gecko read before the build moved the page.
        const folder = unixify(path.relative(manifestDir, found.sourceDir))
        const beside = folder.startsWith('..')
          ? null
          : resolveExtensionPath(found.literal, folder ? `${folder}/-` : '')

        if (!beside || beside === fromRoot || !run.injectableSource(beside)) {
          continue
        }

        sourceRel = beside
        plan = run.plan({
          sourceRel: beside,
          distRel: fromPage,
          loadsAs: 'classic'
        })
      }

      if (!plan || plan.kind === 'skip' || plan.kind === 'missing') continue
      if (run.hasAsset(plan.emitPath)) continue
      if (isFile(path.join(manifestDir, 'public', plan.emitPath))) continue

      const copied = run.apply(plan, QUIET_INJECTION)

      // The sheet reads its fonts and images from where it sits, so they
      // ship beside this copy from where the author kept them.
      if (copied && /\.css$/i.test(plan.emitPath)) {
        run.noteMovedInjectedSheet(copied, plan.emitPath, sourceRel)
      }
    }
  }
}

// A file shipped for a path no warning is owed for.
const QUIET_INJECTION: ApplyContext = {
  context: 'injected',
  onMissing: () => {},
  onSourceSpelling: () => {},
  onWithheld: () => {}
}

interface InjectedSheet {
  content: string
  baseRel: string
  // Where the sheet was written, when its copy sits somewhere else.
  sourceBase?: string
}

type ScannedAsset = {name: string; source: {source(): string | Buffer}}
type ScanListener = (assetName: string, scan: string) => void

const pathLiteralsOf = (text: string) =>
  extractPathLiterals(blankComments(text))

// A scan hands back strings cut out of the text it read, and a cut string
// holds that whole text alive, so a kept answer is written out afresh.
function detached<T>(answer: T, hash: string): {answer: T} | undefined {
  const written = JSON.stringify(answer instanceof Map ? [...answer] : answer)

  // An answer that holds the hash is true for this build only.
  if (written === undefined || (hash && written.includes(hash))) {
    return undefined
  }

  const copy = JSON.parse(written)

  return {answer: (answer instanceof Map ? new Map(copy) : copy) as T}
}

// What each scan read in each emitted script, by name and by text, held
// while builds still read that text under that name, and no emitted text.
class KeptScans {
  private readonly kept = new Map<string, Map<string, Map<string, unknown>>>()
  private readonly live = new Map<string, Set<string>>()

  read<T>(
    name: string,
    digest: string,
    what: string,
    hash: string,
    scan: () => T
  ): T {
    const texts = this.kept.get(name) ?? new Map<string, Map<string, unknown>>()
    const answers = texts.get(digest) ?? new Map<string, unknown>()

    texts.set(digest, answers)
    this.kept.set(name, texts)
    this.live.set(name, (this.live.get(name) ?? new Set()).add(digest))

    if (answers.has(what)) return answers.get(what) as T

    const answer = scan()
    const keep = detached(answer, hash)

    if (keep) answers.set(what, keep.answer)

    return answer
  }

  // What the build that just ended did not read is forgotten, so a name
  // that carries a content hash leaves with the chunk it named.
  sweep() {
    for (const [name, texts] of this.kept) {
      const read = this.live.get(name)

      if (!read) {
        this.kept.delete(name)
        continue
      }

      for (const digest of texts.keys()) {
        if (!read.has(digest)) texts.delete(digest)
      }
    }

    this.live.clear()
  }
}

// What makes two builds of a script the same text: every character but the
// build hash, and the places the hash sits at.
function stableDigest(text: string, hash: string): string {
  const digest = createHash('sha1')

  if (!hash || !text.includes(hash)) {
    return `${text.length}:${digest.update(text).digest('base64')}`
  }

  const at: number[] = []

  for (
    let index = text.indexOf(hash);
    index !== -1;
    index = text.indexOf(hash, index + hash.length)
  ) {
    at.push(index)
  }

  digest.update(text.replaceAll(hash, ''))

  return `${text.length}:${digest.digest('base64')}:${at.join()}`
}

// One tracing pass over a compilation: the dedupe sets every step shares, the
// files queued for the bundler, and the emit helpers.
// The bundler keeps only the fields it knows on a warning, so what a run
// said it left out is kept here for the step that reads the same file next.
const SAID_NOT_SHIPPED = new WeakMap<object, Set<string>>()

function noteSaidNotShipped(
  compilation: object,
  assetName: string,
  distRel: string
) {
  const said = SAID_NOT_SHIPPED.get(compilation) || new Set<string>()

  said.add(`${assetName}\n${distRel}`)
  SAID_NOT_SHIPPED.set(compilation, said)
}

export function saidNotShipped(
  compilation: object,
  assetName: string,
  distRel: string
): boolean {
  return Boolean(
    SAID_NOT_SHIPPED.get(compilation)?.has(`${assetName}\n${distRel}`)
  )
}

class TraceRun {
  readonly seen = {
    importScripts: new Set<string>(),
    injected: new Set<string>(),
    fetched: new Set<string>(),
    getURL: new Set<string>(),
    named: new Set<string>(),
    workers: new Set<string>()
  }
  // Assets that execute in the worker's scope, so importScripts literals in
  // them resolve against the worker URL.
  readonly workerScope = new Set<string>([EMITTED_WORKER_PATH])
  // Files that run in a worker a page started, each with that worker's
  // address, which is what an importScripts path in them resolves against.
  readonly pageWorkerScopes = new Map<string, WorkerScope>()
  // Each importScripts file with the script that names it, in the order
  // found, which is what the order the worker would load them in is read from.
  readonly workerImports: Array<{importer: string; file: string}> = []
  readonly entrySourceDirs: Map<string, string>
  readonly hasAsset: (name: string) => boolean
  // The compiled page each authored page path serves a copy of.
  readonly servedPages = new Map<string, string>()
  // The served addresses whose links were already read.
  readonly followedPages = new Set<string>()
  // Every name this run put in the output, for the prune after a rebuild.
  readonly written = new Set<string>()
  private readonly queue = new Map<string, CompileRequest>()
  private readonly texts = new Map<string, string>()
  private readonly digests = new Map<string, string>()
  private readonly answers = new Map<string, Map<string, unknown>>()
  private readonly read = new Map<string, unknown>()
  private scripts?: ScannedAsset[]
  // The build hash, when it is a run of hex digits no scan reads a word in.
  private readonly hash: string
  // Files the `exclude` config leaves out of this build. A literal that names
  // one is dead code on this browser, so the trace ships nothing for it.
  private readonly excluded: ReadonlySet<string>
  private namedModules?: Set<string>
  private injectedSheets: InjectedSheet[] = []
  // How each root path an injection names ships, by that path.
  readonly injectedPlans = new Map<string, TracedFilePlan>()
  private chunkEntries?: Map<string, Set<string>>
  private readonly builtSheets = new Set<string>()
  private readonly licensedDirs = new Set<string>()
  // The output paths of files the code names and the build may not copy.
  readonly withheld = new Set<string>()
  private readonly projectRoots: string[]

  constructor(
    readonly compilation: Compilation,
    readonly compiler: Compiler,
    readonly manifestDir: string,
    private readonly kept?: KeptScans,
    private readonly onScan?: ScanListener
  ) {
    const hash = kept ? String(compilation.hash || '') : ''

    this.hash = /^[\da-f]{8,}$/i.test(hash) ? hash : ''
    this.entrySourceDirs = collectEntrySourceDirs(compiler)
    this.hasAsset = (name) => Boolean(compilation.getAsset(name))
    this.excluded = excludedFiles(
      (compiler.options.context as string | undefined) || manifestDir
    )

    this.projectRoots = [
      (compiler.options.context as string | undefined) || manifestDir,
      manifestDir
    ]
  }

  // The one guard every traced file passes before it is read: a private
  // name, a place outside the project or a link to either never ships.
  private readonly mayShip = (abs: string) =>
    sourceFileMayShip(abs, this.projectRoots)

  // Nothing is emitted for the path, and the build says so once.
  private withhold(distRel: string, say: () => void) {
    if (this.withheld.has(distRel)) return

    this.withheld.add(distRel)
    say()
  }

  // For a trace that stays quiet about a miss: the file is there, so the
  // author is told why the output lacks it.
  sayNotShipped(assetName: string, literal: string, distRel: string) {
    return () => {
      noteSaidNotShipped(this.compilation, assetName, distRel)
      this.warn(
        'CodeNamedFileNotShipped',
        assetName,
        messages.codeNamedFileNotShipped(
          this.authoredName(assetName, literal),
          literal,
          distRel
        )
      )
    }
  }

  plan(opts: {
    sourceRel: string
    distRel: string
    loadsAs: TracedLoad
  }): TracedFilePlan {
    const plan = planTracedFile({
      ...opts,
      manifestDir: this.manifestDir,
      projectRoot: this.projectRoots[0],
      hasAsset: this.hasAsset,
      mayRead: this.mayShip
    })

    if (plan.kind === 'missing') {
      watchForMissingFile(this.compilation, this.manifestDir, opts.sourceRel)
    }

    return plan
  }

  // The file a plain string may ship: a web asset the project holds outside
  // the output, a dot folder, a package and pages/, which the compiler owns.
  stringNamedSource(sourceRel: string, awaited = false): string | undefined {
    const names = sourceRel.split('/')
    const name = names[names.length - 1]

    if (
      !WEB_ASSET_FILE.test(name) ||
      PROJECT_META_FILE.test(name) ||
      names[0] === 'dist' ||
      names[0] === 'public' ||
      names[0] === 'pages' ||
      names.some((part) => part.startsWith('.') || part === 'node_modules')
    ) {
      return undefined
    }

    const abs = path.join(this.manifestDir, sourceRel)
    const output = this.compilation.options?.output?.path

    if (output && !path.relative(output, abs).startsWith('..')) {
      return undefined
    }

    if (isFile(abs)) return this.isNamedModule(abs) ? undefined : abs

    // A link to a page not written yet builds again once the page is there.
    if (awaited) {
      watchForMissingFile(this.compilation, this.manifestDir, sourceRel)
    }

    return undefined
  }

  // A file that rides along with a traced one, which no code names.
  copySibling(abs: string, distRel: string) {
    if (this.hasAsset(distRel) || !isFile(abs) || !this.mayShip(abs)) return

    this.emit(
      distRel,
      new sources.RawSource(
        templateCopiedAsset(this.compilation, distRel, fs.readFileSync(abs))
      )
    )

    this.watch(abs)
  }

  // The paths injection calls name through a constant, and the strings of
  // a script whose call names none, read from every local source of the build.
  sourceInjectedFiles(): {
    constants: Array<{literal: string; sourceName: string}>
    open: string[]
  } {
    const constants: Array<{literal: string; sourceName: string}> = []
    const open: string[] = []
    const projectPath =
      (this.compiler.options?.context as string | undefined) || this.manifestDir
    let resolver: LocalImportResolver | undefined

    const resolveImport = () => {
      resolver ??= createLocalImportResolver(projectPath)

      return resolver
    }

    const others: string[] = []
    let someCallIsOpen = false

    try {
      for (const file of this.compilation.fileDependencies ?? []) {
        if (typeof file !== 'string' || !isLocalScriptSource(file)) continue

        const sourceName = unixify(path.relative(projectPath, file))
        const found = sourceInjectedFiles(file, resolveImport)

        for (const literal of found.constants) {
          constants.push({literal, sourceName})
        }

        open.push(...found.open)
        someCallIsOpen ||= found.hasOpenCall
        if (!found.hasOpenCall) others.push(file)
      }

      if (someCallIsOpen) {
        for (const file of others) open.push(...injectablePathStringsOf(file))
      }
    } catch {
      // Ignore, a source that cannot be read names nothing
    }

    return {constants, open: [...new Set(open)]}
  }

  // The project file and line that spell a string, so a build line names
  // code the author can open and not a chunk the bundler named.
  sourceNaming(literal: string): string | undefined {
    const projectPath =
      (this.compiler.options?.context as string | undefined) || this.manifestDir

    try {
      for (const file of this.compilation.fileDependencies ?? []) {
        if (typeof file !== 'string' || !isLocalScriptSource(file)) continue

        const text = readScriptText(file)
        const at = text === undefined ? -1 : text.indexOf(literal)
        if (text === undefined || at === -1) continue

        const line = text.slice(0, at).split('\n').length

        return `${unixify(path.relative(projectPath, file))}:${line}`
      }
    } catch {
      // Ignore, a source that cannot be read names nothing
    }

    return undefined
  }

  // A stylesheet an injection call copied as written, kept for the scan
  // that follows the files a copied sheet names.
  noteInjectedSheet(
    distRel: string,
    copied: string | null,
    plan: TracedFilePlan
  ) {
    if (!/\.css$/i.test(distRel) || this.withheld.has(distRel)) return

    // A public/ file ships byte for byte, and the copier has it in the
    // output before this trace runs, so the folder says whose file it is.
    if (isFile(path.join(this.manifestDir, 'public', distRel))) {
      notePublicInjectedSheet(this.compilation, distRel)
    } else if (plan.kind !== 'missing') {
      noteNamedInjectedSheet(this.compilation, plan.emitPath)

      // A sheet the bundler writes is read once it exists.
      if (plan.kind !== 'copy') this.builtSheets.add(plan.emitPath)
    }

    if (copied == null) return

    this.injectedSheets.push({content: copied, baseRel: distRel})
  }

  // A sheet copied away from its source, read for what it names from there.
  noteMovedInjectedSheet(content: string, baseRel: string, sourceBase: string) {
    this.injectedSheets.push({content, baseRel, sourceBase})
  }

  // A script or sheet of the project a guessed path may ship: never one of
  // a package, of the output, of public/ or of a dot folder.
  injectableSource(sourceRel: string): boolean {
    const names = sourceRel.split('/')

    if (
      !INJECTABLE_FILE.test(sourceRel) ||
      names[0] === 'dist' ||
      names[0] === 'public' ||
      names.some((part) => part.startsWith('.') || part === 'node_modules')
    ) {
      return false
    }

    const abs = path.join(this.manifestDir, sourceRel)
    const output = this.compilation.options?.output?.path

    if (output && !path.relative(output, abs).startsWith('..')) return false

    return isFile(abs)
  }

  takeInjectedSheets(): InjectedSheet[] {
    const sheets = this.injectedSheets
    this.injectedSheets = []

    return sheets
  }

  // The pages each emitted script is loaded by, since a relative path in a
  // script resolves against the page and not against the script.
  pagesLoadingScripts(): Map<string, string[]> {
    const pages = new Map<string, string[]>()

    for (const asset of this.compilation.getAssets()) {
      if (!/\.html?$/i.test(asset.name)) continue

      const page = unixify(asset.name)
      const markup = withoutHtmlComments(asset.source.source().toString())

      for (const match of markup.matchAll(SCRIPT_SRC)) {
        const script = resolveExtensionPath(match[2], page)
        if (!script) continue

        const loaders = pages.get(script) ?? []

        if (!loaders.includes(page)) loaders.push(page)

        pages.set(script, loaders)
      }
    }

    return pages
  }

  // Where a script runs in the output and where its author wrote it: the
  // worker, the root page of background scripts, or the pages that name it.
  callerAddresses(
    assetName: string,
    loaders: Map<string, string[]>,
    pageSources: Map<string, string>,
    workerRef: unknown
  ): Array<{dist: string; source: string}> | undefined {
    if (assetName === EMITTED_BACKGROUND_SCRIPTS_PATH) {
      return [{dist: '', source: ''}]
    }

    // A file the worker imports runs in the worker, so the browser reads
    // its relative paths from the worker's address, not the file's own.
    if (this.workerScope.has(assetName)) {
      return typeof workerRef === 'string'
        ? [
            {
              dist: EMITTED_WORKER_PATH,
              source: unixify(workerRef).replace(/^\/+/, '')
            }
          ]
        : undefined
    }

    const pages = loaders.get(assetName)

    if (!pages) {
      // A chunk import() made runs in the worker or page of each entry
      // that loads it, and the browser asks beside that, not the chunk.
      const callers = this.entriesLoading(assetName).map((entry) =>
        this.callerAddresses(entry, loaders, pageSources, workerRef)
      )

      if (!callers.length || callers.some((found) => !found)) return undefined

      return [
        ...new Map(
          callers.flatMap((found) =>
            (found ?? []).map((caller) => [caller.dist, caller] as const)
          )
        ).values()
      ]
    }

    if (pages.some((page) => this.hasBaseElement(page))) return undefined

    return pages.map((page) => {
      const entryDir = this.entrySourceDirs.get(page.replace(/\.html?$/i, ''))
      const written =
        pageSources.get(page) ??
        (entryDir
          ? unixify(
              path.join(path.relative(this.manifestDir, entryDir), 'index.html')
            )
          : page)

      return {dist: page, source: written.startsWith('..') ? page : written}
    })
  }

  // The entry scripts that reach each on-demand chunk, by emitted name.
  private entriesLoading(assetName: string): string[] {
    if (!this.chunkEntries) {
      const entries = new Map<string, Set<string>>()
      this.chunkEntries = entries

      type Group = {
        chunks?: Iterable<{files?: Iterable<string>}>
        childrenIterable?: Iterable<Group>
        getChildren?: () => Iterable<Group>
        getFiles?: () => Iterable<string>
      }
      const childrenOf = (group: Group) =>
        group.childrenIterable ?? group.getChildren?.() ?? []

      this.compilation.entrypoints?.forEach?.((entry: Group) => {
        const scripts = [...(entry.getFiles?.() ?? [])].filter((file) =>
          /\.js$/i.test(file)
        )
        const seen = new Set<Group>()

        const visit = (group: Group) => {
          if (seen.has(group)) return

          seen.add(group)

          for (const chunk of group.chunks ?? []) {
            for (const file of chunk.files ?? []) {
              if (scripts.includes(file)) continue

              const loading = entries.get(file) ?? new Set<string>()

              for (const script of scripts) loading.add(script)

              entries.set(file, loading)
            }
          }

          for (const child of childrenOf(group)) visit(child)
        }

        for (const child of childrenOf(entry)) visit(child)
      })
    }

    return [...(this.chunkEntries.get(assetName) ?? [])]
  }

  hasBaseElement(page: string): boolean {
    const asset = this.compilation.getAsset(page)

    return asset
      ? /<base\b/i.test(withoutHtmlComments(this.textOf(asset)))
      : false
  }

  // A development bundle names each module by its path, so there a string
  // that names an imported file is the bundler's own and ships nothing.
  isNamedModule(abs: string): boolean {
    if (this.compiler.options?.mode !== 'development') return false

    if (!this.namedModules) {
      this.namedModules = new Set()

      for (const module of this.compilation.modules ?? []) {
        const resource = (module as {resource?: string}).resource
        if (resource) this.namedModules.add(resource.split('?')[0])
      }
    }

    return this.namedModules.has(abs)
  }

  // Every trace reads the same emitted scripts, and each read of an asset
  // copies its text out of the bundler, so a run holds one copy per asset.
  textOf(asset: {name: string; source: {source(): string | Buffer}}): string {
    let text = this.texts.get(asset.name)

    if (text === undefined) {
      text = asset.source.source().toString()
      this.texts.set(asset.name, text)
    }

    return text
  }

  // An asset this run rewrote is read again the next time it is scanned.
  forgetText(assetName: string) {
    this.texts.delete(assetName)
    this.digests.delete(assetName)
    this.answers.delete(assetName)
    this.scripts = undefined
  }

  // What a scan read in an emitted script. Each scan reads nothing but the
  // text, so a run asks once and a rebuild asks only for a changed text.
  scan<T>(asset: ScannedAsset, what: string, read: (text: string) => T): T {
    let answers = this.answers.get(asset.name)

    if (!answers) {
      answers = new Map()
      this.answers.set(asset.name, answers)
    }

    if (answers.has(what)) return answers.get(what) as T

    const text = this.textOf(asset)

    const scan = () => {
      this.onScan?.(asset.name, what)

      return read(text)
    }

    let answer: T

    if (this.kept) {
      let digest = this.digests.get(asset.name)

      if (digest === undefined) {
        digest = stableDigest(text, this.hash)
        this.digests.set(asset.name, digest)
      }

      answer = this.kept.read(asset.name, digest, what, this.hash, scan)
    } else {
      answer = scan()
    }

    answers.set(what, answer)

    return answer
  }

  // Read from disk once per run, whatever phase or round asks.
  once<T>(what: string, read: () => T): T {
    if (!this.read.has(what)) this.read.set(what, read())

    return this.read.get(what) as T
  }

  // Listing the assets copies each one out of the bundler, so the scripts
  // are listed again only after this run added or rewrote one.
  jsAssets(only?: Set<string>): ScannedAsset[] {
    this.scripts ??= this.compilation
      .getAssets()
      .filter((asset) => /\.js$/i.test(asset.name))

    return only
      ? this.scripts.filter((asset) => only.has(asset.name))
      : this.scripts
  }

  // Another step shipped scripts since the list was last read.
  rereadScripts(): ScannedAsset[] {
    this.scripts = undefined

    return this.jsAssets()
  }

  emit(name: string, source: sources.Source, info?: Record<string, unknown>) {
    this.compilation.emitAsset(name, source, info)
    this.written.add(name)

    if (/\.js$/i.test(name)) this.scripts = undefined
  }

  // Copies return their text so the caller can keep scanning it. Compiles are
  // queued and return null: their output is scanned in the next round.
  apply(plan: TracedFilePlan, ctx: ApplyContext): string | null {
    if (
      (plan.kind === 'copy' || plan.kind === 'compile') &&
      isExcludedEntry(plan.sourcePath, this.excluded)
    ) {
      return null
    }

    if (
      (plan.kind === 'copy' || plan.kind === 'compile') &&
      !this.mayShip(plan.sourcePath)
    ) {
      this.withhold(plan.emitPath, ctx.onWithheld ?? ctx.onMissing)

      return null
    }

    switch (plan.kind) {
      case 'skip':
        if (plan.reason === 'compiled-elsewhere') {
          ctx.onSourceSpelling(plan.emitPath, plan.spelledAs)
        }

        return null
      case 'missing':
        this.miss(plan.emitPath, ctx.onMissing)

        return null
      case 'copy':
        return this.emitCopy(
          plan.sourcePath,
          plan.emitPath,
          () => {},
          ctx.context === 'importScripts' ||
            ctx.context === 'injected' ||
            ctx.context === 'worker' ||
            SCANNED_COPY.test(plan.emitPath)
        )

      case 'compile': {
        if (plan.spelledAs) ctx.onSourceSpelling(plan.emitPath, plan.spelledAs)

        // First request for an output path wins, so a file reached through
        // two literals (its source and its emitted spelling) compiles once.
        if (!this.queue.has(plan.emitPath)) {
          this.queue.set(plan.emitPath, {
            sourcePath: plan.sourcePath,
            emitPath: plan.emitPath,
            format: plan.format,
            context: ctx.context
          })
        }

        if (ctx.context === 'importScripts') this.workerScope.add(plan.emitPath)

        this.watch(plan.sourcePath)

        return null
      }
    }
  }

  // A copy no scan reads on stays bytes: decoding an image as text is the
  // slowest thing a copy does.
  shipCopy(abs: string, distRel: string, onWithheld: () => void) {
    this.emitCopy(abs, distRel, onWithheld, false)
  }

  emitCopy(
    abs: string,
    distRel: string,
    onWithheld: () => void,
    read = true
  ): string {
    if (isExcludedEntry(abs, this.excluded)) return ''

    // The manifest the browser reads is the built one at the root. The
    // source file names sources, so it is no copy for a page folder.
    if (abs === path.join(this.manifestDir, 'manifest.json')) return ''

    if (!this.mayShip(abs)) {
      this.withhold(distRel, onWithheld)

      return ''
    }

    const buffer = fs.readFileSync(abs)
    this.emit(
      distRel,
      new sources.RawSource(
        templateCopiedAsset(this.compilation, distRel, buffer)
      ),
      // Read by the duplicate check, so two copies of one file the build
      // made are never blamed on the author.
      {[TRACED_COPY_SOURCE]: abs}
    )

    this.watch(abs)

    if (FONT_FILE.test(distRel)) this.emitLicensesBeside(abs, distRel)

    if (/\.html?$/i.test(distRel)) {
      this.emitPartialFiles(abs, distRel, buffer.toString())
    }

    return read ? buffer.toString() : ''
  }

  // Markup with no document of its own is put into the page that loads it,
  // so a file it names is asked for from where that page stands.
  private emitPartialFiles(abs: string, distRel: string, text: string) {
    if (/<!doctype|<html[\s>]/i.test(text)) return

    const sourceRel = unixify(path.relative(this.manifestDir, abs))
    if (sourceRel.startsWith('..') || !distRel.endsWith(sourceRel)) return

    const base = distRel.slice(0, distRel.length - sourceRel.length)

    for (const match of withoutHtmlComments(text).matchAll(
      PARTIAL_FILE_REF_RE
    )) {
      const ref = match[2].trim().split(/[?#]/)[0]
      if (!ref || /^(?:[a-z][\w+.-]*:|\/)|[{}<>]/i.test(ref)) continue
      if (!isShippableNamedFile(ref)) continue

      const rootRel = path.posix.normalize(ref)
      if (rootRel.startsWith('..')) continue

      const target = base + rootRel
      const source = path.join(this.manifestDir, rootRel)
      if (this.compilation.getAsset(target) || !isFile(source)) continue
      if (isFile(path.join(this.manifestDir, 'public', target))) continue

      this.emitCopy(
        source,
        target,
        this.sayNotShipped(distRel, ref, target),
        false
      )
    }
  }

  // A font's license ties redistribution to its notice, and no code names
  // that file, so it ships with a font copied from the folder that holds it.
  private emitLicensesBeside(fontAbs: string, fontDistRel: string) {
    const sourceDir = path.dirname(fontAbs)
    const distDir = path.posix.dirname(unixify(fontDistRel))

    // The notice at the root of the project is the extension's own.
    if (distDir === '.' || path.relative(this.manifestDir, sourceDir) === '') {
      return
    }

    const key = `${sourceDir}\n${distDir}`
    if (this.licensedDirs.has(key)) return

    this.licensedDirs.add(key)

    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(sourceDir, {withFileTypes: true})
    } catch {
      return
    }

    for (const entry of entries) {
      if (!entry.isFile() || !LICENSE_FILE.test(entry.name)) continue

      const abs = path.join(sourceDir, entry.name)
      const distRel = `${distDir}/${entry.name}`

      if (
        this.hasAsset(distRel) ||
        isExcludedEntry(abs, this.excluded) ||
        !this.mayShip(abs)
      ) {
        continue
      }

      this.emit(
        distRel,
        new sources.RawSource(
          templateCopiedAsset(this.compilation, distRel, fs.readFileSync(abs))
        )
      )

      this.watch(abs)
    }
  }

  // A compile queued in a later round can write the very file a path names,
  // so a miss waits for the last round and speaks only if still absent.
  private readonly misses: Array<{emitPath: string; say: () => void}> = []

  miss(emitPath: string, say: () => void) {
    this.misses.push({emitPath, say})
  }

  sayMisses() {
    for (const miss of this.misses.splice(0)) {
      if (!this.hasAsset(miss.emitPath)) miss.say()
    }
  }

  // A file shipped under a content hash is renamed once the output is final,
  // so a report about one waits and is said with the name on disk.
  readonly heldReports: HeldReport[] = []
  readonly attributeNamedPages = new Map<
    string,
    {
      page: string
      attribute: string
      value: string
      target: string
      sourceRel: string
    }
  >()

  // An emitted script is a name the build chose. When one project source in
  // it holds the string, the report names that file, which the author can open.
  authoredName(assetName: string, literal: string): string {
    const graph = this.compilation as unknown as EmittedCompilation
    const projectPath =
      (this.compiler.options?.context as string | undefined) || this.manifestDir
    const holders = new Set<string>()

    try {
      for (const outer of (this.compilation.modules ??
        []) as Iterable<EmittedModule>) {
        if (!emittedFilesOf(graph, outer)?.includes(assetName)) continue

        for (const module of outer.modules ? [...outer.modules] : [outer]) {
          const resource = scannableSourcePath(module.resource)
          if (!resource || holders.has(resource)) continue

          if (
            readProjectSource(resource, this.compilation)?.includes(literal)
          ) {
            holders.add(resource)
          }
        }
      }
    } catch {
      return assetName
    }

    if (holders.size !== 1) return assetName

    const [holder] = holders

    return unixify(path.relative(projectPath, holder))
  }

  warn(name: string, file: string, message: string) {
    this.say('warnings', name, file, message)
  }

  fail(name: string, file: string, message: string) {
    this.say('errors', name, file, message)
  }

  private say(
    to: HeldReport['to'],
    name: string,
    file: string,
    message: string
  ) {
    const source = sourceFilenameOf(this.compilation.getAsset(file))

    if (source) {
      this.heldReports.push({to, name, file, message, source})

      return
    }

    this.compilation[to].push(this.report(name, file, message))
  }

  sayHeldReports() {
    // Asked last, so a page another rule shipped in the end is not named.
    for (const named of this.attributeNamedPages.values()) {
      if (this.compilation.getAsset(named.target)) continue
      if (isFile(path.join(this.manifestDir, 'public', named.target))) continue

      this.compilation.warnings.push(
        this.report(
          'AttributeNamedPageNotShipped',
          named.page,
          messages.attributeNamedPageNotShipped(named)
        )
      )
    }

    this.attributeNamedPages.clear()

    const assets = this.compilation.getAssets()

    for (const held of this.heldReports.splice(0)) {
      const now = this.compilation.getAsset(held.file)
        ? []
        : assets.filter((asset) => sourceFilenameOf(asset) === held.source)
      const file = now.length === 1 ? now[0].name : held.file

      this.compilation[held.to].push(
        this.report(held.name, file, held.message.split(held.file).join(file))
      )
    }
  }

  private report(name: string, file: string, message: string) {
    const report = new WebpackError(message) as Error & {
      file?: string
      name?: string
    }
    report.name = name
    report.file = file

    return report
  }

  watch(abs: string) {
    try {
      this.compilation.fileDependencies.add(abs)
    } catch {
      // Ignore, watch registration is best-effort
    }
  }

  // Runs the queued sources through the bundler and returns the JS assets
  // that appeared, so the caller can scan them for further runtime loads.
  async flushCompiles(): Promise<string[]> {
    const requests = [...this.queue.values()]
    this.queue.clear()
    const emitted = await compileRuntimeLoadedFiles(
      this.compilation,
      this.compiler,
      requests
    )

    this.scripts = undefined
    for (const name of emitted) this.written.add(name)

    // The visited page fetches the assets a compiled injected sheet names,
    // as it does for a copied one, so the manifest step hears of them too.
    for (const sheet of this.builtSheets) {
      const asset = this.compilation.getAsset(sheet)
      if (!asset) continue

      for (const literal of extractCssSubresourceLiterals(
        asset.source.source().toString()
      )) {
        const target = resolveExtensionPath(literal, sheet)

        if (target && !/\.css$/i.test(target) && this.hasAsset(target)) {
          noteInjectedSheetTarget(this.compilation, sheet, target)
        }
      }
    }

    this.builtSheets.clear()

    return emitted.filter((name) => /\.js$/i.test(name))
  }
}

// Runs planned sources through the bundler, one child per output format, and
// returns the names of the assets that appeared. The special-folders plugin
// reaches the same kind of file through root-absolute HTML and CSS refs and
// compiles them here too, so both sites ship identical output.
export async function compileRuntimeLoadedFiles(
  compilation: Compilation,
  compiler: Compiler,
  requests: CompileRequest[]
): Promise<string[]> {
  if (requests.length === 0) return []

  const before = assetNamesOf(compilation)
  // A watch session reuses a compile from here, so the two sites that
  // compile through this function follow one rule for it.
  const kept = keptChildCompilesFor(compilation)

  // One at a time and in order, the way the child compiles run.
  for (const request of requests) {
    if (keepsCompletionValue(request)) {
      keepCompletionValueOf(compilation, request.emitPath)
    }

    if (!kept) {
      await compileTracedFile({compilation, compiler}, request)
      continue
    }

    if (kept.replay(request)) continue

    const present = assetNamesOf(compilation)
    const errorsBefore = compilation.errors.length
    const warningsBefore = compilation.warnings.length
    const child = await compileTracedFile({compilation, compiler}, request)

    // A compile that said something says it again on every rebuild.
    if (
      child &&
      compilation.errors.length === errorsBefore &&
      compilation.warnings.length === warningsBefore
    ) {
      kept.keep(
        request,
        child,
        compilation
          .getAssets()
          .map((asset) => asset.name)
          .filter((name) => !present.has(name))
      )
    }
  }

  return compilation
    .getAssets()
    .map((asset) => asset.name)
    .filter((name) => !before.has(name))
}

function assetNamesOf(compilation: Compilation): Set<string> {
  return new Set(compilation.getAssets().map((asset) => asset.name))
}

// executeScript resolves with the value a classic file ends on.
function keepsCompletionValue(request: CompileRequest): boolean {
  return (
    request.format !== 'module' &&
    request.context === 'injected' &&
    /\.js$/i.test(request.emitPath)
  )
}

// Decide how a traced file ships. The browser runs a classic .js file as
// written, and copying keeps the globals side-by-side classic scripts share.
// Everything the browser cannot run as written (TypeScript, JSX, ES modules
// with imports to resolve) goes through the bundler, emitted at the path the
// runtime asks for, or at the .js spelling when the literal names a source.
export function planTracedFile(opts: {
  manifestDir: string
  // Where scripts/ sits when the manifest is kept in a folder below it.
  projectRoot?: string
  sourceRel: string
  distRel: string
  loadsAs: TracedLoad
  hasAsset: (name: string) => boolean
  // Asked before a source is opened to tell its shape. A file it refuses
  // is planned as a copy, unread, for the caller's guard to withhold.
  mayRead?: (abs: string) => boolean
}): TracedFilePlan {
  const {manifestDir, sourceRel, distRel, loadsAs, hasAsset} = opts
  const unread = (abs: string) => Boolean(opts.mayRead && !opts.mayRead(abs))

  // Already produced by the compilation (an emitted chunk or a previously
  // traced file), nothing to do.
  if (hasAsset(distRel)) {
    return {kind: 'skip', reason: 'emitted', emitPath: distRel}
  }

  // public/ files land at the output root via the special-folders pipeline.
  if (isFile(path.join(manifestDir, 'public', distRel))) {
    return {kind: 'skip', reason: 'public', emitPath: distRel}
  }

  const abs = path.join(manifestDir, sourceRel)
  const inside = !path.relative(manifestDir, abs).startsWith('..')
  const ext = path.posix.extname(distRel).toLowerCase()

  if (inside && isFile(abs)) {
    if (!SCRIPT_EXTENSIONS.has(ext) || unread(abs)) {
      return {kind: 'copy', sourcePath: abs, emitPath: distRel}
    }

    const emitted = compiledSourceEmittedPath(distRel)

    if (emitted) {
      // The main pipeline already compiled this source (a scripts/ entry):
      // its output owns the .js path, the source spelling ships nothing.
      if (hasAsset(emitted)) {
        return {
          kind: 'skip',
          reason: 'compiled-elsewhere',
          emitPath: emitted,
          spelledAs: distRel
        }
      }

      const format = formatFor(abs, loadsAs)

      if (SOURCE_ONLY_EXTENSIONS.has(ext)) {
        return {
          kind: 'compile',
          sourcePath: abs,
          emitPath: emitted,
          format,
          spelledAs: distRel
        }
      }

      return {kind: 'compile', sourcePath: abs, emitPath: distRel, format}
    }

    if (isClassicScript(abs)) {
      return {kind: 'copy', sourcePath: abs, emitPath: distRel}
    }

    return {
      kind: 'compile',
      sourcePath: abs,
      emitPath: distRel,
      format: formatFor(abs, loadsAs)
    }
  }

  // The literal names the emitted .js of a source the build compiles, the
  // same mapping the manifest pipeline applies to scripts/ files.
  if (inside && ext === '.js') {
    const sibling = findSourceSibling(abs)

    if (sibling && unread(sibling)) {
      return {kind: 'copy', sourcePath: sibling, emitPath: distRel}
    }

    if (sibling) {
      return {
        kind: 'compile',
        sourcePath: sibling,
        emitPath: distRel,
        format: formatFor(sibling, loadsAs)
      }
    }
  }

  // The literal names the emitted .css of a Sass or Less source, the way a
  // .js literal names the output of a TypeScript one.
  if (inside && ext === '.css') {
    const sibling = findStylesheetSibling(abs)

    if (sibling) {
      return {
        kind: 'compile',
        sourcePath: sibling,
        emitPath: distRel,
        format: 'classic'
      }
    }
  }

  // A scripts/ entry sits beside package.json, so a manifest kept in src/
  // has no file at this path, yet the build compiled the one above it.
  const compiled = compiledSourceEmittedPath(distRel)

  if (
    compiled &&
    hasAsset(compiled) &&
    opts.projectRoot &&
    isFile(path.join(opts.projectRoot, distRel))
  ) {
    return {
      kind: 'skip',
      reason: 'compiled-elsewhere',
      emitPath: compiled,
      spelledAs: distRel
    }
  }

  return {kind: 'missing', emitPath: distRel}
}

// A file planned as missing is watched for at each path that would have
// answered for it, so the build runs again once one of them is there.
export function watchForMissingFile(
  compilation: Compilation,
  manifestDir: string,
  sourceRel: string
): void {
  const abs = path.join(manifestDir, sourceRel)

  if (path.relative(manifestDir, abs).startsWith('..')) return

  const ext = path.extname(abs).toLowerCase()
  const base = abs.slice(0, abs.length - ext.length)
  const siblings =
    ext === '.js'
      ? SOURCE_SIBLING_EXTENSIONS
      : ext === '.css'
        ? STYLESHEET_SIBLING_EXTENSIONS
        : []

  try {
    compilation.missingDependencies.add(abs)

    for (const sibling of siblings) {
      compilation.missingDependencies.add(base + sibling)
    }
  } catch {
    // Ignore, watch registration is best-effort
  }
}

function formatFor(sourcePath: string, loadsAs: TracedLoad): TracedFormat {
  if (loadsAs === 'classic') return 'classic'

  return isClassicScript(sourcePath) ? 'classic' : 'module'
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

// Compile a traced source in a child of the main compilation, one per file,
// so it gets the same loaders and resolution as every entry. The child's
// asset lands in the parent at the path the runtime asks for.
async function compileTracedFile(
  host: CompileHost,
  request: CompileRequest
): Promise<Compilation | undefined> {
  const {compilation, compiler} = host
  const isModule = request.format === 'module'
  const keepsValue = keepsCompletionValue(request)

  const chunkLoading = isModule
    ? 'import'
    : request.context === 'importScripts' || request.context === 'worker'
      ? 'import-scripts'
      : 'jsonp'

  // A stylesheet entry emits its CSS under the entry name and a script with
  // nothing in it, which is parked on a name of its own and dropped below.
  const stylesheetScript = /\.css$/i.test(request.emitPath)
    ? `${request.emitPath}.js`
    : undefined

  const entry = new EntryPlugin(
    compiler.context,
    isModule
      ? request.sourcePath
      : `${request.sourcePath}${CLASSIC_GLOBALS_QUERY}${keepsValue ? `&${INJECTED_CLASSIC_QUERY}` : ''}`,
    {
      name: request.emitPath.replace(/\.[^./]+$/, ''),
      filename: stylesheetScript || request.emitPath,
      chunkLoading,
      ...(isModule ? {library: {type: 'module'}} : {})
    }
  )

  // The file is fetched at its emit path, so import.meta.url is that URL,
  // not the page-or-root guess the inherited define gives main entries.
  const importMetaUrl = new DefinePlugin({
    'import.meta.url': importMetaUrlForEmitPath(request.emitPath)
  })

  const child = compilation.createChildCompiler(
    `${TraceRuntimeLoadedFiles.name}:${request.format}`,
    {
      filename: '[name].js',
      module: isModule,
      // No wrapper: a lone classic file keeps its top-level declarations
      // global, which is what importScripts and injected scripts rely on.
      iife: false,
      chunkFormat: isModule ? 'module' : 'array-push',
      chunkLoading: isModule ? 'import' : 'jsonp',
      library: isModule ? {type: 'module'} : undefined,
      clean: false
    } as unknown as Parameters<Compilation['createChildCompiler']>[1],
    [
      entry,
      importMetaUrl,
      // A child takes no externals from its parent, and a require() that
      // names no module has to stay as written here as it does in an entry.
      new ExternalsPlugin(
        compiler.options.externalsType || 'var',
        compiler.options.externals || []
      )
    ]
  )

  // Applied after the inherited builtins: the module library marks the
  // entry's exports as used when it runs, which must come after provided
  // exports are known or production tree-shakes every export away.
  new rspackJavascript.EnableChunkLoadingPlugin(chunkLoading).apply(child)

  if (isModule) new rspackLibrary.EnableLibraryPlugin('module').apply(child)

  child.options.entry = {}
  child.options.optimization = {
    ...child.options.optimization,
    splitChunks: false,
    runtimeChunk: false
  }

  child.options.module = {
    ...child.options.module,
    // A runtime-loaded file is fetched by URL as one script, so it ships
    // self-contained: relative import() calls are inlined, getURL ones are
    // kept native by the loader upstream.
    parser: withEagerDynamicImports(
      child.options.module.parser as Record<string, unknown> | undefined
    ) as typeof child.options.module.parser,
    // Fast-refresh code needs the dev runtime the parent entries carry.
    rules: [
      ...(isModule ? [] : [classicGlobalsRule()]),
      ...withoutDevRefresh(child.options.module.rules as LooseRule[])
    ] as typeof child.options.module.rules
  }

  // Resolves with the child's compilation, which a watch session may keep.
  return new Promise<Compilation | undefined>((resolve) => {
    child.runAsChild((error, _entries, childCompilation) => {
      if (error) {
        const failure = new WebpackError(
          messages.runtimeLoadedFileCompileFailed(
            request.emitPath,
            error.message
          )
        ) as Error & {name?: string}
        failure.name = 'RuntimeLoadedFileCompileFailed'
        compilation.errors.push(failure)
      }

      if (childCompilation) {
        // Stats only count the parent's own diagnostics, so a broken traced
        // source has to fail the build from here.
        for (const childError of childCompilation.errors) {
          compilation.errors.push(
            nameChildDiagnostic(childError, compiler.context)
          )
        }

        for (const childWarning of childCompilation.warnings) {
          if (isIgnoredWarning(compiler, childWarning, childCompilation)) {
            continue
          }

          compilation.warnings.push(
            nameChildDiagnostic(childWarning, compiler.context)
          )
        }

        try {
          for (const dep of childCompilation.contextDependencies) {
            compilation.contextDependencies.add(dep)
          }
        } catch {
          // Ignore, watch registration is best-effort
        }

        watchWhatChildRead(compilation, childCompilation)
      }

      if (stylesheetScript && compilation.getAsset(stylesheetScript)) {
        compilation.deleteAsset(stylesheetScript)
      }

      resolve(error ? undefined : childCompilation)
    })
  })
}

// A child is handed no ignoreWarnings, so the parent's rules are asked here
// before a warning the main entries stay quiet about is passed up.
function isIgnoredWarning(
  compiler: Compiler,
  warning: Error,
  childCompilation: Compilation
): boolean {
  const rules = compiler.options.ignoreWarnings
  if (!Array.isArray(rules)) return false

  return rules.some((rule) => {
    if (typeof rule !== 'function') return false

    try {
      return rule(warning, childCompilation) === true
    } catch {
      return false
    }
  })
}

const RENDERED_GLYPH_PATTERN =
  /^\s*(?:\u001b\[[0-9;]*m)*[×⚠](?:\u001b\[[0-9;]*m)*\s+/

// The parent's stats cannot look up a child's module, so the report would
// open with a line and column only. A copy names the file in its place.
function nameChildDiagnostic<T extends Error>(
  diagnostic: T,
  projectRoot: string
): T {
  const report = diagnostic as T & {
    file?: string
    details?: string
    module?: {resource?: unknown} | null
  }
  const resource = report.module?.resource

  if (report.file || typeof resource !== 'string' || !resource) {
    return diagnostic
  }

  const relative = path
    .relative(projectRoot, resource.replace(/[?#].*$/, ''))
    .split(path.sep)
    .join('/')

  // The copy is rendered again, so the glyph the child drew comes off.
  const named = new WebpackError(
    report.message.replace(RENDERED_GLYPH_PATTERN, '').trimEnd()
  ) as Error & {file?: string; details?: string; hideStack?: boolean}
  named.name = report.name
  named.file = relative.startsWith('..') ? relative : `./${relative}`
  named.details = report.details
  named.hideStack = true

  return named as unknown as T
}

export function withEagerDynamicImports(
  parser: Record<string, unknown> | undefined
): Record<string, unknown> {
  const next: Record<string, unknown> = {...(parser || {})}

  for (const key of [
    'javascript',
    'javascript/auto',
    'javascript/esm',
    'javascript/dynamic'
  ]) {
    next[key] = {
      ...((next[key] as Record<string, unknown> | undefined) || {}),
      dynamicImportMode: 'eager'
    }
  }

  return next
}

// Marks only the classic entry itself, so the modules it imports stay private.
const CLASSIC_GLOBALS_QUERY = '?__extensionjs_traced_classic__'

function classicGlobalsRule(): LooseRule {
  return {
    resourceQuery: /[?&]__extensionjs_traced_classic__/,
    enforce: 'post',
    use: {
      loader: resolveDevelopDistFile(
        'feature-scripts-classic-traced-globals-loader'
      )
    }
  }
}

type LooseUse =
  | string
  | {loader?: string; options?: Record<string, unknown>}
  | ((...args: unknown[]) => unknown)
interface LooseRule {
  loader?: string
  use?: LooseUse | LooseUse[]
  oneOf?: LooseRule[]
  rules?: LooseRule[]
  [key: string]: unknown
}

const isRefreshLoader = (use: LooseUse) =>
  typeof use === 'function'
    ? false
    : /react-refresh/.test(
        String(typeof use === 'string' ? use : use.loader || '')
      )

export function withoutDevRefresh(rules: LooseRule[]): LooseRule[] {
  return rules
    .map((rule): LooseRule | null => {
      if (!rule || typeof rule !== 'object') return rule
      if (rule.loader && /react-refresh/.test(rule.loader)) return null

      const next: LooseRule = {...rule}
      if (Array.isArray(next.oneOf)) next.oneOf = withoutDevRefresh(next.oneOf)
      if (Array.isArray(next.rules)) next.rules = withoutDevRefresh(next.rules)

      if (next.use !== undefined) {
        const list = (Array.isArray(next.use) ? next.use : [next.use])
          .filter((use) => !isRefreshLoader(use))
          .map(withoutSwcRefresh)
        next.use = Array.isArray(next.use) ? list : list[0]
      }

      return next
    })
    .filter((rule): rule is LooseRule => rule !== null)
}

// swc's refresh transform emits $RefreshReg$ calls only the dev runtime
// defines, so the flag is turned off for the child.
function withoutSwcRefresh(use: LooseUse): LooseUse {
  if (typeof use !== 'object' || use.loader !== 'builtin:swc-loader') return use

  const jsc = use.options?.jsc as
    | {transform?: {react?: {refresh?: unknown}}}
    | undefined
  if (!jsc?.transform?.react?.refresh) return use

  return {
    ...use,
    options: {
      ...use.options,
      jsc: {
        ...jsc,
        transform: {
          ...jsc.transform,
          react: {...jsc.transform.react, refresh: false}
        }
      }
    }
  }
}

// Entry name -> directory of the entry's first filesystem import, for
// approximating where a relocated page's source files live.
function collectEntrySourceDirs(compiler: Compiler): Map<string, string> {
  const entrySourceDirs = new Map<string, string>()
  const entryOption = compiler.options.entry

  if (entryOption && typeof entryOption === 'object') {
    for (const [name, desc] of Object.entries(entryOption)) {
      const imports: unknown[] = Array.isArray(
        (desc as {import?: unknown})?.import
      )
        ? (desc as {import: unknown[]}).import
        : typeof desc === 'string'
          ? [desc]
          : []
      const fsImport = imports.find(
        (imp): imp is string =>
          typeof imp === 'string' &&
          !imp.startsWith('data:') &&
          path.isAbsolute(imp)
      )
      if (fsImport) entrySourceDirs.set(name, path.dirname(fsImport))
    }
  }

  return entrySourceDirs
}

// True when the code carries the webpack chunk-loading runtime shape (the
// ChunkLoadError literal survives minification, unlike mangled identifiers).
function hasWebpackChunkLoadingRuntime(source: string): boolean {
  return (
    /\bwebpackChunk|\bwebpackJsonp\b/.test(source) ||
    source.includes('ChunkLoadError') ||
    (source.includes('__webpack_require__') && /\.p\s*\+/.test(source))
  )
}

// The source next to a missing .js literal (injected.ts for "injected.js"),
// which the build compiles to that .js name.
function findSourceSibling(abs: string): string | undefined {
  if (!abs.endsWith('.js')) return undefined

  const base = abs.slice(0, -'.js'.length)

  return SOURCE_SIBLING_EXTENSIONS.map((ext) => base + ext).find((candidate) =>
    isFile(candidate)
  )
}

function findStylesheetSibling(abs: string): string | undefined {
  const base = abs.slice(0, -'.css'.length)

  return STYLESHEET_SIBLING_EXTENSIONS.map((ext) => base + ext).find(
    (candidate) => isFile(candidate)
  )
}

// The .js path the build emits for a compiled source literal, or null when
// the literal already names a file the browser can load as-is.
export function compiledSourceEmittedPath(distRel: string): string | null {
  const ext = path.posix.extname(distRel)
  if (!COMPILED_TO_JS_EXTENSIONS.has(ext.toLowerCase())) return null

  return `${distRel.slice(0, -ext.length)}.js`
}

function unixify(filePath: string): string {
  return filePath.replace(/\\/g, '/')
}

// Resolve a runtime URL literal the way the browser does and return the
// extension-root-relative path, or null for non-same-origin references.
// tabs.create and friends resolve a relative url against the calling page,
// which moved in dist, so read it from the page's source folder instead.
function movedPageSourceBase(
  run: TraceRun,
  pageSources: Map<string, string>,
  assetName: string,
  literal: string,
  bare?: boolean
): string {
  const written = literal.trim()

  if (bare ? written.startsWith('/') : !/^\.\.?\//.test(written)) return ''
  // Background scripts run in a page the browser makes at the root.
  if (assetName === EMITTED_BACKGROUND_SCRIPTS_PATH) return ''

  const entryName = assetName.replace(/\.js$/i, '')
  const pageSource = pageSources.get(`${entryName}.html`)
  const entryDir = run.entrySourceDirs.get(entryName)
  const entryDirRel = entryDir
    ? unixify(path.relative(run.manifestDir, entryDir))
    : undefined
  const sourceRel =
    pageSource ||
    (entryDirRel === undefined
      ? ''
      : entryDirRel
        ? `${entryDirRel}/index.js`
        : 'index.js')

  if (!sourceRel || sourceRel.startsWith('..')) return ''

  const sourceDirRel = path.posix.dirname(sourceRel)
  if (sourceDirRel === path.posix.dirname(unixify(assetName))) return ''

  return sourceRel.replace(/^\.\//, '')
}

// Serves a compiled page at the path its author wrote too. Its markup names
// its script and sheet from the root, so the copy loads the same files.
function servePageAtAuthoredPath(
  run: TraceRun,
  authored: string,
  outputs: string[]
): string | undefined {
  const served = run.servedPages.get(authored)
  if (served) return served

  const emitted = outputs.filter(
    (output) => output !== authored && run.hasAsset(output)
  )
  if (emitted.length === 0 || run.hasAsset(authored)) return undefined

  const output = pageServedAtAuthoredPath(emitted)
  const page = run.compilation.getAsset(output)
  if (!page) return undefined

  run.emit(authored, page.source)
  run.servedPages.set(authored, output)

  return output
}

function rewriteStringLiteral(
  compilation: Compilation,
  assetName: string,
  literal: string,
  replacement: string
) {
  const asset = compilation.getAsset(assetName)
  if (!asset) return

  const escaped = literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const quoted = new RegExp(`(['"\`])${escaped}\\1`, 'g')
  const content = asset.source.source().toString()
  const updated = content.replace(
    quoted,
    (_match, quote: string) => `${quote}${replacement}${quote}`
  )

  if (updated !== content) {
    compilation.updateAsset(assetName, new sources.RawSource(updated))
  }
}

export function resolveExtensionPath(
  literal: string,
  basePath: string
): string | null {
  const trimmed = literal.trim()
  if (!trimmed) return null
  if (/^[a-zA-Z][\w+.-]*:/.test(trimmed)) return null
  if (trimmed.startsWith('//')) return null

  try {
    const base = new URL(`chrome-extension://extension-js/${unixify(basePath)}`)
    const resolved = new URL(trimmed, base)
    if (resolved.hostname !== 'extension-js') return null

    const pathname = decodeURIComponent(resolved.pathname).replace(/^\/+/, '')

    return pathname || null
  } catch {
    return null
  }
}

// Source paths the manifest declares as compiled surfaces. These relocate in
// dist, so getURL tracing must not copy their raw sources through.
function manifestDeclaredSourcePaths(
  manifest: TracedManifest | undefined
): Set<string> {
  const declared = new Set<string>()
  if (!manifest) return declared

  const add = (value: unknown) => {
    if (typeof value === 'string' && value.trim()) {
      declared.add(
        withoutPageUrlSuffix(unixify(value.trim()).replace(/^\/+/, ''))
      )
    }
  }

  add(manifest.background?.service_worker)
  add(manifest.background?.page)
  for (const script of manifest.background?.scripts ?? []) add(script)
  add(manifest.action?.default_popup)
  add(manifest.browser_action?.default_popup)
  add(manifest.page_action?.default_popup)
  add(manifest.options_page)
  add(manifest.options_ui?.page)
  add(manifest.devtools_page)
  add(manifest.side_panel?.default_path)
  add(manifest.sidebar_action?.default_panel)

  for (const page of Object.values(manifest.chrome_url_overrides ?? {})) {
    add(page)
  }

  // Content-script sources are deliberately NOT here: they bundle into
  // content_scripts/content-N.js, so nothing ever emits them at their source
  // path. A page that <script src>s a shared lib the content scripts also
  // declare (a common classic-scripts layout) still needs the raw file.
  return declared
}

// Every string under a manifest key the browsers do not define, plus custom
// keys nested in background, that is spelled like a file path.
function customManifestFileReferences(
  manifest: Record<string, unknown>
): Array<{key: string; literal: string}> {
  const refs: Array<{key: string; literal: string}> = []

  const collect = (key: string, value: unknown) => {
    if (typeof value === 'string') {
      const trimmed = value.trim()

      if (/\.[a-zA-Z0-9]{1,8}$/.test(trimmed) && !/\s/.test(trimmed)) {
        refs.push({key, literal: trimmed})
      }

      return
    }

    if (Array.isArray(value)) {
      for (const item of value) collect(key, item)

      return
    }

    if (value && typeof value === 'object') {
      for (const item of Object.values(value)) collect(key, item)
    }
  }

  for (const [key, value] of Object.entries(manifest)) {
    if (!STANDARD_MANIFEST_KEYS.has(key)) {
      collect(key, value)
      continue
    }

    if (key !== 'background' || !value || typeof value !== 'object') continue

    for (const [subKey, subValue] of Object.entries(value)) {
      if (!STANDARD_BACKGROUND_KEYS.has(subKey)) {
        collect(`background.${subKey}`, subValue)
      }
    }
  }

  return refs
}

// Measured: Chromium opens a page path from the root and loads an image
// beside the caller. Firefox opens a page beside the caller.
function surfaceAddress(
  reads: SurfaceRead,
  browser: string
): ReferenceForm | 'unknown' {
  if (reads === 'panel') return 'unknown'

  // Chrome shows a panel page from the root for every form, measured from
  // a DevTools page the build moved. No Firefox run covers it.
  if (reads === 'panelPage') {
    return isChromiumBasedBrowser(browser) ? 'root' : 'unknown'
  }

  if (isGeckoBasedBrowser(browser)) return reads === 'page' ? 'own' : 'unknown'
  if (isChromiumBasedBrowser(browser)) return reads === 'page' ? 'root' : 'own'

  return 'unknown'
}

// Extract string-literal getURL arguments. Matching on `runtime.getURL(`
// keeps user-defined getURL functions out while surviving minification.
export function extractGetURLLiterals(
  source: string,
  constants = false
): string[] {
  const code = blankComments(source)
  const lookup = constants ? literalLookup(code) : undefined
  const literals: string[] = []
  const callRe = /\bruntime\s*\??\.\s*getURL\s*\(/g

  let match: RegExpExecArray | null

  while ((match = callRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const [first] = splitTopLevelArgs(args)
    const literal = first == null ? null : pureStringLiteral(first)

    if (literal != null) literals.push(literal)
    else if (lookup && first != null) {
      literals.push(...(constantStrings(lookup, first, match.index) ?? []))
    }

    const file =
      literal == null && first != null ? fileBeforeQuery(first) : null

    if (file) literals.push(file)
  }

  return literals
}

const OPENING_STRING =
  /^\s*(?:(["'])((?:\\.|(?!\1)[^\\\n])*)\1\s*\+|`([^`$\\]*)\$\{)/

// "viewer.html?key=" + key names the whole file before the part that is
// computed, so the file is known though the address is not.
function fileBeforeQuery(argument: string): string | null {
  const opening = OPENING_STRING.exec(argument)
  const text = opening?.[2] ?? opening?.[3]
  if (!text) return null

  const cut = text.search(/[?#]/)

  return cut > 0 && /\.\w+$/.test(text.slice(0, cut))
    ? text.slice(0, cut)
    : null
}

// The files plain markup loads: src, poster and a link's href.
const PARTIAL_FILE_REF_RE = /\s(?:src|poster|href)\s*=\s*(["'])([^"'\n]+)\1/gi

// name="page.html", for any attribute, with the query or hash left out.
const ATTRIBUTE_NAMED_PAGE_RE =
  /\s([\w:-]+)\s*=\s*(["'])([^"'<>{}\s?#:]+\.html?)(?:[?#][^"']*)?\2/gi
// The attributes whose page the other rules already follow or leave alone.
const LINK_ATTRIBUTES = new Set([
  'href',
  'src',
  'action',
  'formaction',
  'data',
  'content',
  'srcdoc'
])

const IMAGE_LITERAL_RE =
  /(['"])((?:\\.|(?!\1)[^\\])*\.(?:png|jpe?g|gif|svg|webp|ico))\1/gi

// Extract paths named at runtime and never in the manifest: HTML surfaces
// (setPopup/setOptions/createDocument/tabs.create), icons (setIcon,
// notifications.create) and devtools panels. Untraced they vanish from dist
// while the build stays green.
export function extractRuntimeSurfaceLiterals(source: string): string[] {
  return extractRuntimeSurfaceReferences(source).map((ref) => ref.literal)
}

// What the browser does with the path: opens it as a page, loads it as an
// image, shows it as a DevTools panel, or takes it as that panel's icon,
// which Chrome never fetches, so no run measured its address.
type SurfaceRead = 'page' | 'image' | 'panel' | 'panelPage'

interface SurfaceReference {
  literal: string
  reads: SurfaceRead
}

export function extractRuntimeSurfaceReferences(
  source: string
): SurfaceReference[] {
  const code = blankComments(source)
  const literals: SurfaceReference[] = []
  const calls = [
    {
      callRe: /\b(?:action|browserAction|pageAction)\s*\.\s*setPopup\s*\(/g,
      prop: 'popup',
      reads: 'page'
    },
    {
      callRe: /\bsidePanel\s*\.\s*setOptions\s*\(/g,
      prop: 'path',
      reads: 'page'
    },
    {
      callRe: /\bsidebarAction\s*\.\s*setPanel\s*\(/g,
      prop: 'panel',
      reads: 'page'
    },
    {
      callRe: /\boffscreen\s*\.\s*createDocument\s*\(/g,
      prop: 'url',
      reads: 'page'
    },
    {
      callRe: /\b(?:tabs|windows)\s*\.\s*create\s*\(/g,
      prop: 'url',
      reads: 'page'
    },
    {
      callRe: /\bnotifications\s*\.\s*create\s*\(/g,
      prop: 'iconUrl',
      reads: 'image'
    },
    {
      // The path value is a string or a size map, so every image literal
      // inside the call counts.
      callRe: /\b(?:action|browserAction|pageAction)\s*\.\s*setIcon\s*\(/g,
      images: true,
      reads: 'image'
    },
    {
      // panels.create(title, iconPath, pagePath): the two paths are positional.
      callRe: /\bpanels\s*\.\s*create\s*\(/g,
      positional: [1, 2],
      pageAt: 2,
      reads: 'panel'
    }
  ] as Array<{
    callRe: RegExp
    prop?: string
    images?: boolean
    positional?: number[]
    pageAt?: number
    reads: SurfaceRead
  }>

  for (const {callRe, prop, images, positional, pageAt, reads} of calls) {
    let match: RegExpExecArray | null

    while ((match = callRe.exec(code))) {
      const args = readBalancedArgs(code, match.index + match[0].length - 1)
      if (args == null) continue

      if (images) {
        IMAGE_LITERAL_RE.lastIndex = 0
        let imageMatch: RegExpExecArray | null

        while ((imageMatch = IMAGE_LITERAL_RE.exec(args))) {
          // The tail of a joined path, as in dir + name + '.png', is the
          // end of a name the script finishes, not a file of its own.
          if (/\+\s*$/.test(args.slice(0, imageMatch.index))) continue

          literals.push({literal: unescapeStringBody(imageMatch[2]), reads})
        }

        continue
      }

      if (positional) {
        const parts = splitTopLevelArgs(args)

        for (const index of positional) {
          const part = parts[index]
          const literal = part == null ? null : pureStringLiteral(part)

          if (literal?.trim()) {
            literals.push({
              literal,
              reads: index === pageAt ? 'panelPage' : reads
            })
          }
        }

        continue
      }

      const propRe = new RegExp(
        `["']?${prop}["']?\\s*:\\s*(['"])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`,
        'g'
      )
      let propMatch: RegExpExecArray | null

      while ((propMatch = propRe.exec(args))) {
        // An empty string is Chrome's "remove the popup" idiom, not a file.
        const literal = unescapeStringBody(propMatch[2])
        if (literal.trim()) literals.push({literal, reads})
      }

      // A template names the page whole once its text reaches the query or
      // the hash, whatever the values after that turn out to be.
      const templateRe = new RegExp(
        `["']?${prop}["']?\\s*:\\s*\`([^\`$\\\\?#]+)(?:\`|[?#])`,
        'g'
      )

      for (const templateMatch of args.matchAll(templateRe)) {
        if (templateMatch[1].trim()) {
          literals.push({literal: templateMatch[1], reads})
        }
      }
    }
  }

  return literals
}

// The address a sheet spells with the id the browser fills in, which is the
// one spelling Chromium reads from the extension in a sheet it injects.
const EXTENSION_ID_ADDRESS =
  /^(?:chrome|moz)-extension:\/\/__MSG_@@extension_id__\//i

const EXTENSION_ID_URL =
  /url\(\s*["']?(?:chrome|moz)-extension:\/\/__MSG_@@extension_id__\/[^)"'\s]+["']?\s*\)/gi

// The compiled sheets and scripts that hold such an address, each reduced
// to those url() alone: every other one the bundler resolved itself.
const extensionIdSheetsRead = new WeakMap<Compilation, Set<string>>()

function extensionIdAddressedSheets(run: {
  compilation: Compilation
  textOf(asset: {name: string; source: {source(): string | Buffer}}): string
}): Array<{kind: 'css'; content: string; baseRel: string}> {
  const sheets: Array<{kind: 'css'; content: string; baseRel: string}> = []
  // Each pass of the trace adds files, and each file is read here once.
  const read = extensionIdSheetsRead.get(run.compilation) ?? new Set<string>()

  extensionIdSheetsRead.set(run.compilation, read)

  for (const asset of run.compilation.getAssets()) {
    if (read.has(asset.name) || !/\.(?:css|m?js)$/i.test(asset.name)) continue

    read.add(asset.name)

    const text = run.textOf(asset)
    if (!text.includes('__MSG_@@extension_id__')) continue

    const urls = text.match(EXTENSION_ID_URL)

    if (urls) {
      sheets.push({kind: 'css', content: urls.join('\n'), baseRel: asset.name})
    }
  }

  return sheets
}

// Extract url() and @import targets from a stylesheet the build copied as
// written, so the fonts and images it asks for ship with it.
export function extractCssSubresourceLiterals(css: string): string[] {
  const literals: string[] = []
  const code = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const refRe =
    /url\(\s*(?:(["'])([^"'\n]*)\1|([^"'()\s]+))\s*\)|@import\s+(["'])([^"'\n]+)\4/gi

  for (const match of code.matchAll(refRe)) {
    const literal = (match[2] ?? match[3] ?? match[5] ?? '')
      .trim()
      .replace(EXTENSION_ID_ADDRESS, '/')

    if (literal && !literal.startsWith('#')) literals.push(literal)
  }

  return literals
}

const INLINE_STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi
const STYLE_ATTRIBUTE = /\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi

// Extract src/href attribute values and the files its own styles name from
// an HTML file copied through by getURL tracing, so its closure ships too.
function extractHtmlSubresourceLiterals(html: string): string[] {
  const literals: string[] = []
  const attrRe = /\b(?:src|href)\s*=\s*(["'])([^"']+)\1/gi

  let match: RegExpExecArray | null

  // A tag left in a comment loads nothing.
  const markup = withoutHtmlComments(html)

  while ((match = attrRe.exec(markup))) {
    literals.push(match[2])
  }

  for (const block of markup.matchAll(INLINE_STYLE_BLOCK)) {
    literals.push(...extractCssSubresourceLiterals(block[1]))
  }

  for (const attribute of markup.matchAll(STYLE_ATTRIBUTE)) {
    const css = (attribute[1] ?? attribute[2] ?? '')
      .replace(/&quot;/gi, '"')
      .replace(/&(?:#39|apos);/gi, "'")

    literals.push(...extractCssSubresourceLiterals(css))
  }

  return literals
}

// A compiled page whose links are read, with the path its author wrote.
interface BuiltPageLinks {
  kind: 'html'
  content: string
  baseRel: string
  sourceBase: string
  links: true
}

// A file a plain string names: where it is asked for and where it sits.
interface StringNamedRef {
  literal: string
  baseRel: string
  distRel: string
  sourceRels: string[]
  moved: true
  named: true
  serves?: boolean
  guessed?: boolean
}

const PAGE_LINK_GATE = /<(?:a|area|form)\s/i
const PAGE_LINK =
  /<(?:(?:a|area)\s[^>]*?(?<![\w-])href|form\s[^>]*?(?<![\w-])action)\s*=\s*(["'])([^"']+)\1/gi

const INLINE_IMPORT =
  /@import\s+(?:url\(\s*)?(?:"([^"\n]+)"|'([^'\n]+)'|([^"'()\s;]+))/gi

// A compiled page is read for its links and for the sheets its own style
// blocks import. A base element moves what each of them means.
function hasFollowedMarkup(html: string): boolean {
  return (
    (PAGE_LINK_GATE.test(html) ||
      /@import\s/i.test(html) ||
      /\brel\s*=\s*["']?stylesheet\//i.test(html)) &&
    !/<base\b/i.test(html)
  )
}

const SCRIPT_COMPILED_SHEET_LINK =
  /<link\s[^>]*?\brel\s*=\s*["']?stylesheet\/[\w-]+[^>]*>/gi

// The sheets a page links for a script of its own to compile in the browser
// (rel="stylesheet/less"), which that script fetches beside the page.
function extractScriptCompiledSheetLiterals(html: string): string[] {
  const literals = new Set<string>()

  for (const tag of withoutHtmlComments(html).matchAll(
    SCRIPT_COMPILED_SHEET_LINK
  )) {
    const literal = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(tag[0])
    const href = (literal?.[1] ?? literal?.[2] ?? '').trim()

    if (href && !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(href)) literals.add(href)
  }

  return [...literals]
}

// The local sheets the style blocks of a page import, which the page asks
// for beside itself and the build leaves as written.
function extractInlineImportLiterals(html: string): string[] {
  const literals = new Set<string>()

  for (const block of withoutHtmlComments(html).matchAll(INLINE_STYLE_BLOCK)) {
    const css = block[1].replace(/\/\*[\s\S]*?\*\//g, '')

    for (const match of css.matchAll(INLINE_IMPORT)) {
      const literal = (match[1] ?? match[2] ?? match[3]).trim()

      if (!/^(?:[a-z][\w+.-]*:|\/\/)/i.test(literal)) literals.add(literal)
    }
  }

  return [...literals]
}

// The local pages a page links to. A link to its own address or to another
// site is left to the browser, and a file that is no page has its own reader.
export function extractPageLinkLiterals(html: string): string[] {
  const literals = new Set<string>()

  for (const match of withoutHtmlComments(html).matchAll(PAGE_LINK)) {
    const literal = match[2].trim()

    if (
      /^[^?#]+\.html?(?:[?#]|$)/i.test(literal) &&
      !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(literal)
    ) {
      literals.add(literal)
    }
  }

  return [...literals]
}

// The local files a page links to that are no page: a text file, a PDF.
function extractFileLinkLiterals(html: string): string[] {
  const literals = new Set<string>()

  for (const match of withoutHtmlComments(html).matchAll(PAGE_LINK)) {
    const literal = match[2].trim()

    if (
      /^[^?#]+\.\w+(?:[?#]|$)/.test(literal) &&
      !/^[^?#]+\.html?(?:[?#]|$)/i.test(literal) &&
      !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(literal)
    ) {
      literals.add(literal)
    }
  }

  return [...literals]
}

// A name may hold a space or an escape inside it, never at either end.
const PAGE_PATH =
  /["'`}]((?:\.{0,2}\/)*(?:[\w@%-](?:[\w@.% -]*[\w@.%-])?\/)+[\w@.%-](?:[\w@.% -]*[\w@.%-])?\.html?)(?=["'`?#]|\$\{)/gi

// A page spelled as a path with a folder in it, as a whole string or as
// the run of a template a query follows. A bare file name is not read.
export function extractPagePathLiterals(source: string): string[] {
  if (!/\.html?["'`?#$]/i.test(source)) return []

  const literals = new Set<string>()

  for (const match of blankComments(source).matchAll(PAGE_PATH)) {
    // Two leading slashes name a host.
    if (!match[1].startsWith('//')) literals.add(match[1])
  }

  return [...literals]
}

const PAGE_NAME =
  /(["'`])([\w@%-](?:[\w@.%-]*[\w@%-])?\.html?)(?:\1|[?#](?:(?!\1)[^\\\n])*\1)/gi

// A page spelled as a bare file name, as a whole string or with a query
// or hash after it.
export function extractPageNameLiterals(source: string): string[] {
  if (!/\.html?["'`?#]/i.test(source)) return []

  const literals = new Set<string>()

  for (const match of blankComments(source).matchAll(PAGE_NAME)) {
    literals.add(match[2])
  }

  return [...literals]
}

const MARKUP_ATTRIBUTE_GATE = /\s(?:src|href|poster)\s*=\s*\\?["']/
const MARKUP_TAG = /<[a-zA-Z][\w:-]*\s/g
// One src, href or poster of the tag a match of MARKUP_TAG opened, with any
// interpolation of a template stepped over on the way.
const MARKUP_ATTRIBUTE =
  /(?:[^<>(){}$]|\$\{[^{}]*\})*?\s(?:src|href|poster)\s*=\s*\\?(["'])([\w@./%-](?:[\w@./% -]*[\w@./%-])?(?:[?#][^"'\\\s<>`${}]*)?)\\?\1/y

// The paths a piece of markup kept in a string asks for. A script is the
// compiler's to ship, and a value an expression builds is not a path.
export function extractMarkupAttributePaths(source: string): string[] {
  if (!MARKUP_ATTRIBUTE_GATE.test(source)) return []

  // A tag an HTML comment holds is shown by no page.
  const code = withoutHtmlComments(blankComments(source))
  const literals = new Set<string>()

  for (const tag of code.matchAll(MARKUP_TAG)) {
    // The space that ends the tag name is the one the first attribute needs.
    MARKUP_ATTRIBUTE.lastIndex = tag.index + tag[0].length - 1

    for (
      let match = MARKUP_ATTRIBUTE.exec(code);
      match;
      match = MARKUP_ATTRIBUTE.exec(code)
    ) {
      const literal = match[2]

      if (
        !literal.startsWith('//') &&
        WEB_ASSET_FILE.test(literal.split(/[?#]/)[0])
      ) {
        literals.add(literal)
      }
    }
  }

  return [...literals]
}

const MARKUP_ATTRIBUTE_PREFIX =
  /\s(?:src|href|poster)\s*=\s*\\?(["'])([\w@.%-][\w@./% -]*?)(?:\$\{([^"'\n]*)|(?!\1)["'`]\s*\+([^\n]*))/g

interface MarkupAttributePrefix {
  literal: string
  // The part built at runtime goes on into a folder below.
  foldersToo: boolean
}

// What a src, href or poster in a markup string spells before the part an
// expression builds: `<img src="flags/${code}.png">` names flags/.
export function extractMarkupAttributePrefixes(
  source: string
): MarkupAttributePrefix[] {
  if (!MARKUP_ATTRIBUTE_GATE.test(source)) return []

  const code = withoutHtmlComments(blankComments(source))
  const prefixes = new Map<string, MarkupAttributePrefix>()

  for (const match of code.matchAll(MARKUP_ATTRIBUTE_PREFIX)) {
    const literal = match[2]
    if (literal.startsWith('//') || !literal.includes('/')) continue

    const built = match[3] ?? match[4] ?? ''
    const foldersToo = /^[^"'`]*\}\/|^[^\n]*?\+\s*["'`]\//.test(built)
    const seen = prefixes.get(literal)

    prefixes.set(literal, {
      literal,
      foldersToo: foldersToo || Boolean(seen?.foldersToo)
    })
  }

  return [...prefixes.values()]
}

// Extract module specifiers a raw (unbundled) ES module resolves against its
// own URL: static/dynamic imports and re-exports of ./ ../ or /-anchored files.
function extractStaticImportLiterals(
  source: string,
  options: {calls: boolean} = {calls: true}
): string[] {
  const code = blankComments(source)
  const literals: string[] = []
  const isFileSpecifier = (spec: string) =>
    spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('/')

  // import defaultName from "..." | import {a, b} from "..." |
  // import * as ns from "..." | import "..." | export ... from "..."
  const staticRe =
    /\b(?:import|export)\b\s*(?:[\w$]+\s*,?\s*)?(?:\*(?:\s*as\s+[\w$]+)?\s*|\{[^}]*\}\s*)?(?:from\s*)?(['"])((?:\\.|(?!\1)[^\\\n])*)\1/g
  let match: RegExpExecArray | null

  while ((match = staticRe.exec(code))) {
    const spec = unescapeStringBody(match[2])
    if (isFileSpecifier(spec)) literals.push(spec)
  }

  if (!options.calls) return literals

  // Literal dynamic import("./x.js") inside the copied module.
  const dynamicRe = /\bimport\s*\(/g

  while ((match = dynamicRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const [first] = splitTopLevelArgs(args)
    const literal = first == null ? null : pureStringLiteral(first)
    if (literal != null && isFileSpecifier(literal)) literals.push(literal)
  }

  return literals
}

// Where a file runs in the output and where its author wrote it.
interface WorkerScope {
  dist: string
  source: string
}

interface WorkerStart {
  literal: string
  // The constructor as the author reads it, for a build line.
  call: string
  loadsAs: TracedLoad
}

interface PendingWorkerScan {
  assetName: string
  starts: WorkerStart[]
  imports: string[]
  // The addresses a start resolves against, and the worker a file runs in.
  callers: WorkerScope[]
  scope?: WorkerScope
}

const WORKER_START =
  /\bnew\s+(?:(?:window|self|globalThis)\s*\.\s*)?((?:Shared)?Worker)\s*\(/g

// A worker started from a plain string. One started from new URL() or from
// getURL() is the bundler's or the getURL trace's, so it is not read here.
export function extractWorkerStarts(source: string): WorkerStart[] {
  const code = blankComments(source)
  const starts: WorkerStart[] = []

  for (const match of code.matchAll(WORKER_START)) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const [first, options] = splitTopLevelArgs(args)
    const literal = first == null ? null : pureStringLiteral(first)
    if (!literal?.trim()) continue

    const said = options?.trim() ?? ''
    // A name or options with no module in them start a classic script.
    // Options a variable holds cannot be read, so the file decides.
    const classic =
      !said ||
      pureStringLiteral(said) != null ||
      (said.startsWith('{') && !/\bmodule\b/.test(said))

    starts.push({
      literal,
      call: `new ${match[1]}()`,
      loadsAs: classic ? 'classic' : 'by-shape'
    })
  }

  return starts
}

const workerImportPathsOf = (text: string) => [
  ...extractImportScriptsLiterals(text),
  ...importScriptsVariablePaths(text).named
]

function extractImportScriptsLiterals(source: string): string[] {
  const code = blankComments(source)
  const literals: string[] = []
  const callRe = /\bimportScripts\s*\(/g

  let match: RegExpExecArray | null

  while ((match = callRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    for (const arg of splitTopLevelArgs(args)) {
      // Computed arguments (including the SDK's own chunk-loading runtime)
      // cannot be traced statically, only their literal branches can.
      literals.push(...conditionalStringLiterals(arg))
    }
  }

  return literals
}

// The string literals an expression can evaluate to through ?: branches.
function conditionalStringLiterals(expression: string, depth = 0): string[] {
  const literal = pureStringLiteral(expression)
  if (literal != null) return [literal]
  if (depth > 8) return []

  const trimmed = expression.trim()
  const unwrapped =
    trimmed.startsWith('(') &&
    readBalancedArgs(trimmed, 0) === trimmed.slice(1, -1)
      ? trimmed.slice(1, -1)
      : trimmed
  const branches = splitTopLevelConditional(unwrapped)
  if (!branches) return []

  return [
    ...conditionalStringLiterals(branches[0], depth + 1),
    ...conditionalStringLiterals(branches[1], depth + 1)
  ]
}

export function splitTopLevelConditional(
  expression: string
): [string, string] | null {
  let depth = 0
  let question = -1
  let pending = 0

  for (let i = 0; i < expression.length; i++) {
    const char = expression[i]

    if (char === '"' || char === "'" || char === '`') {
      i = skipString(expression, i, expression.length)
      continue
    }

    if (char === '(' || char === '[' || char === '{') depth++
    if (char === ')' || char === ']' || char === '}') depth--
    if (depth !== 0) continue

    const next = expression[i + 1]

    if (char === '?' && next !== '?' && next !== '.') {
      if (question < 0) question = i
      else pending++
    } else if (char === '?' && (next === '?' || next === '.')) {
      i++
    } else if (char === ':' && question >= 0) {
      if (pending > 0) {
        pending--
        continue
      }

      return [expression.slice(question + 1, i), expression.slice(i + 1)]
    }
  }

  return null
}

// The bundler's own chunk and hot update loader: public path plus a chunk
// file name. It names no file the author wrote, so it lists nothing.
const BUNDLER_CHUNK_URL = /^\s*([\w$]+)\.p\s*\+\s*\1\.\w+\(/

// The strings of an array literal, a name among them read where the
// literal lives. Strict: one element that is no string leaves no answer.
export function stringElements(
  found: ResolvedLiteral,
  strict: boolean
): string[] | null {
  if (!found.text.startsWith('[') || !found.text.endsWith(']')) return null

  const values: string[] = []

  for (const element of splitTopLevelArgs(found.text.slice(1, -1))) {
    const named = isConstantReference(element.trim())
      ? found.lookup(element, found.index)?.text
      : undefined
    const value = pureStringLiteral(named ?? element)

    if (value != null) values.push(value)
    else if (strict) return null
  }

  return values
}

// The strings a constant stands for where a path is expected: one string,
// or behind a spread a list of them. Null when that cannot be known.
export function constantStrings(
  lookup: LiteralLookup,
  expression: string,
  useIndex: number
): string[] | null {
  const trimmed = expression.trim()
  const spread = trimmed.startsWith('...')
  const reference = spread ? trimmed.slice(3).trim() : trimmed
  if (!isConstantReference(reference)) return null

  const found = lookup(reference, useIndex)
  if (!found) return null
  if (spread) return stringElements(found, true)

  const value = pureStringLiteral(found.text)

  return value == null ? null : [value]
}

// Every path an importScripts argument can be, both branches of a choice
// included, or null when one of them cannot be known.
function knownImportScriptsPaths(
  lookup: LiteralLookup,
  expression: string,
  useIndex: number,
  depth = 0
): string[] | null {
  const literal = pureStringLiteral(expression)
  if (literal != null) return [literal]
  if (depth > 8) return null

  const trimmed = expression.trim()
  const unwrapped =
    trimmed.startsWith('(') &&
    readBalancedArgs(trimmed, 0) === trimmed.slice(1, -1)
      ? trimmed.slice(1, -1)
      : trimmed
  const branches = splitTopLevelConditional(unwrapped)
  if (!branches) return constantStrings(lookup, unwrapped, useIndex)

  const whenTrue = knownImportScriptsPaths(
    lookup,
    branches[0],
    useIndex,
    depth + 1
  )
  const whenFalse = knownImportScriptsPaths(
    lookup,
    branches[1],
    useIndex,
    depth + 1
  )

  return whenTrue && whenFalse ? [...whenTrue, ...whenFalse] : null
}

interface ImportScriptsVariablePaths {
  // Paths every variable argument is known to hold, named like a literal.
  named: string[]
  // Every script path the worker spells, when a variable cannot be known.
  candidates: string[]
}

// A variable fed to importScripts names its file when it is a constant.
// When it cannot be known, every script path the worker spells is listed.
function importScriptsVariablePaths(
  source: string
): ImportScriptsVariablePaths {
  const code = blankComments(source)
  const lookup = literalLookup(code)
  const callRe = /\bimportScripts\s*\(/g
  const named: string[] = []
  let unknown = false
  let call: RegExpExecArray | null

  while (!unknown && (call = callRe.exec(code))) {
    const args = readBalancedArgs(code, call.index + call[0].length - 1)
    if (args == null) continue

    for (const arg of splitTopLevelArgs(args)) {
      if (pureStringLiteral(arg) != null || BUNDLER_CHUNK_URL.test(arg)) {
        continue
      }

      const paths = knownImportScriptsPaths(lookup, arg, call.index)

      if (paths) named.push(...paths)
      else unknown = true
    }
  }

  if (!unknown) return {named, candidates: []}

  const candidates: string[] = []
  const scriptString = /(['"])((?:\\.|(?!\1)[^\\\n])*?\.m?js)\1/g
  let match: RegExpExecArray | null

  while ((match = scriptString.exec(code))) {
    const value = unescapeStringBody(match[2])
    if (!/^[a-z][\w+.-]*:/i.test(value)) candidates.push(value)
  }

  return {named: [], candidates}
}

interface PathEntry {
  value: string
  // Whether the path was read through a constant instead of written inline.
  viaConstant: boolean
}

type ElementResolver = (element: string) => string[] | null

// The paths of every `prop: [...]` list in the text. An element that is
// not a string is handed to the resolver, when one is given.
function arrayPropEntries(
  args: string,
  prop: string,
  resolve?: ElementResolver
): PathEntry[] {
  const entries: PathEntry[] = []
  const arrayRe = new RegExp(
    `(?<![\\w$.])["']?${escapeRegExp(prop)}["']?\\s*:\\s*\\[([^\\]]*)\\]`,
    'g'
  )
  let arrayMatch: RegExpExecArray | null

  while ((arrayMatch = arrayRe.exec(args))) {
    for (const element of splitTopLevelArgs(arrayMatch[1])) {
      const literal = pureStringLiteral(element)

      if (literal != null) {
        entries.push({value: literal, viaConstant: false})
        continue
      }

      for (const value of resolve?.(element) ?? []) {
        entries.push({value, viaConstant: true})
      }
    }
  }

  return entries
}

export interface RegisteredScriptGroup {
  text: string
  // Whether the text was read through a constant.
  viaConstant: boolean
  // What reads a name written in the text, and from where.
  lookup: LiteralLookup
  at: number
}

// The object literals a scripting call passes first, so a property is read
// per registration or injection instead of across the whole argument blob.
export function splitRegisteredScriptGroups(
  lookup: LiteralLookup,
  args: string,
  useIndex: number
): RegisteredScriptGroup[] {
  const [first] = splitTopLevelArgs(args)
  if (first == null) return []

  let trimmed = first.trim()
  let home = {lookup, at: useIndex}
  let viaConstant = false

  if (isConstantReference(trimmed)) {
    const found = lookup(trimmed, useIndex)
    if (!found) return []

    trimmed = found.text
    home = {lookup: found.lookup, at: found.index}
    viaConstant = true
  }

  if (!trimmed.startsWith('[')) return [{text: trimmed, viaConstant, ...home}]

  const close = trimmed.lastIndexOf(']')
  if (close < 1) return []

  const groups: RegisteredScriptGroup[] = []

  for (const element of splitTopLevelArgs(trimmed.slice(1, close))) {
    const text = element.trim()

    if (!isConstantReference(text)) {
      groups.push({text, viaConstant, ...home})
      continue
    }

    const found = home.lookup(text, home.at)

    if (found) {
      groups.push({
        text: found.text,
        viaConstant: true,
        lookup: found.lookup,
        at: found.index
      })
    }
  }

  return groups
}

const CONSTANT_REFERENCE = '[A-Za-z_$][\\w$]*(?:\\s*\\.\\s*[A-Za-z_$][\\w$]*)?'

// The string literals of a const array a group names for a property, as
// `js: hookFiles`, `js: paths.HOOKS` or the shorthand `files`.
function constArrayPropStringLiterals(
  lookup: LiteralLookup,
  group: string,
  prop: string,
  useIndex: number
): string[] {
  const literals: string[] = []
  const name = escapeRegExp(prop)
  const namedRe = new RegExp(
    `(?<![\\w$.])["']?${name}["']?\\s*:\\s*(${CONSTANT_REFERENCE})\\s*(?=[,}])`,
    'g'
  )
  const shorthandRe = new RegExp(`[{,]\\s*(${name})\\s*(?=[,}])`, 'g')

  for (const match of [
    ...group.matchAll(namedRe),
    ...group.matchAll(shorthandRe)
  ]) {
    const found = lookup(match[1], useIndex)
    if (found) literals.push(...(stringElements(found, false) ?? []))
  }

  return literals
}

// The paths one group names under a property, inline or through a
// constant, each name read where the group itself is written.
export function groupPropEntries(
  group: RegisteredScriptGroup,
  prop: string
): PathEntry[] {
  return [
    ...arrayPropEntries(group.text, prop, (element) =>
      constantStrings(group.lookup, element, group.at)
    ),
    ...constArrayPropStringLiterals(
      group.lookup,
      group.text,
      prop,
      group.at
    ).map((value) => ({value, viaConstant: true}))
  ]
}

const SINGULAR_FILE = /["']?file["']?\s*:\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/g
const SINGULAR_FILE_CONSTANT = new RegExp(
  `(?<![\\w$.])["']?file["']?\\s*:\\s*(${CONSTANT_REFERENCE})\\s*(?=[,}])`,
  'g'
)

// Cheap gate, so a source with no injection call is never tokenized.
const INJECTION_CALL =
  /\b(?:executeScript|insertCSS|removeCSS|registerContentScripts|updateContentScripts|contentScripts|userScripts|messageDisplayScripts|composeScripts)\b/

// Every path an injection call names, each marked with how it was read.
function collectInjectedFiles(
  source: string,
  readImported?: ImportedModuleReader
): PathEntry[] {
  // No injection call, no path to read, and nothing to tokenize for it.
  if (!INJECTION_CALL.test(source)) return []

  const code = blankComments(source)
  const lookup = literalLookup(code, readImported)
  const entries: PathEntry[] = []
  const calls = [
    {
      callRe: /\b(?:executeScript|insertCSS|removeCSS)\s*\(/g,
      arrayProps: ['files']
    },
    {
      callRe: /\b(?:registerContentScripts|updateContentScripts)\s*\(/g,
      arrayProps: ['js', 'css']
    },
    {
      // These name each script as {file: "..."}, read like the singular one.
      callRe:
        /\b(?:contentScripts|userScripts|messageDisplayScripts|composeScripts)\s*\.\s*register\s*\(/g,
      arrayProps: []
    }
  ]
  const constant = (value: string): PathEntry => ({value, viaConstant: true})

  // The paths a text names: `files`, `js` and `css` lists on the scripting
  // calls, and the singular `file` of MV2 tabs.executeScript and insertCSS.
  const read = (
    text: string,
    arrayProps: string[],
    from: {lookup: LiteralLookup; at: number},
    inline: boolean
  ) => {
    const found: PathEntry[] = []

    for (const prop of arrayProps) {
      found.push(
        ...arrayPropEntries(text, prop, (element) =>
          constantStrings(from.lookup, element, from.at)
        )
      )
    }

    for (const fileMatch of text.matchAll(SINGULAR_FILE)) {
      found.push({value: unescapeStringBody(fileMatch[2]), viaConstant: false})
    }

    for (const prop of arrayProps) {
      found.push(
        ...constArrayPropStringLiterals(from.lookup, text, prop, from.at).map(
          constant
        )
      )
    }

    for (const fileMatch of text.matchAll(SINGULAR_FILE_CONSTANT)) {
      found.push(
        ...(constantStrings(from.lookup, fileMatch[1], from.at) ?? []).map(
          constant
        )
      )
    }

    entries.push(
      ...(inline ? found : found.map((entry) => constant(entry.value)))
    )
  }

  for (const {callRe, arrayProps} of calls) {
    let match: RegExpExecArray | null

    while ((match = callRe.exec(code))) {
      const at = match.index
      const args = readBalancedArgs(code, at + match[0].length - 1)
      if (args == null) continue

      read(args, arrayProps, {lookup, at}, true)

      // A registration or an injection held whole in a constant.
      for (const group of splitRegisteredScriptGroups(lookup, args, at)) {
        if (group.viaConstant) read(group.text, arrayProps, group, false)
      }
    }
  }

  return entries
}

// A fixed name in more folders than this is no list of injected files.
const MAX_FOLDERS_OF_A_FIXED_NAME = 200
const COMPUTED_FOLDER_FILE =
  /`\$\{[^`{}]*\}\/([\w@.-]+\.(?:m?js|css))`|\+\s*(["'])\/([\w@.-]+\.(?:m?js|css))\2/g

// The fixed file names of paths whose folder is computed, as a template
// (`${tool}/content-script.js`) or as the string a minifier turns it into.
export function extractComputedFolderFileTails(source: string): string[] {
  if (!/\.(?:m?js|css)[`"']/.test(source)) return []

  const tails = new Set<string>()

  for (const match of blankComments(source).matchAll(COMPUTED_FOLDER_FILE)) {
    tails.add(match[1] ?? match[3])
  }

  return [...tails]
}

// The folders at the top of the project that hold a file of this name.
function foldersHolding(manifestDir: string, fileName: string): string[] {
  let entries: fs.Dirent[]

  try {
    entries = fs.readdirSync(manifestDir, {withFileTypes: true})
  } catch {
    return []
  }

  return entries
    .filter(
      (entry) =>
        entry.isDirectory() &&
        !entry.name.startsWith('.') &&
        entry.name !== 'node_modules' &&
        entry.name !== 'dist' &&
        isFile(path.join(manifestDir, entry.name, fileName))
    )
    .map((entry) => entry.name)
    .sort()
}

const SOURCE_SEARCH_DEPTH = 6
const SOURCE_SEARCH_FOLDERS = 2000

// A script the code names by its compiled name, whose source sits in another
// folder. Only a single match is an answer, since two would be a guess.
function sourceNamedElsewhere(
  manifestDir: string,
  distRel: string
): string | undefined {
  if (!/\.js$/i.test(distRel)) return undefined

  const stem = path.posix.basename(distRel).slice(0, -'.js'.length)
  const wanted = new Set(SOURCE_SIBLING_EXTENSIONS.map((ext) => stem + ext))
  const found: string[] = []
  const queue: Array<{dir: string; depth: number}> = [{dir: '', depth: 0}]
  let visited = 0

  for (const {dir, depth} of queue) {
    if (++visited > SOURCE_SEARCH_FOLDERS) return undefined

    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(path.join(manifestDir, dir), {
        withFileTypes: true
      })
    } catch {
      continue
    }

    for (const entry of entries) {
      const rel = dir ? `${dir}/${entry.name}` : entry.name

      if (entry.isFile() && wanted.has(entry.name)) {
        found.push(rel)
      } else if (
        entry.isDirectory() &&
        depth < SOURCE_SEARCH_DEPTH &&
        !entry.name.startsWith('.') &&
        entry.name !== 'node_modules' &&
        entry.name !== 'dist' &&
        rel !== 'public'
      ) {
        queue.push({dir: rel, depth: depth + 1})
      }
    }
  }

  return found.length === 1 ? found[0] : undefined
}

// Extract the file paths a runtime injection call ships to the browser. JS and
// CSS come back alike, the planner decides what compiles and what copies.
export function extractInjectedFileLiterals(
  source: string,
  readImported?: ImportedModuleReader
): string[] {
  return collectInjectedFiles(source, readImported).map((entry) => entry.value)
}

// What one source file hands its injection calls: the paths named through
// a constant, imports followed, and the strings a call with no list may get.
function sourceInjectedFiles(
  file: string,
  resolveImport: () => LocalImportResolver
): {constants: string[]; open: string[]; hasOpenCall: boolean} {
  const source = readScriptText(file)

  if (!source || !INJECTION_CALL.test(source)) {
    return {constants: [], open: [], hasOpenCall: false}
  }

  const readImported: ImportedModuleReader = (specifier, fromFile = file) => {
    const resolved = resolveImport()(fromFile, specifier)
    const text = resolved ? readScriptText(resolved) : undefined

    return resolved && text != null ? {source: text, file: resolved} : null
  }

  return {
    constants: collectInjectedFiles(source, readImported)
      .filter((entry) => entry.viaConstant)
      .map((entry) => entry.value),
    open: extractOpenInjectionPaths(source, readImported),
    hasOpenCall: hasOpenInjectionCall(
      blankComments(source),
      literalLookup(blankComments(source), readImported)
    )
  }
}

const INJECTABLE_FILE = /\.(?:m?js|css)$/i
// The calls whose file list may be a value, each with the properties that
// hold a list of paths and the ones that hold a single path.
const OPEN_INJECTION_CALLS = [
  {
    call: /\b(?:scripting|tabs)\s*\.\s*(?:executeScript|insertCSS)\s*\(/g,
    lists: ['files'],
    singles: ['file']
  },
  {
    call: /\bscripting\s*\.\s*registerContentScripts\s*\(/g,
    lists: ['js', 'css'],
    singles: []
  }
]

// The text of a property value: up to the comma or the bracket that ends it.
function propertyValueFrom(text: string, from: number): string {
  let depth = 0

  for (let i = from; i < text.length; i++) {
    const char = text[i]

    if (char === '"' || char === "'" || char === '`') {
      i = skipString(text, i, text.length)
    } else if (char === '(' || char === '[' || char === '{') {
      depth++
    } else if (char === ')' || char === ']' || char === '}') {
      if (depth === 0) return text.slice(from, i)

      depth--
    } else if (char === ',' && depth === 0) {
      return text.slice(from, i)
    }
  }

  return text.slice(from)
}

// Whether the value of a files property is a list this trace can read:
// strings and constants that stand for strings, and nothing else.
function isReadableFileList(
  value: string,
  lookup: LiteralLookup,
  at: number
): boolean {
  const trimmed = value.trim()

  if (trimmed.startsWith('[')) {
    const list = readBalancedLiteral(trimmed, 0)
    if (list == null) return false

    return splitTopLevelArgs(list.slice(1, -1)).every(
      (element) =>
        !element.trim() ||
        pureStringLiteral(element) != null ||
        constantStrings(lookup, element, at) != null
    )
  }

  if (!isConstantReference(trimmed)) return false

  const found = lookup(trimmed, at)

  return Boolean(found && stringElements(found, true))
}

// Whether an injection call of the source takes its files from a value the
// trace cannot read, such as a parameter of the function that makes the call.
function hasOpenInjectionCall(code: string, lookup: LiteralLookup): boolean {
  for (const {call, lists, singles} of OPEN_INJECTION_CALLS) {
    for (const match of code.matchAll(call)) {
      const at = match.index
      const args = readBalancedArgs(code, at + match[0].length - 1)
      if (args == null) continue

      for (const prop of [...lists, ...singles]) {
        const list = lists.includes(prop)
        const readable = (value: string) =>
          list
            ? isReadableFileList(value, lookup, at)
            : pureStringLiteral(value) != null ||
              constantStrings(lookup, value, at) != null
        const key = new RegExp(`(?<![\\w$.])["']?${prop}["']?\\s*:\\s*`, 'g')
        const shorthand = new RegExp(`[{,]\\s*${prop}\\s*(?=[,}])`)

        for (const found of args.matchAll(key)) {
          const value = propertyValueFrom(args, found.index + found[0].length)

          if (!readable(value)) return true
        }

        if (shorthand.test(args) && !readable(prop)) return true
      }
    }
  }

  return false
}

// The scripts and sheets a source spells as plain strings, when one of its
// injection calls takes its files from a value. An import names a module.
export function extractOpenInjectionPaths(
  source: string,
  readImported?: ImportedModuleReader
): string[] {
  if (!INJECTION_CALL.test(source)) return []

  const code = blankComments(source)

  if (!hasOpenInjectionCall(code, literalLookup(code, readImported))) return []

  return injectablePathStrings(code)
}

// Every string of a source that reads as the path of a script or a sheet.
function injectablePathStrings(code: string): string[] {
  const imported = new Set(collectModuleSpecifiers(code))

  return [
    ...new Set(
      extractPathLiterals(code).filter(
        (literal) =>
          INJECTABLE_FILE.test(literal.split(/[?#]/)[0]) &&
          !/^(?:[a-z][\w+.-]*:|\/\/)/i.test(literal) &&
          !imported.has(literal)
      )
    )
  ]
}

// The list an open call injects is often built in another file and sent
// over a message, so that file's strings count once some call is open.
function injectablePathStringsOf(file: string): string[] {
  const source = readScriptText(file)
  if (!source || !/\.(?:m?js|css)["'`]/.test(source)) return []

  return injectablePathStrings(blankComments(source))
}

// The bases that all resolve to the asset's own URL at run time.
function isOwnLocationBase(expression: string): boolean {
  const base = expression.trim()

  return (
    /^(?:self\.|window\.|globalThis\.)?location(?:\.href)?$/.test(base) ||
    base === 'document.baseURI' ||
    base === 'import.meta.url'
  )
}

// A name a server runs is a route of some site, never a file an extension
// ships, so a miss on one is no missing file.
const SERVER_ENDPOINT = /\.(?:php\d?|aspx?|ashx|asmx|jspx?|cgi|do|action|cfm)$/i

// Extract string-literal URLs loaded via same-origin request APIs: fetch(),
// xhr.open(method, url), new URL(url, own-location base). Computed args skip.
function extractFetchedFileLiterals(source: string): string[] {
  const code = blankComments(source)
  const literals: string[] = []
  let match: RegExpExecArray | null

  // fetch("data/config.json"), first argument only.
  const fetchRe = /\bfetch\s*\(/g

  while ((match = fetchRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const [first] = splitTopLevelArgs(args)
    const literal = first == null ? null : pureStringLiteral(first)
    if (literal != null) literals.push(literal)
  }

  // xhr.open("GET", "data/config.json"), requiring a string-literal HTTP
  // method keeps window.open(...) and user methods named open() out.
  const openRe = /\bopen\s*\(/g

  while ((match = openRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const parts = splitTopLevelArgs(args)
    if (parts.length < 2) continue

    const method = pureStringLiteral(parts[0])

    if (
      !method ||
      !/^(?:GET|POST|PUT|DELETE|HEAD|PATCH|OPTIONS)$/i.test(method)
    ) {
      continue
    }

    const literal = pureStringLiteral(parts[1])
    if (literal != null) literals.push(literal)
  }

  // new URL("data/x.json", import.meta.url | location | document.baseURI),
  // the allowlisted bases all resolve to the asset's own URL at runtime.
  const urlRe = /\bnew\s+URL\s*\(/g

  while ((match = urlRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const parts = splitTopLevelArgs(args)
    if (parts.length !== 2) continue

    if (!isOwnLocationBase(parts[1])) continue

    const literal = pureStringLiteral(parts[0])
    if (literal != null) literals.push(literal)
  }

  return literals
}

// What stands right before a string that a getURL call takes, and before
// one set as an element's src or href.
export const OPENS_GET_URL = /\bruntime\s*\??\.\s*getURL\(\s*$/
export const SETS_ELEMENT_ADDRESS = /\.(?:src|href)\s*=(?!=)\s*$/
// And before one a script writes as the src, href or poster of a tag.
const WRITES_MARKUP_ADDRESS = /\s(?:src|href|poster)\s*=\s*\\?$/

// The paths a script spells only right after what `opener` matches. Read in
// one pass over the text: a search per path took a minute on a 3 MB bundle.
export function pathsEveryMentionFollows(
  text: string,
  literals: string[],
  opener: RegExp
): string[] {
  const wanted = new Set(literals.filter(Boolean))
  if (wanted.size === 0) return []

  const lengths = [...new Set([...wanted].map((literal) => literal.length))]
  const starts = new Set([...wanted].map((literal) => literal[0]))
  const seen = new Map<string, boolean>()
  const quote = /["'`]/g

  while (quote.exec(text)) {
    const at = quote.lastIndex
    if (!starts.has(text[at])) continue

    let before: boolean | undefined

    for (const length of lengths) {
      const literal = text.substr(at, length)
      if (!wanted.has(literal) || seen.get(literal) === false) continue

      before ??= opener.test(text.slice(Math.max(0, at - 64), at - 1))
      seen.set(literal, before)
    }
  }

  return literals.filter((literal) => seen.get(literal) === true)
}

// The scripts of background.scripts run in a page the browser generates at
// the root, so a relative path in them is read from there, not background/.
function ownAddressOf(run: TraceRun, assetName: string): string {
  if (assetName === EMITTED_BACKGROUND_SCRIPTS_PATH) return ''

  // A file the worker imports reads its paths from where the worker sits.
  return run.workerScope.has(assetName) ? EMITTED_WORKER_PATH : assetName
}

// A whole string set as an element's src or href, which the browser reads
// against the page and never against the root of the extension.
const ELEMENT_ADDRESS_ASSIGNMENT =
  /\.(?:src|href)\s*=(?!=)\s*(["'])((?:(?!\1)[^\\\n])+)\1\s*(?=[;,)}\n]|$)/g

const OWN_FETCH_CALL =
  /(?<![\w$.])(?:(?:self|window|globalThis)\s*\.\s*)?fetch\s*\(/g
// A script that declares a fetch of its own may read a path any way it likes.
const DECLARES_FETCH =
  /\b(?:function|const|let|var|class)\s+fetch\b|(?<![\w$.])fetch\s*=(?!=)/

// Paths handed straight to the browser's own fetch or to a URL built on the
// script's address, both read against where the script or its page sits.
export function extractOwnAddressLiterals(source: string): string[] {
  const code = blankComments(source)
  const literals: string[] = []
  let match: RegExpExecArray | null

  if (!DECLARES_FETCH.test(code)) {
    OWN_FETCH_CALL.lastIndex = 0

    while ((match = OWN_FETCH_CALL.exec(code))) {
      const args = readBalancedArgs(code, match.index + match[0].length - 1)
      if (args == null) continue

      const [first] = splitTopLevelArgs(args)
      const literal = first == null ? null : pureStringLiteral(first)
      if (literal != null) literals.push(literal)
    }
  }

  const urlRe = /\bnew\s+URL\s*\(/g

  while ((match = urlRe.exec(code))) {
    const args = readBalancedArgs(code, match.index + match[0].length - 1)
    if (args == null) continue

    const parts = splitTopLevelArgs(args)
    if (parts.length !== 2 || !isOwnLocationBase(parts[1])) continue

    const literal = pureStringLiteral(parts[0])
    if (literal != null) literals.push(literal)
  }

  ELEMENT_ADDRESS_ASSIGNMENT.lastIndex = 0

  while ((match = ELEMENT_ADDRESS_ASSIGNMENT.exec(code))) {
    literals.push(match[2])
  }

  return literals
}

type ReferenceForm = 'own' | 'root'

// What every mention of a path in one script proves: read against the
// script's address, or handed to getURL. A table or a variable proves neither.
export function provenReferenceForms(
  source: string,
  literals: string[],
  surfaces: Array<{literal: string; form: ReferenceForm | 'unknown'}> = []
): Map<string, ReferenceForm> {
  const tally = (values: string[]) => {
    const counts = new Map<string, number>()

    for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1)

    return counts
  }

  const handedTo = (form: ReferenceForm) =>
    surfaces.filter((ref) => ref.form === form).map((ref) => ref.literal)
  const own = tally([...extractOwnAddressLiterals(source), ...handedTo('own')])
  const root = tally([...extractGetURLLiterals(source), ...handedTo('root')])
  const forms = new Map<string, ReferenceForm>()

  for (const [literal, total] of tally(literals)) {
    const asOwn = own.get(literal) ?? 0
    const asRoot = root.get(literal) ?? 0

    if (asOwn === total && asRoot === 0) forms.set(literal, 'own')
    else if (asRoot === total && asOwn === 0) forms.set(literal, 'root')
  }

  return forms
}

// Reduce a same-origin URL literal to a filesystem-joinable path (query and
// hash stripped), or null for remote/other-scheme references.
function fetchLiteralToFsPath(literal: string): string | null {
  const trimmed = literal.trim()
  if (!trimmed) return null
  if (/^[a-zA-Z][\w+.-]*:/.test(trimmed)) return null
  if (trimmed.startsWith('//')) return null

  const noQuery = trimmed.split(/[?#]/)[0]

  return noQuery ? unixify(noQuery) : null
}
