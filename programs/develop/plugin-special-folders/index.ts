// ███████╗██████╗ ███████╗ ██████╗██╗ █████╗ ██╗      ███████╗ ██████╗ ██╗     ██████╗ ███████╗██████╗ ███████╗
// ██╔════╝██╔══██╗██╔════╝██╔════╝██║██╔══██╗██║      ██╔════╝██╔═══██╗██║     ██╔══██╗██╔════╝██╔══██╗██╔════╝
// ███████╗██████╔╝█████╗  ██║     ██║███████║██║█████╗█████╗  ██║   ██║██║     ██║  ██║█████╗  ██████╔╝███████╗
// ╚════██║██╔═══╝ ██╔══╝  ██║     ██║██╔══██║██║╚════╝██╔══╝  ██║   ██║██║     ██║  ██║██╔══╝  ██╔══██╗╚════██║
// ███████║██║     ███████╗╚██████╗██║██║  ██║███████╗ ██║     ╚██████╔╝███████╗██████╔╝███████╗██║  ██║███████║
// ╚══════╝╚═╝     ╚══════╝ ╚═════╝╚═╝╚═╝  ╚═╝╚══════╝ ╚═╝      ╚═════╝ ╚══════╝╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {Compilation, type Compiler, rspack} from '@rspack/core'
import {localeDirsWithoutMessages} from '../lib/get-locales'
import {debugLine, isDebug} from '../lib/messaging'
import {
  findPublicEnvFiles,
  findPublicLinksLeftOut,
  literalPathGlob,
  privateFileIgnoreGlobs
} from '../lib/public-private-files'
import {rememberPublicRoots} from '../lib/public-roots'
import {isInsidePath} from '../lib/real-path'
import {requestSessionRestart} from '../lib/session-restart-signal'
import {
  isEntryFolderFile,
  walkEntryFolder
} from '../lib/special-folders/entry-folders'
import {
  excludedFiles,
  foldersRoots,
  miscasedEntryFolders,
  publicFolderSetting,
  rememberExcludedFiles,
  rememberSpecialFoldersConfig
} from '../lib/special-folders/folders-config'
import {
  getSpecialFoldersDataForCompiler,
  walkedEntriesLeftOut,
  walkedEntryCollisions
} from '../lib/special-folders/get-data'
import {
  inspectPublicFolders,
  publicFolderExists
} from '../lib/special-folders/resolve-public-folder'
import {htmlPageEntries} from '../plugin-web-extension/shared/html-page-entries'
import {getResolvedManifestFieldsData} from '../plugin-web-extension/shared/manifest-fields'
import {
  rootAbsoluteRefsEmitterFor,
  runAfterRootAbsoluteRefs
} from '../plugin-web-extension/shared/root-absolute-refs-emitter'
import type {
  DevOptions,
  ExcludeFilesConfig,
  IncludeFilesConfig,
  SpecialFoldersConfig
} from '../types'
import {checkManifestInPublic} from './check-manifest-in-public'
import {
  explainPublicOutputCollision,
  publicFilesShadowedByEntries
} from './check-public-output-collision'
import {publicPageRefsMissing} from './check-public-page-refs'
import {HintImportOnlyScripts} from './hint-import-only-scripts'
import {IncludeFiles} from './include-files'
import * as messages from './messages'
import {PruneRemovedPublicFiles} from './prune-removed-public-files'
import {WarnUponFolderChanges} from './warn-upon-folder-changes'

// The env files a watch session already named, by public folder. It
// outlives a compiler, so a session restart does not say them again.
const saidEnvFiles = new Map<string, string>()

// The same for the links under public/ a session named as left out.
const saidPublicLinks = new Map<string, string>()

// The same for the public/ files an entry's output kept from the copy.
const saidShadowedPublic = new Map<string, string>()

// The same for the pages/ and scripts/ files a session named as left out.
const saidLeftOutScripts = new Map<string, string>()

// The same for the entry folders in another letter case and the entry names
// two files claim.
const saidEntryLayout = new Map<string, string>()

// The same for the pages a folder beside the manifest holds unbuilt.
const saidPagesBesideManifest = new Map<string, string>()
// The same for the files a public/ page loads that nothing ships.
const saidPublicPageRefs = new Map<string, string>()

interface SpecialFoldersPluginOptions {
  manifestPath: string
  browser?: DevOptions['browser']
  folders?: SpecialFoldersConfig
  include?: IncludeFilesConfig
  exclude?: ExcludeFilesConfig
}

// The source file of each page the build emits, from the list the page step
// emits them from. Read once a withheld ref asks, and once per compilation.
function pageSources(
  compiler: Compiler,
  manifestPath: string,
  browser: DevOptions['browser']
): (assetName: string) => string | undefined {
  let pages: Map<string, string> | undefined

  return (assetName) => {
    if (!pages) {
      const projectPath = compiler.options.context || path.dirname(manifestPath)
      const fields = getResolvedManifestFieldsData({
        manifestPath,
        browser,
        projectPath
      })
      const entries = htmlPageEntries({
        manifestPath,
        browser,
        projectPath,
        mode: compiler.options.mode,
        manifestHtml: fields.html,
        manifestScripts: fields.scripts,
        specialFolderPages: getSpecialFoldersDataForCompiler(compiler).pages
      })

      pages = new Map()

      for (const [feature, file] of Object.entries(entries)) {
        if (typeof file === 'string' && file) {
          pages.set(
            `${feature}.html`,
            path.resolve(path.dirname(manifestPath), file)
          )
        }
      }
    }

    return pages.get(assetName)
  }
}

export class SpecialFoldersPlugin {
  public static readonly name: string = 'plugin-special-folders'

  private readonly options: SpecialFoldersPluginOptions

  constructor(options: SpecialFoldersPluginOptions) {
    this.options = options
  }

  apply(compiler: Compiler) {
    const {manifestPath, browser, folders, include, exclude} = this.options
    const context = compiler.options.context || path.dirname(manifestPath)
    if (folders) rememberSpecialFoldersConfig(context, folders)
    if (exclude) rememberExcludedFiles(context, exclude)

    // Declared files ride the same copier as public/, so they land in the
    // output and reload on edit without a plugin of the project's own.
    new IncludeFiles({include, projectRoot: context}).apply(compiler)

    new HintImportOnlyScripts().apply(compiler)

    // A file put in pages/ or scripts/ is expected in the output, so one the
    // build leaves out is said once, and in a watch session on a change.
    compiler.hooks.thisCompilation.tap(
      SpecialFoldersPlugin.name,
      (compilation: Compilation) => {
        const leftOut = walkedEntriesLeftOut(context)
        const key = leftOut.join('\n')
        const alreadySaid =
          compiler.watchMode && saidLeftOutScripts.get(context) === key

        if (compiler.watchMode) saidLeftOutScripts.set(context, key)

        if (leftOut.length > 0 && !alreadySaid) {
          pushLayoutWarning(
            compiler,
            compilation,
            'ScriptsFolderFilesLeftOutWarning',
            messages.entryFolderFilesLeftOut(
              leftOut,
              String(browser || 'chrome')
            )
          )
        }

        const miscased = miscasedEntryFolders(context)
        const collisions = walkedEntryCollisions(context)
        const layoutKey = JSON.stringify([miscased, collisions])
        const layoutSaid =
          compiler.watchMode && saidEntryLayout.get(context) === layoutKey

        if (compiler.watchMode) saidEntryLayout.set(context, layoutKey)
        if (layoutSaid) return

        for (const folder of miscased) {
          pushLayoutWarning(
            compiler,
            compilation,
            'EntryFolderCaseWarning',
            messages.entryFolderMiscased(folder.dir, context, folder.name)
          )
        }

        if (collisions.length > 0) {
          pushLayoutWarning(
            compiler,
            compilation,
            'EntryNameCollisionWarning',
            messages.entryNameCollision(collisions, String(browser || 'chrome'))
          )
        }
      }
    )

    const manifestDir = path.dirname(manifestPath)
    const pagesBesideManifest = path.join(manifestDir, 'pages')
    const pagesRoot = foldersRoots(context).pages

    // Locales and icons resolve beside a manifest in a subfolder, so a
    // pages/ folder there reads like the entry folder, and it is not one.
    if (
      pagesRoot &&
      path.resolve(manifestDir) !== path.resolve(context) &&
      path.resolve(pagesRoot) !== path.resolve(pagesBesideManifest)
    ) {
      compiler.hooks.thisCompilation.tap(
        SpecialFoldersPlugin.name,
        (compilation: Compilation) => {
          compilation.hooks.processAssets.tap(
            {
              name: `${SpecialFoldersPlugin.name}:pages-beside-manifest`,
              // Late enough that every page the build reached is known.
              stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
            },
            () => {
              const unbuilt = walkEntryFolder(pagesBesideManifest, (file) =>
                isEntryFolderFile('pages', file)
              )
                .filter(
                  (file) =>
                    !compilation.fileDependencies.has(file) &&
                    !compilation.getAsset(
                      path.relative(manifestDir, file).split(path.sep).join('/')
                    )
                )
                .map((file) =>
                  path.relative(context, file).split(path.sep).join('/')
                )
              const key = unbuilt.join('\n')
              const alreadySaid =
                compiler.watchMode &&
                saidPagesBesideManifest.get(context) === key

              if (compiler.watchMode) saidPagesBesideManifest.set(context, key)
              if (unbuilt.length === 0 || alreadySaid) return

              pushLayoutWarning(
                compiler,
                compilation,
                'PagesFolderBesideManifestWarning',
                messages.pagesFolderBesideManifest(
                  path
                    .relative(context, pagesBesideManifest)
                    .split(path.sep)
                    .join('/'),
                  unbuilt
                )
              )
            }
          )
        }
      )
    }

    const excluded = excludedFiles(context)

    // An excluded path with no file behind it is a typo more often than not,
    // and the page it meant to leave out ships without a word otherwise.
    if (excluded.size > 0) {
      compiler.hooks.thisCompilation.tap(
        SpecialFoldersPlugin.name,
        (compilation: Compilation) => {
          for (const file of excluded) {
            if (fs.existsSync(file)) continue

            pushLayoutWarning(
              compiler,
              compilation,
              'ExcludeFilesWarning',
              messages.excludeEntryMissing(
                path.relative(context, file).split(path.sep).join('/'),
                String(browser || 'chrome')
              )
            )
          }
        }
      )
    }

    const inspection = inspectPublicFolders(manifestPath, context)
    // Every project but one ships from a public folder, whether or not that
    // folder exists yet. `folders: {public: false}` reads none.
    const readsPublicFolder = publicFolderSetting(context).kind !== 'off'
    // The folder in use, or the canonical location when there is none, so
    // root-absolute refs keep resolving from the same place as before.
    const publicDir = inspection.publicDir || inspection.fromRoot
    // The reload classifier asks for this root later, from the compilation.
    rememberPublicRoots(compiler, readsPublicFolder ? [publicDir] : [])
    // The copier follows links, so one that leads out is named to it to skip.
    const publicLinksLeftOut = readsPublicFolder
      ? findPublicLinksLeftOut(publicDir, [context, path.dirname(manifestPath)])
      : []

    // Chrome resolves a leading '/' from the extension root; a root-absolute ref
    // public/ does not satisfy is served from the source root instead.
    compiler.hooks.thisCompilation.tap(
      SpecialFoldersPlugin.name,
      (compilation: Compilation) => {
        // Say which folder ships, the way _locales does: a next-to-manifest
        // folder gets the placement note, two folders name the winner.
        if (inspection.miscased && readsPublicFolder) {
          pushLayoutWarning(
            compiler,
            compilation,
            'PublicFolderCaseWarning',
            messages.publicFolderMiscased(
              inspection.miscased.dir,
              context,
              inspection.miscased.ships
            )
          )
        }

        if (inspection.bothExist) {
          pushLayoutWarning(
            compiler,
            compilation,
            'PublicFolderShadowedWarning',
            messages.publicFolderShadowed(
              inspection.fromRoot,
              inspection.fromManifest,
              context
            )
          )
        } else if (
          inspection.usedFallback &&
          // Only src/public is the older layout of this tool. A public folder
          // in any other manifest folder is the author's own, and it builds.
          path.relative(context, path.dirname(inspection.fromManifest)) ===
            'src'
        ) {
          pushLayoutWarning(
            compiler,
            compilation,
            'PublicLayoutWarning',
            messages.publicMustBeAtProjectRoot(
              inspection.fromManifest,
              inspection.fromRoot,
              context
            )
          )
        }

        compilation.hooks.processAssets.tapPromise(
          {
            name: `${SpecialFoldersPlugin.name}:root-absolute-refs`,
            // Late enough that HTML and CSS assets exist to be scanned.
            stage: Compilation.PROCESS_ASSETS_STAGE_SUMMARIZE
          },
          async () => {
            // Root refs resolve from the EXTENSION root (the manifest dir),
            // which is not always the compiler context / package.json dir.
            await rootAbsoluteRefsEmitterFor(compiler)?.(
              compilation,
              path.dirname(manifestPath),
              publicDir,
              !readsPublicFolder,
              context,
              pageSources(compiler, manifestPath, browser || 'chrome')
            )

            await runAfterRootAbsoluteRefs(compilation)
          }
        )
      }
    )

    // Gated, never unconditional: the collision explainer below resolves a
    // public path even when nothing reads the folder, so a folder left on disk
    // under `public: false` would be blamed for a clash between two generated
    // entries.
    if (readsPublicFolder) {
      // The copier only takes a folder that exists: pointed at one that does
      // not, it watches the whole project root instead, and a screenshot or
      // a demo page written anywhere in the project rebuilt and reloaded.
      const copierWired = publicFolderExists(publicDir)
      let pickupRequested = false

      // Guard against dangerous files in public/ that would overwrite generated assets
      compiler.hooks.thisCompilation.tap(
        SpecialFoldersPlugin.name,
        (compilation: Compilation) => {
          // The copier watches the folder it reads. One that is not there yet
          // is watched by its own path, so creating it triggers a compile.
          if (!publicFolderExists(publicDir)) {
            compilation.missingDependencies?.add(publicDir)
          } else if (!copierWired) {
            compilation.contextDependencies?.add(publicDir)
          }

          // A folder that appeared mid-session needs the copier the session
          // started without, so the session restarts the way it does for a new
          // page or script entry.
          if (
            !copierWired &&
            !pickupRequested &&
            publicFolderExists(publicDir)
          ) {
            pickupRequested = true

            if (
              !requestSessionRestart(compiler, {
                reason: 'public',
                pathAfter: publicDir
              })
            ) {
              pushLayoutWarning(
                compiler,
                compilation,
                'PublicFolderAppearedWarning',
                messages.publicFolderAppeared(publicDir, context)
              )
            }
          }

          // An env file was put there on purpose, so leaving it out is said:
          // once per build, and in a watch session only when the list changes.
          const envFiles = findPublicEnvFiles(publicDir).map((file) =>
            path.posix.join(path.basename(publicDir), file)
          )
          const envKey = envFiles.join('\n')
          const alreadySaid =
            compiler.watchMode && saidEnvFiles.get(publicDir) === envKey

          if (compiler.watchMode) saidEnvFiles.set(publicDir, envKey)

          if (envFiles.length > 0 && !alreadySaid) {
            pushLayoutWarning(
              compiler,
              compilation,
              'PublicEnvFilesWarning',
              messages.publicEnvFilesLeftOut(
                envFiles,
                String(browser || 'chrome')
              )
            )
          }

          // A link that leads out is left out of the copy, and said like an
          // env file: once per build, and in a watch session on a change.
          const leftOutLinks = publicLinksLeftOut.map((file) =>
            path.posix.join(path.basename(publicDir), file)
          )
          const linksKey = leftOutLinks.join('\n')
          const linksSaid =
            compiler.watchMode && saidPublicLinks.get(publicDir) === linksKey

          if (compiler.watchMode) saidPublicLinks.set(publicDir, linksKey)

          if (leftOutLinks.length > 0 && !linksSaid) {
            pushLayoutWarning(
              compiler,
              compilation,
              'PublicLinkedFilesWarning',
              messages.publicLinkedFilesLeftOut(
                leftOutLinks,
                String(browser || 'chrome')
              )
            )
          }

          compilation.hooks.processAssets.tap(
            {
              name: `${SpecialFoldersPlugin.name}:guards`,
              stage: Compilation.PROCESS_ASSETS_STAGE_PRE_PROCESS
            },
            () => {
              checkManifestInPublic(compilation, publicDir)
            }
          )

          // Runs last on purpose: the collision is raised while assets are
          // emitted, so the earlier guard stage cannot see it yet.
          compilation.hooks.processAssets.tap(
            {
              name: `${SpecialFoldersPlugin.name}:collisions`,
              stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
            },
            () => {
              explainPublicOutputCollision(compilation, publicDir)
            }
          )

          // After every step that writes files, so a script an entry or a
          // traced path ships beside the page is not reported.
          compilation.hooks.processAssets.tap(
            {
              name: `${SpecialFoldersPlugin.name}:public-page-refs`,
              stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
            },
            () => {
              const misses = publicPageRefsMissing(compilation, publicDir)
              const key = JSON.stringify(misses)
              const said =
                compiler.watchMode && saidPublicPageRefs.get(publicDir) === key

              if (compiler.watchMode) saidPublicPageRefs.set(publicDir, key)
              if (said) return

              for (const miss of misses) {
                pushLayoutWarning(
                  compiler,
                  compilation,
                  'PublicPageFileMissing',
                  messages.publicPageFilesMissing(miss.page, miss.refs)
                )
              }
            }
          )

          // The copier skips a file whose output path an entry already
          // wrote, so the file the author put there is named, not dropped.
          compilation.hooks.processAssets.tap(
            {
              name: `${SpecialFoldersPlugin.name}:shadowed-public-files`,
              stage: Compilation.PROCESS_ASSETS_STAGE_REPORT
            },
            () => {
              const shadowed = publicFilesShadowedByEntries(
                compilation,
                publicDir,
                excluded
              ).map((file) => path.posix.join(path.basename(publicDir), file))
              const key = shadowed.join('\n')
              const said =
                compiler.watchMode && saidShadowedPublic.get(publicDir) === key

              if (compiler.watchMode) saidShadowedPublic.set(publicDir, key)

              if (shadowed.length > 0 && !said) {
                pushLayoutWarning(
                  compiler,
                  compilation,
                  'PublicFileShadowedWarning',
                  messages.publicFilesShadowedByEntries(
                    shadowed,
                    String(browser || 'chrome')
                  )
                )
              }
            }
          )
        }
      )

      // Only ignore the root public/manifest.json to avoid overwriting the generated
      // manifest; nested public/**/manifest.json is copied through. The glob
      // matches full paths, so a bare filename here would never exclude it.
      // A locale folder that has no messages.json stays out as well (the
      // locales plugin names it in a warning).
      const publicLocales = path.join(publicDir, '_locales')
      const copyIgnore = [
        literalPathGlob(path.join(publicDir, 'manifest.json')),
        // The package is readable by anyone who installs the extension, so
        // OS metadata, env files and repository files never enter it.
        ...privateFileIgnoreGlobs(publicDir),
        ...localeDirsWithoutMessages(publicLocales).map(
          (dir) => `${literalPathGlob(dir)}/**`
        ),
        // A public file the `exclude` config names stays out of this build.
        ...[...excluded]
          .filter((file) => isUnderDir(file, publicDir))
          .map(literalPathGlob),
        // A link that leads out, and all a folder link holds.
        ...publicLinksLeftOut.flatMap((file) => {
          const full = literalPathGlob(path.join(publicDir, file))

          return file.endsWith('/')
            ? [full.replace(/\/$/, ''), `${full}**`]
            : [full]
        })
      ]

      if (copierWired) {
        new rspack.CopyRspackPlugin({
          patterns: [
            {
              from: publicDir,
              to: '.',
              noErrorOnMissing: true,
              // A copied file ships as authored. A minifier drops the value
              // a script ends on and the comment that names its source map.
              info: {minimized: true},
              globOptions: {
                ignore: copyIgnore
              }
            }
          ]
        }).apply(compiler)
      }

      if (compiler.options.mode === 'development') {
        new PruneRemovedPublicFiles(publicDir).apply(compiler)
      }

      if (isDebug()) {
        debugLine(
          messages.specialFoldersSetupSummary(true, true, copyIgnore.length)
        )
      }
    }

    // rspack fills watchOptions for every compiler, so the watch-only steps
    // read compiler.watchMode when they run, once watch() has set it.
    if (compiler.options.mode === 'development') {
      new WarnUponFolderChanges().apply(compiler)
    }
  }
}

function isUnderDir(file: string, dir: string): boolean {
  return isInsidePath(dir, file)
}

function pushLayoutWarning(
  compiler: Compiler,
  compilation: Compilation,
  name: string,
  message: string
) {
  const warning = new compiler.rspack.WebpackError(message)
  warning.name = name
  compilation.warnings.push(warning)
}
