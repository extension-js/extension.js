// ██╗ ██████╗ ██████╗ ███╗   ██╗███████╗
// ██║██╔════╝██╔═══██╗████╗  ██║██╔════╝
// ██║██║     ██║   ██║██╔██╗ ██║███████╗
// ██║██║     ██║   ██║██║╚██╗██║╚════██║
// ██║╚██████╗╚██████╔╝██║ ╚████║███████║
// ╚═╝ ╚═════╝ ╚═════╝ ╚═╝  ╚═══╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {Compilation, type Compiler, sources} from '@rspack/core'
import {debugLine, isDebug} from '../../../lib/messaging'
import {isOsPathUnder} from '../../../lib/real-path'
import {
  findPublicFile,
  inspectPublicFolders
} from '../../../lib/special-folders/resolve-public-folder'
import type {FilepathList, PluginInterface} from '../../../types'
import {sourceMayShip} from '../../feature-html/html-lib/source-may-ship'
import {
  iconOutputPath,
  themeIconOutputPath,
  themeImageOutputPath
} from '../../feature-manifest/normalize-manifest-path'
import {withheldEntryKind} from '../../feature-scripts/scripts-lib/utils'
import {reportToCompilation} from '../../shared/compilation-issues'
import {noteManifestIconOutputs} from '../../shared/manifest-icon-outputs'
import {isFolder} from '../../shared/paths'
import * as messages from '../messages'
import {iconValuesToStrings} from '../normalize-keys'

// statSync is absent under the fs mocks some specs install, so treat an
// unreadable stat as "not empty" and let the emit proceed.
function isEmptyFile(filePath: string): boolean {
  try {
    return fs.statSync(filePath).size === 0
  } catch {
    return false
  }
}

const DEFAULT_ICON_GROUPS = new Set([
  'action',
  'browser_action',
  'page_action',
  'sidebar_action',
  'omnibox'
])

// The icons the emitter ships at their own place under the manifest folder,
// by source file. A file in public/ or outside the folder is not one.
function iconsKeptInPlace(
  iconFields: FilepathList,
  manifestDir: string,
  publicDir: string
): Map<string, string> {
  const outputs = new Map<string, string>()

  for (const [feature, resource] of Object.entries(iconFields)) {
    const [group, sub = ''] = feature.split('/')
    const keepsPlace =
      group === 'icons' ||
      group === 'icon_variants' ||
      sub === 'icon_variants' ||
      (DEFAULT_ICON_GROUPS.has(group) && sub === 'default_icon')

    if (!keepsPlace || resource === undefined) continue

    for (const entry of iconValuesToStrings(resource)) {
      if (!entry || !path.isAbsolute(entry) || isFolder(entry)) continue
      if (!fs.existsSync(entry) || isOsPathUnder(publicDir, entry)) continue

      const fromManifest = path.relative(manifestDir, entry)
      if (!fromManifest || fromManifest.startsWith('..')) continue

      outputs.set(
        path.resolve(entry),
        iconOutputPath(fromManifest.replace(/\\/g, '/'))
      )
    }
  }

  return outputs
}

export class EmitFile {
  public readonly manifestPath: string
  public readonly includeList?: FilepathList

  constructor(options: PluginInterface) {
    this.manifestPath = options.manifestPath
    this.includeList = options.includeList
  }

  public apply(compiler: Compiler): void {
    compiler.hooks.thisCompilation.tap('icons:emit-file', (compilation) => {
      let keptInPlace: Map<string, string> | undefined

      noteManifestIconOutputs(compilation, () => {
        if (keptInPlace) return keptInPlace

        const manifestDir = path.dirname(this.manifestPath)
        const projectPath = (compiler.options.context as string) || manifestDir

        keptInPlace = iconsKeptInPlace(
          this.includeList || {},
          manifestDir,
          inspectPublicFolders(this.manifestPath, projectPath).publicDir ||
            path.join(projectPath, 'public')
        )

        return keptInPlace
      })

      compilation.hooks.processAssets.tap(
        {
          name: 'icons:emit-file',
          stage: Compilation.PROCESS_ASSETS_STAGE_ADDITIONS
        },
        () => {
          // A compile that already failed still names the icon files the
          // manifest cannot find, so one run reports every fix needed.
          const reportOnly = compilation.errors.length > 0

          if (reportOnly && !compilation.getAsset('manifest.json')) return

          const iconFields = this.includeList || {}
          const manifestDir = path.dirname(this.manifestPath)
          const projectPath =
            (compiler.options.context as string) || manifestDir
          // The folder the copier ships; an icon inside it needs no emit.
          const publicDir =
            inspectPublicFolders(this.manifestPath, projectPath).publicDir ||
            path.join(projectPath, 'public')

          for (const field of Object.entries(iconFields)) {
            const [feature, resource] = field

            if (resource === undefined) continue

            const stringEntries = iconValuesToStrings(resource)
            let emittedCount = 0
            let underPublicCount = 0
            let missingCount = 0
            const entriesTotal = stringEntries.length

            for (const entry of stringEntries) {
              // Resources from the manifest lib can come as undefined.
              if (entry) {
                // Normalize manifest paths: leading '/' means extension root (public/); relative
                // resolves from the manifest dir; absolute OS paths are used as-is.
                const manifestDir = path.dirname(this.manifestPath)

                let resolved = entry
                // A leading slash that is no address on this machine is a
                // path inside the extension.
                let rootRef: string | undefined

                if (!fs.existsSync(resolved)) {
                  if (
                    path.isAbsolute(entry) &&
                    isOsPathUnder(projectPath, entry)
                  ) {
                    // OS-absolute path under the project root, the fields package's
                    // spelling of a manifest-relative icon: the same path inside public/
                    // (either root) wins, then public/<basename>, then the path itself.
                    const basename = path.basename(entry)
                    const relToManifest = path.relative(manifestDir, entry)
                    const publicCandidate =
                      (!relToManifest.startsWith('..') &&
                        findPublicFile(
                          this.manifestPath,
                          projectPath,
                          relToManifest
                        )) ||
                      findPublicFile(
                        this.manifestPath,
                        projectPath,
                        basename
                      ) ||
                      path.join(publicDir, basename)

                    if (process.env.EXTENSION_DEV_DEBUG_ICONS === '1') {
                      debugLine(
                        '[icons:emit-file] absolute entry',
                        JSON.stringify({
                          entry,
                          projectPath,
                          publicDir,
                          basename,
                          publicCandidate,
                          exists: fs.existsSync(publicCandidate)
                        })
                      )
                    }

                    resolved = fs.existsSync(publicCandidate)
                      ? publicCandidate
                      : entry
                  } else if (entry.startsWith('/')) {
                    rootRef = entry
                    // First, look under public/ because "/foo.png" is authored
                    // as an extension-root asset served from public/.
                    const publicCandidate =
                      findPublicFile(this.manifestPath, projectPath, entry) ||
                      path.join(projectPath, 'public', entry.slice(1))

                    if (process.env.EXTENSION_DEV_DEBUG_ICONS === '1') {
                      debugLine(
                        '[icons:emit-file] leading-slash entry',
                        JSON.stringify({
                          entry,
                          projectPath,
                          publicCandidate,
                          exists: fs.existsSync(publicCandidate)
                        })
                      )
                    }

                    resolved = fs.existsSync(publicCandidate)
                      ? publicCandidate
                      : path.join(projectPath, entry.slice(1))
                  } else {
                    // Bare/relative icon paths also respect the public/ convention before falling
                    // back to the manifest directory, consistent with web_accessible_resources.
                    const publicCandidate =
                      findPublicFile(this.manifestPath, projectPath, entry) ||
                      path.join(publicDir, entry)

                    if (process.env.EXTENSION_DEV_DEBUG_ICONS === '1') {
                      debugLine(
                        '[icons:emit-file] relative entry',
                        JSON.stringify({
                          entry,
                          projectPath,
                          publicDir,
                          publicCandidate,
                          exists: fs.existsSync(publicCandidate),
                          manifestDir
                        })
                      )
                    }

                    if (fs.existsSync(publicCandidate)) {
                      resolved = publicCandidate
                    } else {
                      resolved = path.isAbsolute(entry)
                        ? entry
                        : path.join(manifestDir, entry)
                    }
                  }
                }

                // Robust containment check using path.relative to handle Windows cases
                const relToPublic = path.relative(publicDir, resolved)
                const isUnderPublic =
                  (Boolean(relToPublic) &&
                    !relToPublic.startsWith('..') &&
                    !path.isAbsolute(relToPublic)) ||
                  (entry.startsWith('/') &&
                    Boolean(
                      findPublicFile(this.manifestPath, projectPath, entry)
                    ))

                const parts = String(feature).split('/')
                const group = parts[0]
                const sub = parts[1] || ''
                const isDefaultIconFamily =
                  (group === 'action' ||
                    group === 'browser_action' ||
                    group === 'page_action' ||
                    group === 'sidebar_action' ||
                    group === 'omnibox') &&
                  sub === 'default_icon'
                // Chrome refuses the WHOLE extension over a theme image it cannot
                // find ("Could not load 'theme/images/x.png' for theme"), and
                // --load-extension shows that only as a native modal.
                const isThemeImage = group === 'theme' && sub === 'images'

                // A withheld file stops the build as a missing one does.
                const withheld =
                  fs.existsSync(resolved) &&
                  !sourceMayShip(resolved, projectPath, manifestDir, {
                    rootRef,
                    publicDir
                  })

                if (withheld || !fs.existsSync(resolved)) {
                  // Leading '/' (extension-root style) maps to the output/public root;
                  // OS-absolute paths are handled separately above and skip the hint.
                  const isPublicRoot =
                    entry.startsWith('/') && !entry.startsWith(projectPath)

                  // Name the project-root location, the place the build looked
                  // last, the same way the html and json features do.
                  const displayPath =
                    !path.isAbsolute(entry) && isPublicRoot
                      ? path.join(projectPath, entry.slice(1))
                      : path.isAbsolute(entry)
                        ? entry
                        : path.join(projectPath, entry)

                  // Every icon path the manifest declares is one the built
                  // manifest will point at, and a store rejects a dangling one.
                  reportToCompilation(
                    compilation,
                    compiler,
                    withheld
                      ? messages.iconFileWithheld(
                          feature,
                          path
                            .relative(manifestDir, resolved)
                            .split(path.sep)
                            .join('/'),
                          withheldEntryKind(resolved, [
                            projectPath,
                            manifestDir
                          ]),
                          displayPath
                        )
                      : isThemeImage
                        ? messages.themeImageMissingFile(feature, displayPath, {
                            publicRootHint: isPublicRoot
                          })
                        : messages.iconsMissingFile(feature, displayPath, {
                            publicRootHint: isPublicRoot
                          }),
                    'error',
                    'manifest.json',
                    'IconsMissingFile'
                  )

                  missingCount++
                  continue
                }

                if (isFolder(resolved)) {
                  reportToCompilation(
                    compilation,
                    compiler,
                    messages.iconsPathIsFolder(feature, resolved),
                    'error',
                    'manifest.json',
                    'IconsMissingFile'
                  )

                  missingCount++
                  continue
                }

                if (reportOnly) continue

                // A 0-byte theme image still loads the extension, but Chrome drops
                // the ENTIRE theme over it, so the build must not stay silent.
                if (isThemeImage && isEmptyFile(resolved)) {
                  reportToCompilation(
                    compilation,
                    compiler,
                    messages.themeImageIsEmpty(feature, resolved),
                    'warning',
                    'manifest.json'
                  )
                }

                // Under public: do not emit; track for watch
                if (isUnderPublic) {
                  try {
                    compilation.fileDependencies.add(resolved)
                  } catch {
                    // Ignore
                  }

                  underPublicCount++
                  continue
                }

                const source = fs.readFileSync(resolved)
                const rawSource = new sources.RawSource(source)

                const basename = path.basename(resolved)

                const isThemeIcons =
                  (group === 'browser_action' || group === 'action') &&
                  sub === 'theme_icons'

                let outputDir = group

                // icon_variants entries are icons by another name, so they
                // keep their place in the output exactly as icons do.
                const isIconVariants =
                  group === 'icon_variants' || sub === 'icon_variants'

                if (isDefaultIconFamily || isIconVariants) {
                  outputDir = 'icons'
                } else if (isThemeIcons) {
                  // MV2 browser_action and Firefox MV3 action theme_icons both
                  // land under their manifest key folder.
                  outputDir = group
                } else if (isThemeImage) {
                  outputDir = 'theme/images'
                }

                let filename = `${outputDir}/${basename}`
                const relFromManifest = path
                  .relative(manifestDir, resolved)
                  .replace(/\\/g, '/')

                // Lockstep with the manifest overrides: in-project icons keep
                // their location, outside-root icons get a unique slot, and
                // both sides compute it from the same helper.
                if (outputDir === 'icons') {
                  if (relFromManifest && !path.isAbsolute(relFromManifest)) {
                    filename = iconOutputPath(relFromManifest)
                  } else if (resolved) {
                    filename = iconOutputPath(resolved)
                  }
                }

                if (isThemeIcons) {
                  const folder =
                    group === 'action' ? 'action' : 'browser_action'

                  if (relFromManifest && !path.isAbsolute(relFromManifest)) {
                    filename = themeIconOutputPath(relFromManifest, folder)
                  } else if (resolved) {
                    filename = themeIconOutputPath(resolved, folder)
                  }
                }

                // Two theme images that share a basename are two files, so
                // the name comes from the source location, not the basename.
                if (isThemeImage) {
                  if (relFromManifest && !path.isAbsolute(relFromManifest)) {
                    filename = themeImageOutputPath(relFromManifest)
                  } else if (resolved) {
                    filename = themeImageOutputPath(resolved)
                  }
                }

                compilation.emitAsset(filename, rawSource)
                emittedCount++
              }
            }

            if (isDebug()) {
              debugLine(
                messages.iconsEmitSummary(feature, {
                  entries: entriesTotal,
                  underPublic: underPublicCount,
                  emitted: emittedCount,
                  missing: missingCount
                })
              )
            }
          }
        }
      )
    })
  }
}
