// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {
  type Configuration,
  LightningCssMinimizerRspackPlugin,
  SwcJsMinimizerRspackPlugin
} from '@rspack/core'
import {FileEventAssistPlugin} from './dev-server/file-event-assist'
import {makeSanitizedConsole} from './lib/branding'
import {codedError} from './lib/coded-error'
import {recordCodedWarning} from './lib/coded-warnings'
import {resolveCompanionExtensionDirs} from './lib/companion-extensions/resolve-dirs'
import {cssMinimizerOptions} from './lib/css-minimizer-options'
import {resolveDevelopInstallRoot} from './lib/develop-context'
import {
  companionsLoadedNotice,
  computeExtensionsToLoad,
  isFirstCompanionsNotice,
  isFirstCompanionWarning,
  unresolvedNamedCompanions
} from './lib/extensions-to-load'
import {ForgetResolvedModuleFolders} from './lib/forget-resolved-module-folders'
import {readManifest} from './lib/manifest/source-manifest'
import {filterKeysForThisBrowser} from './lib/manifest-utils'
import * as messages from './lib/messages'
import {
  CODES,
  debugLine,
  humanLine,
  humanWarn,
  isDebug,
  prints,
  stripChannelPrefix,
  warnLine
} from './lib/messaging'
import {
  installedPackageDir,
  MissingReferenceWatch
} from './lib/missing-reference-watch'
import {asAbsolute, getDirs, toPosixPath} from './lib/paths'
import type {ProjectStructure} from './lib/project'
import {sessionStateDir} from './lib/session-paths'
import {sourceMapModuleName} from './lib/source-map-module-names'
import {publicResolveRoots} from './lib/special-folders/resolve-public-folder'
import {defaultSplitChunks} from './lib/split-chunks'
import {diagnosticsHaveColor} from './lib/stats-handler'
import {resolveTranspilePackageDirs} from './lib/transpile-packages'
import {UnresolvedCssUrlRefs} from './lib/unresolved-css-url-refs'
import {CompatibilityPlugin, polyfillAlias} from './plugin-compatibility'
import {CompilationPlugin} from './plugin-compilation'
import {GuardedImportHintPlugin} from './plugin-compilation/guarded-import-hint'
import {HiddenPackageSubpathPlugin} from './plugin-compilation/hidden-package-subpath'
import {
  NodeBuiltinsPlugin,
  nodeBuiltinName
} from './plugin-compilation/node-builtins'
import {NodeToolingLeftOut} from './plugin-compilation/node-tooling-left-out'
import {OneDiagnosticPerLocationPlugin} from './plugin-compilation/one-diagnostic-per-location'
import {PackageRootQueryPlugin} from './plugin-compilation/package-root-query'
import {PnpSharedCachePlugin} from './plugin-compilation/pnp-shared-cache'
import {UnresolvedBareRequires} from './plugin-compilation/unresolved-bare-requires'
import {CssPlugin} from './plugin-css'
import {JsFrameworksPlugin} from './plugin-js-frameworks'
import {PerfBudgetsPlugin} from './plugin-perf-budgets'
import {ReadyContractPlugin} from './plugin-ready-contract'
import {PageReloadPlugin, ReloadPlugin} from './plugin-reload'
import {isReloadSession} from './plugin-reload/reload-session'
import {SpecialFoldersPlugin} from './plugin-special-folders'
import {StaticAssetsPlugin} from './plugin-static-assets'
import {WebExtensionPlugin} from './plugin-web-extension'
import {SetupChunkLoadingTarget} from './plugin-web-extension/feature-chunk-loading'
import {findMistypedManifestFields} from './plugin-web-extension/feature-manifest/manifest-lib/sanitize-fatal-shapes'
import {manifestFieldMistyped} from './plugin-web-extension/feature-manifest/messages'
import {WarnManifestV2OnChromium} from './plugin-web-extension/feature-manifest/steps/warn-mv2-on-chromium'
import {isCanonicalContentScriptEntryName} from './plugin-web-extension/feature-scripts/contracts'
import type {WebpackConfigOptions} from './types'

export default function webpackConfig(
  projectStructure: ProjectStructure,
  devOptions: WebpackConfigOptions
): Configuration {
  const {manifestPath} = projectStructure
  const {packageJsonDir} = getDirs(projectStructure)

  // Dev instrumentation follows the command, not the mode: `extension dev`
  // is a session, `extension build --mode development` is a shippable
  // artifact that must carry the author's manifest and no reload client.
  // A caller naming no command keeps the mode as its signal.
  const devSession = devOptions.metadataCommand
    ? devOptions.metadataCommand === 'dev'
    : (devOptions.mode || 'development') === 'development'
  // The record of the session that builds this config, when one does.
  const session = devOptions.session

  let rawManifest: unknown

  try {
    rawManifest = readManifest(manifestPath, {browser: devOptions.browser})
  } catch (error) {
    throw codedError(
      CODES.E_MANIFEST_INVALID,
      messages.manifestInvalidJson(manifestPath, error)
    )
  }

  const manifest = filterKeysForThisBrowser(
    rawManifest as Parameters<typeof filterKeysForThisBrowser>[0],
    devOptions.browser
  )
  // Entry discovery reads a mistyped field as empty, and an MV3 service worker
  // with no entry then fails inside the target plugin with no field named.
  const mistypedFields = findMistypedManifestFields(
    manifest as Parameters<typeof findMistypedManifestFields>[0]
  )

  if (mistypedFields.length > 0) {
    throw codedError(
      CODES.E_MANIFEST_INVALID,
      mistypedFields
        .map((entry) =>
          manifestFieldMistyped(entry.field, entry.expected, entry.received)
        )
        .join('\n\n')
    )
  }

  const primaryExtensionOutputDir = asAbsolute(
    path.isAbsolute(devOptions.output.path)
      ? devOptions.output.path
      : path.resolve(packageJsonDir, devOptions.output.path)
  )

  // One-shot builds emit into a staging sibling that is renamed into place;
  // ready.json must advertise the promoted dist path, not the staging dir.
  const publishedExtensionOutputDir = devOptions.output.finalPath
    ? asAbsolute(
        path.isAbsolute(devOptions.output.finalPath)
          ? devOptions.output.finalPath
          : path.resolve(packageJsonDir, devOptions.output.finalPath)
      )
    : primaryExtensionOutputDir

  // Every session that loads companions compiles through here, so a named
  // one that is left out is said once, however often the session restarts.
  for (const companion of unresolvedNamedCompanions({
    projectRoot: packageJsonDir,
    resolved: devOptions.extensions
  })) {
    if (!isFirstCompanionWarning(companion.manifestPath)) continue

    recordCodedWarning(
      CODES.W_COMPANION_EXTENSION_PATH,
      stripChannelPrefix(companion.frame)
    )

    humanWarn(companion.frame)
  }

  const companionUnpackedExtensionDirs = resolveCompanionExtensionDirs({
    projectRoot: packageJsonDir,
    config: devOptions.extensions,
    browser: devOptions.browser,
    manifestPath,
    // The runner plugin is handed over only by a session that opens a browser.
    launchesBrowser: Boolean(devOptions.browsersPlugin)
  })

  const unpackedExtensionDirsToLoad = computeExtensionsToLoad(
    // IMPORTANT: __dirname changes after publishing (compiled output in dist/).
    // Anchor at the develop package root so companion extensions stay stable.
    path.resolve(__dirname, '..'),
    devOptions.mode,
    devOptions.browser,
    primaryExtensionOutputDir,
    companionUnpackedExtensionDirs,
    manifestPath
  )

  // Only a session that opens a browser loads a companion into anything.
  if (devOptions.browsersPlugin) {
    const notice = companionsLoadedNotice({
      projectRoot: packageJsonDir,
      browser: devOptions.browser,
      companionDirs: companionUnpackedExtensionDirs,
      userExtensionOutputPath: primaryExtensionOutputDir,
      config: devOptions.extensions
    })

    if (notice && isFirstCompanionsNotice(packageJsonDir, notice)) {
      humanLine(notice)
    }
  }

  const debug = isDebug()
  const transpilePackageDirs = resolveTranspilePackageDirs(
    packageJsonDir,
    devOptions.transpilePackages
  )

  if (debug) {
    debugLine(
      messages.debugBrowser(
        devOptions.browser,
        devOptions.chromiumBinary,
        devOptions.geckoBinary
      )
    )

    debugLine(messages.debugContextPath(packageJsonDir))
    debugLine(messages.debugOutputPath(primaryExtensionOutputDir))
    debugLine(messages.debugExtensionsToLoad(unpackedExtensionDirsToLoad))

    if (
      typeof devOptions.extensions !== 'undefined' &&
      companionUnpackedExtensionDirs.length === 0
    ) {
      warnLine(messages.noCompanionExtensionsResolved())
    }
  }

  // CSS url() refs that resolve to nothing, collected by the `externals`
  // resolver below and reported as dead references, left verbatim.
  const unresolvedCssUrlRefs = new UnresolvedCssUrlRefs()

  // Bare require() calls that resolve to no module (dead server-runtime paths
  // in vendored scripts): collected below and warned, left verbatim in output.
  const unresolvedBareRequires = new UnresolvedBareRequires()
  const nodeToolingLeftOut = new NodeToolingLeftOut(packageJsonDir)

  // Both kinds of reference above name a target that may be written later,
  // which a dev session has to notice: see MissingReferenceWatch.
  const missingReferences = new MissingReferenceWatch()

  // Node builtins stubbed via `resolve.fallback` below. The raw externals
  // resolver does not apply fallback, so the bare-require tolerance skips these.
  const nodeFallbacks: Record<string, false> = {
    crypto: false,
    fs: false,
    path: false
  }

  const plugins: NonNullable<Configuration['plugins']> = [
    new CompilationPlugin({
      manifestPath,
      browser: devOptions.browser,
      define: devOptions.define,
      zip: devOptions.zip === true,
      zipSource: devOptions.zipSource === true,
      zipFilename: devOptions.zipFilename,
      zipDir: devOptions.zipDir,
      zipSourceInclude: devOptions.zipSourceInclude,
      zipSourceExclude: devOptions.zipSourceExclude,
      session,
      command: devOptions.metadataCommand,
      browserLaunchEnabled: session
        ? session.launchEnabled
        : !devOptions.noBrowser
    }),
    new StaticAssetsPlugin(),
    new CssPlugin({
      manifestPath,
      browser: devOptions.browser,
      registerCssPropertiesOnPage: devOptions.registerCssPropertiesOnPage
    }),
    new JsFrameworksPlugin({
      manifestPath,
      browser: devOptions.browser,
      mode: devOptions.mode,
      transpilePackages: devOptions.transpilePackages,
      define: devOptions.define,
      hotRefresh: isReloadSession(devOptions.mode, devSession)
    }),
    new CompatibilityPlugin({
      manifestPath,
      browser: devOptions.browser,
      polyfill: devOptions.polyfill,
      devSession,
      command:
        devOptions.metadataCommand === 'dev' ||
        devOptions.metadataCommand === 'start' ||
        devOptions.metadataCommand === 'build'
          ? devOptions.metadataCommand
          : undefined
    }),
    // The page side of reload registers first: it adds to the pages as
    // WebExtensionPlugin declares them.
    new PageReloadPlugin({
      manifestPath,
      browser: devOptions.browser,
      devSession,
      session
    }),
    new WebExtensionPlugin({
      manifestPath,
      browser: devOptions.browser,
      define: devOptions.define,
      devSession,
      zip: devOptions.zip === true || devOptions.zipSource === true
    }),
    // Dev-session reload/HMR strategy. Must register AFTER WebExtensionPlugin,
    // whose declared entries it decorates. No-ops outside `extension dev`.
    new ReloadPlugin({
      manifestPath,
      browser: devOptions.browser,
      devSession,
      session
    }),
    // rspack's own loader appends a <script> to the host page, which never
    // reaches an isolated world. Every build installs this target, and a dev
    // session asks it for the message fallback.
    new SetupChunkLoadingTarget({
      manifestPath,
      browser: devOptions.browser
    }),
    new SpecialFoldersPlugin({
      manifestPath,
      browser: devOptions.browser,
      folders: devOptions.folders,
      include: devOptions.include,
      exclude: devOptions.exclude
    }),
    // Extension-aware per-category performance budgets. Replaces rspack's
    // stock single-threshold `performance.hints`, disabled below.
    new PerfBudgetsPlugin({
      budgets: devOptions.perfBudgets,
      browser: String(devOptions.browser || 'chrome')
    }),
    unresolvedCssUrlRefs,
    missingReferences,
    new NodeBuiltinsPlugin(),
    new GuardedImportHintPlugin(),
    new HiddenPackageSubpathPlugin(),
    new PnpSharedCachePlugin(),
    new PackageRootQueryPlugin(),
    new OneDiagnosticPerLocationPlugin(),
    // A watch session sees an edit when the file reports it, not when a busy
    // macOS gets to the folder event. Inert outside a watch.
    new FileEventAssistPlugin(),
    // The require stays verbatim in the bundle, matching how Chrome loads it.
    unresolvedBareRequires,
    nodeToolingLeftOut,
    new ForgetResolvedModuleFolders(),
    new WarnManifestV2OnChromium({
      manifest: manifest as Record<string, unknown> | undefined,
      browser: String(devOptions.browser)
    })
  ]

  // The readiness contract (ready.json + events.ndjson) is written in ALL dev
  // modes, not just --no-browser: logs --follow and act verbs discover it there.
  plugins.push(
    new ReadyContractPlugin({
      packageJsonDir,
      browser: devOptions.browser,
      mode: devOptions.mode,
      // Real command provenance: without it a one-shot `extension build`
      // receipt claims "start" (derived from mode: production).
      command: devOptions.metadataCommand,
      outputPath: publishedExtensionOutputDir,
      manifestPath,
      session,
      instanceExplicit: devOptions.instanceExplicit,
      controlPortUnavailableReason: devOptions.controlPortUnavailableReason,
      controlPath: devOptions.controlPath,
      logsPath: devOptions.logsPath,
      // Everything loaded besides the user's extension, recorded in ready.json
      // so consumers never hardcode the companion extension ids.
      managedExtensionDirs: unpackedExtensionDirsToLoad.filter(
        (dir) => path.resolve(dir) !== path.resolve(primaryExtensionOutputDir)
      ),
      launchFollows: devOptions.launchFollows,
      // The Firefox launcher stamps the RDP port after the compile, so a dev
      // contract with a browser ahead holds ready until it does.
      readyAwaitsRdpPort: Boolean(devOptions.browsersPlugin),
      // The Chromium launcher stamps the browser and its CDP port the same
      // way, and a plugin that says when it came back ends the wait.
      readyAwaitsCdpPort:
        typeof devOptions.browsersPlugin?.setLaunchSettledListener ===
        'function',
      readyAwaitsExecutor: devOptions.readyAwaitsExecutor
    })
  )

  if (devOptions.browsersPlugin) {
    const browsersPlugin = devOptions.browsersPlugin
    browsersPlugin.extensionsToLoad = unpackedExtensionDirsToLoad
    plugins.push(browsersPlugin)
  }

  // A top-level resolve list without '...' wipes rspack's per-type defaults,
  // so every dependency type is restated here, the mode condition included.
  const modeCondition =
    (devOptions.mode || 'development') === 'production'
      ? 'production'
      : 'development'
  const importResolve = {
    conditionNames: ['browser', 'import', 'module', modeCondition, 'default']
  }
  const requireResolve = {
    conditionNames: ['browser', 'require', 'module', modeCondition, 'default']
  }
  const cssImportResolve = {
    conditionNames: [modeCondition, 'style'],
    extensions: ['.css'],
    mainFields: ['style', '...']
  }

  return {
    mode: devOptions.mode || 'development',
    entry: {},
    target: 'web',
    // chrome-extension:// and moz-extension:// URLs are runtime self-references
    // the browser resolves; mark external so the bundler leaves them verbatim.
    externals: [
      (
        {
          request,
          dependencyType,
          context,
          contextInfo,
          getResolve
        }: {
          request?: string
          dependencyType?: string
          context?: string
          contextInfo?: {issuer: string}
          getResolve?: () => (
            context: string,
            request: string,
            callback: (err?: Error | null, result?: string | false) => void
          ) => void
        },
        callback: (err?: null, result?: string, type?: string) => void
      ) => {
        if (typeof request !== 'string') return callback()

        if (/^(chrome|moz)-extension:|^safari-web-extension:/i.test(request)) {
          // Runtime extension-URL self-references: `asset` external emits the
          // request verbatim. Safari's safari-web-extension: scheme counts too.
          return callback(null, request, 'asset')
        }

        // Only an import() with a computed path asks for a relative file
        // with no issuer. A Node.js tool it reaches answers with nothing.
        if (
          contextInfo?.issuer === '' &&
          context &&
          request.startsWith('.') &&
          nodeToolingLeftOut.leavesOut(
            path.resolve(context, request.split(/[?#]/)[0])
          )
        ) {
          return callback(null, 'undefined', 'var')
        }

        // An import() whose whole path is computed takes in every file of
        // its folder. A page there is no module, so it answers with nothing.
        if (
          contextInfo?.issuer === '' &&
          request.startsWith('.') &&
          /\.html?$/i.test(request.split(/[?#]/)[0])
        ) {
          return callback(null, 'undefined', 'var')
        }

        // A CSS url()/new URL() to an asset missing on disk: leave it verbatim
        // instead of failing, recorded so it is reported as a dead reference.
        if (
          dependencyType === 'url' &&
          context &&
          !/^[a-z][\w+.-]*:/i.test(request) && // no scheme (data:, http:, …)
          !/^[/#]/.test(request) && // not root-absolute or a bare fragment
          !request.startsWith('//')
        ) {
          const assetPath = request.split(/[?#]/)[0]

          try {
            if (assetPath && !fs.existsSync(path.resolve(context, assetPath))) {
              const leaveUnresolved = () => {
                unresolvedCssUrlRefs.record(request, contextInfo?.issuer || '')
                missingReferences.record(
                  path.resolve(context, assetPath),
                  contextInfo?.issuer
                )

                callback(null, request, 'asset')
              }

              // A bare specifier can name a file inside a package, which is
              // on disk where only the bundler's own resolver looks.
              if (
                assetPath.startsWith('.') ||
                typeof getResolve !== 'function'
              ) {
                return leaveUnresolved()
              }

              getResolve()(context, request, (err, result) => {
                // `false` is an alias to the empty module, which is resolved.
                if (err || (!result && result !== false)) leaveUnresolved()
                else callback()
              })

              return
            }
          } catch {
            // Fall through to default resolution on any fs error.
          }
        }

        // Bare require() that resolves nowhere: externalize as 'commonjs' so the
        // bundle keeps it verbatim like Chrome; EXTENSION_STRICT_REFS restores the error.
        // require('node:os') is require('os'): one lookup and one outcome.
        const bareRequest =
          (request.startsWith('node:') && nodeBuiltinName(request)) || request

        if (
          dependencyType === 'commonjs' &&
          context &&
          typeof getResolve === 'function' &&
          process.env.EXTENSION_STRICT_REFS !== 'true' &&
          !(bareRequest in nodeFallbacks) && // resolve.fallback owns these
          !/^[a-z][\w+.-]*:/i.test(bareRequest) && // no scheme (data:, …)
          !bareRequest.startsWith('.') &&
          !bareRequest.startsWith('/') &&
          !path.isAbsolute(bareRequest)
        ) {
          const resolve = getResolve()
          resolve(context, bareRequest, (err, result) => {
            // An alias to `false` resolves to rspack's empty module: leaving
            // it to the bundler is what keeps the require() out of the output.
            if (err || (!result && result !== false)) {
              unresolvedBareRequires.record(request, contextInfo?.issuer || '')

              missingReferences.record(
                installedPackageDir(packageJsonDir, bareRequest),
                contextInfo?.issuer
              )

              callback(null, request, 'commonjs')
            } else {
              callback()
            }
          })

          return
        }

        callback()
      }
    ] as Configuration['externals'],
    context: packageJsonDir,
    // "module" keeps every loader map (swc, the content-script wrapper, the
    // classic concat map) so the emitted maps describe the author's source,
    // not the transpiled text; a cheap devtool discarded them all. No eval
    // variant on either manifest version, so the bundle runs under the
    // author's own CSP.
    devtool:
      (devOptions.mode || 'development') === 'production'
        ? devOptions.sourceMaps === true
          ? 'source-map'
          : false
        : 'cheap-module-source-map',
    output: {
      clean: devOptions.output.clean,
      path: primaryExtensionOutputDir,
      publicPath: '/',
      devtoolModuleFilenameTemplate: sourceMapModuleName(
        resolveDevelopInstallRoot(),
        packageJsonDir
      ),
      filename:
        (devOptions.mode || 'development') === 'development' &&
        devOptions.hashContentScripts !== false
          ? (pathData: {chunk?: {name?: string}}) => {
              const chunkName = pathData.chunk?.name

              if (
                typeof chunkName === 'string' &&
                isCanonicalContentScriptEntryName(chunkName)
              ) {
                return `${chunkName}.[contenthash:8].js`
              }

              return '[name].js'
            }
          : '[name].js',
      // CSS output naming (cssFilename, cssChunkFilename) is owned by
      // CssPlugin, see plugin-css/index.ts.
      environment: {
        bigIntLiteral: true,
        dynamicImport: true
      }
    },
    watchOptions: {
      // Ignore paths by SEGMENT, never by substring: a path merely containing
      // "dist" must stay watched or the dev session silently never recompiles.
      ignored: [
        // Setting this replaces the bundler's default, which is where .git
        // was ignored: a commit or a fetch is not a source change.
        '**/.git/**',
        // When transpiling workspace packages from node_modules symlinks, avoid
        // blanket node_modules ignore so edits from those packages can trigger HMR.
        ...(transpilePackageDirs.length > 0 ? [] : ['**/node_modules/**']),
        `${toPosixPath(primaryExtensionOutputDir)}/**`,
        `${toPosixPath(path.join(packageJsonDir, 'dist'))}/**`,
        // These two folders get written by the session itself, under a root a
        // special folder setting can point at. Named without a globstar so the
        // folder itself is ignored too: a file created right under it changes
        // the folder, which `/**` lets through.
        toPosixPath(path.join(packageJsonDir, 'dist')),
        toPosixPath(sessionStateDir(packageJsonDir)),
        '**/extension-js/profiles/**'
      ],
      ...(process.env.EXTENSION_WATCH_POLL === 'true'
        ? {
            poll: parseInt(
              String(process.env.EXTENSION_WATCH_POLL_INTERVAL || '1000'),
              10
            )
          }
        : {}),
      aggregateTimeout: 200
    },
    resolve: {
      // Prefer browser fields and conditions; avoid Node-targeted builds
      mainFields: ['browser', 'module', 'main'],
      // ESM imports get `import`, CJS requires get `require`: using `import`
      // for a CJS require() returns an ESM namespace the caller cannot invoke.
      conditionNames: [
        'browser',
        'import',
        'require',
        'module',
        modeCondition,
        'default'
      ],
      byDependency: {
        esm: importResolve,
        wasm: importResolve,
        loaderImport: importResolve,
        worker: importResolve,
        commonjs: requireResolve,
        amd: requireResolve,
        loader: requireResolve,
        unknown: requireResolve,
        'css-import': cssImportResolve,
        'css-import-local-module': cssImportResolve,
        'css-import-global-module': cssImportResolve
      },
      alias: polyfillAlias({
        polyfill: devOptions.polyfill,
        browser: devOptions.browser,
        context: packageJsonDir
      }),
      aliasFields: ['browser'],
      fallback: nodeFallbacks,
      modules:
        projectStructure.packageJsonPath || projectStructure.denoJsonPath
          ? [
              'node_modules',
              path.join(packageJsonDir, 'node_modules'),
              path.join(process.cwd(), 'node_modules')
            ]
          : ['node_modules', path.join(process.cwd(), 'node_modules')],
      // Root-absolute url(/img/x.png) in compiled CSS is a module request;
      // `roots` maps it: public/ first, then the manifest dir (not always
      // package root), then next-to-manifest public/ for src layouts.
      roots: publicResolveRoots(packageJsonDir, manifestPath),
      // TS NodeNext specifiers name the EMITTED file (./env.js) while source is
      // ./env.ts. Prefer TS sources for .js, falling back to a real .js sibling.
      extensionAlias: {
        '.js': ['.ts', '.tsx', '.js', '.jsx'],
        '.mjs': ['.mts', '.mjs'],
        '.cjs': ['.cts', '.cjs']
      },
      extensions: [
        '.js',
        '.cjs',
        '.mjs',
        '.jsx',
        '.ts',
        '.mts',
        '.cts',
        '.tsx',
        '.json',
        '.svelte',
        '.vue'
      ]
    },
    node: {
      __dirname: false,
      // EnvPlugin defines the free variable `global` as globalThis, so rspack
      // injects no global helper. That helper's Function("return this")
      // fallback fails the addons.mozilla.org store check.
      global: false
    },
    resolveLoader: {
      // A loader named through a node_modules symlink (pnpm, npm link) keeps
      // that name: its real location would otherwise enter the module ids.
      symlinks: false,
      // Bundled preprocessor loaders resolve by bare name: project copy wins,
      // then extension-develop's own and hoisted node_modules (no upward walk).
      modules: [
        'node_modules',
        path.join(packageJsonDir, 'node_modules'),
        ...(() => {
          const developRoot = resolveDevelopInstallRoot()
          if (!developRoot) return []

          return [
            path.join(developRoot, 'node_modules'),
            path.dirname(developRoot)
          ]
        })()
      ],
      extensions: [
        '.js',
        '.cjs',
        '.mjs',
        '.jsx',
        '.ts',
        '.mts',
        '.tsx',
        '.json'
      ]
    },
    module: {
      // The `config` hook runs before any plugin attaches a rule, so it gets
      // a list it can push to. The built-in rules join it afterwards.
      rules: [],
      // Allow CSS Modules default imports in addition to namespace and named
      // imports. See https://rspack.dev/guide/tech/css#css-modules
      parser: {
        'css/auto': {
          namedExports: false
        },
        'css/module': {
          namedExports: false
        },
        // One level of named exports in every mode: production used to check
        // nested members, so `import * as c` then `c.list.filter` built in
        // dev and failed the production build.
        json: {
          exportsDepth: 1
        }
      }
    },
    plugins,
    // Be quiet about build internals; keep output user-focused.
    // We intentionally do not expose underlying bundler names.
    stats: {
      all: false,
      errors: true,
      warnings: true,
      colors: diagnosticsHaveColor(),
      errorDetails: false,
      moduleTrace: false,
      logging: 'none'
    },
    infrastructureLogging: {
      // Keep third-party/bundler/dev-server logs hidden by default
      // Only surface when explicitly requested for debugging
      level: !prints('error')
        ? 'none'
        : String(devOptions.mode) === 'development' &&
            prints('info') &&
            String(process.env.EXTENSION_VERBOSE || '').trim() === '1'
          ? 'info'
          : 'error',
      console: makeSanitizedConsole('Extension.js') as unknown as NonNullable<
        Configuration['infrastructureLogging']
      >['console']
    },
    performance: {
      // PerfBudgetsPlugin applies extension-aware per-category budgets. Disable
      // rspack's stock single-threshold hints to avoid overlapping warnings.
      hints: false
    },
    optimization: {
      // A failed compile must not overwrite the last-good build on disk: rspack
      // defaults to true outside production, which shipped error stubs to dist/.
      emitOnErrors: false,
      minimize: devOptions.mode === 'production' && devOptions.minify !== false,
      // The stock CSS minimizer also deletes CSS module classes no script
      // imports. Production keeps every rule development keeps, so it must not.
      minimizer: [
        // The SWC minifier inlines a single-use const across a delete of the same
        // property, so the read ran after the delete (2026-10-22). Keep both off.
        new SwcJsMinimizerRspackPlugin({
          extractComments: true,
          minimizerOptions: {
            compress: {reduce_vars: false, collapse_vars: false},
            // A page with no charset tag reads its script as Latin-1, so a
            // key the minifier unescaped into raw text is a syntax error there.
            format: {asciiOnly: true}
          }
        }),
        new LightningCssMinimizerRspackPlugin({
          removeUnusedLocalIdents: false,
          minimizerOptions: cssMinimizerOptions(rawManifest, devOptions.browser)
        })
      ],
      // Tree shaking runs in development as it does in production, so a
      // module a build would drop is already gone while editing.
      sideEffects: true,
      usedExports: 'global',
      // Concatenate modules in prod only: in dev, scope hoisting breaks
      // @rspack/plugin-react-refresh with a __webpack_module__ ReferenceError.
      concatenateModules: devOptions.mode === 'production',
      // HTML pages share the framework runtime and their common modules
      // through stable sibling files. Every other surface keeps one file.
      splitChunks: defaultSplitChunks(devOptions.browser),
      // A dev id hashes the module request, loader paths included, so dev file
      // names follow the install folder. Kept: a counted id moves with each import.
      moduleIds: devOptions.mode === 'production' ? 'natural' : 'deterministic',
      chunkIds: devOptions.mode === 'production' ? 'natural' : 'deterministic'
    },
    // The bundler ignores this flag now, and vue-loader still reads it to
    // hand a component's style blocks to the built-in CSS pipeline.
    experiments: {
      css: true
    }
  }
}
