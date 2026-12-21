// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compiler} from '@rspack/core'
import type {DevOptions, FilepathList, PluginInterface} from '../../types'
import {rememberBuildResolve} from '../shared/script-graph'
import {
  findPageInjectedPaths,
  withMainWorldCopyEntries
} from './scripts-lib/runtime-main-world-scripts'
import {splitWithheldEntries} from './scripts-lib/utils'
import {AddBaseUriRuntimeModule} from './steps/add-base-uri-runtime-module'
import {AddContentScriptWrapper} from './steps/add-content-script-wrapper'
import {AddScripts} from './steps/add-scripts'
import {CompileMainWorldScripts} from './steps/compile-main-world-scripts'
import {EscapeNoncharacters} from './steps/escape-noncharacters'
import {KeepCompletionValue} from './steps/keep-completion-value'
import {KeepGetURLImportsNative} from './steps/keep-geturl-imports-native'
import {KeepUnplaceableImportsNative} from './steps/keep-unplaceable-imports-native'
import {PairRuntimeMainWorldBridges} from './steps/pair-runtime-main-world-bridges'
import {PlaceRuntimeScriptSheets} from './steps/place-runtime-script-sheets'
import {PruneMainWorldBridges} from './steps/prune-main-world-bridges'
import {RootInjectedSheetUrls} from './steps/root-injected-sheet-urls'
import {RouteMainWorldCopies} from './steps/route-main-world-copies'
import {StampWebkitUtf8Bom} from './steps/stamp-webkit-utf8-bom'
import {TakeExtensionBase} from './steps/take-extension-base'
import {TraceRuntimeLoadedFiles} from './steps/trace-runtime-loaded-files'
import {ValidateEmittedScriptSyntax} from './steps/validate-emitted-script-syntax'
import {WarnMainWorldRegistrationChanged} from './steps/warn-main-world-registration-changed'
import {WarnMissingBuildConstants} from './steps/warn-missing-build-constants'
import {WarnMovedPageRelativeUrls} from './steps/warn-moved-page-relative-urls'
import {WarnPageContextWorker} from './steps/warn-page-context-worker'
import {WarnPageRelativeScriptPath} from './steps/warn-page-relative-script-path'
import {WarnSplitInitialChunks} from './steps/warn-split-initial-chunks'
import {WarnUnknownRegistrationWorld} from './steps/warn-unknown-registration-world'
import {WarnUnshippedRuntimeAssets} from './steps/warn-unshipped-runtime-assets'

export class ScriptsPlugin {
  public readonly manifestPath: string
  public readonly includeList?: FilepathList
  public readonly pageList?: FilepathList
  public readonly browser?: DevOptions['browser']
  public readonly devSession?: boolean
  public readonly define?: Record<string, unknown>

  constructor(options: PluginInterface) {
    this.manifestPath = options.manifestPath
    this.includeList = options.includeList
    this.pageList = options.pageList
    this.browser = options.browser || 'chrome'
    this.devSession = options.devSession
    this.define = options.define
  }

  public apply(compiler: Compiler): void {
    const hasValidManifest =
      !!this.manifestPath &&
      fs.existsSync(this.manifestPath) &&
      fs.lstatSync(this.manifestPath).isFile()

    if (!hasValidManifest) {
      return
    }

    // The import walk below resolves with the block this build compiles
    // with, which already holds what extension.config.js merged in.
    rememberBuildResolve(
      (compiler.options.context as string) || path.dirname(this.manifestPath),
      compiler.options.resolve
    )

    // A file both worlds run gets an entry of its own for the MAIN world
    // copy, so every step below builds and names it like any scripts/ file.
    const manifestDir = path.dirname(this.manifestPath)
    const projectPath = (compiler.options.context as string) || manifestDir
    // A file the build withholds leaves the list here, ahead of every step.
    const {kept, withheld} = splitWithheldEntries(
      this.includeList || {},
      manifestDir,
      projectPath
    )
    const includeList = withMainWorldCopyEntries({
      includeList: kept,
      pageList: this.pageList,
      manifestDir,
      projectPath
    })

    new AddScripts({
      manifestPath: this.manifestPath,
      includeList,
      withheldList: withheld,
      browser: this.browser
    }).apply(compiler)

    // In dev a MAIN world script compiles apart from the HMR runtime, which
    // would otherwise land on the host page. Takes its entry back out.
    new CompileMainWorldScripts({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList,
      browser: this.browser
    }).apply(compiler)

    // A bundle ends on its own wrapping, and executeScript resolves with the
    // value a file ends on, so a scripts/ file is closed on that value.
    new KeepCompletionValue().apply(compiler)
    new KeepUnplaceableImportsNative().apply(compiler)

    // The author's own call names the script alone, so the sheet of the CSS
    // modules a scripts/ file imports is carried by the file itself.
    new PlaceRuntimeScriptSheets({
      manifestPath: this.manifestPath,
      includeList,
      browser: this.browser
    }).apply(compiler)

    // A sheet on the visited page reads a url() against that page, so one
    // that ships as a file names its targets from the extension.
    new RootInjectedSheetUrls({
      includeList,
      browser: this.browser
    }).apply(compiler)

    // On Firefox the bridge answers the extension base to the first
    // statement of a MAIN world file, the one read no page script can stage.
    new TakeExtensionBase({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList,
      browser: this.browser
    }).apply(compiler)

    // Firefox cannot name the extension from a MAIN world stack, so a file
    // registered there at runtime is paired with the bridge that publishes it.
    new PairRuntimeMainWorldBridges({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList,
      browser: this.browser
    }).apply(compiler)

    // The author names such a file once, so each call is routed to the
    // build of the world it runs in. Its text sits inside the pairing's.
    new RouteMainWorldCopies({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList
    }).apply(compiler)

    // Runtime-loaded files the module graph cannot see (importScripts, executeScript
    // files payloads): copied through verbatim, missing references warn.
    new TraceRuntimeLoadedFiles({
      manifestPath: this.manifestPath,
      browser: this.browser,
      // Gecko reads an injected path against the page, which the build moved.
      pageInjectedPaths: () =>
        findPageInjectedPaths({pageList: this.pageList, projectPath})
    }).apply(compiler)

    // The wrapper is load-bearing in every mode: it emits the __EXTENSIONJS_mount
    // call; without it rspack tree-shakes the entire entry body in production.
    new AddContentScriptWrapper({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList,
      browser: this.browser,
      devSession: this.devSession
    }).apply(compiler)

    // import(chrome.runtime.getURL(...)) resolves at runtime, so the call stays
    // a native import(). Applied after the wrapper, whose output it reads.
    new KeepGetURLImportsNative({
      manifestPath: this.manifestPath
    }).apply(compiler)

    // Every mode: a worker entry that builds a URL from the base must not
    // read document, and a page keeps the same extension-root base.
    new AddBaseUriRuntimeModule({
      browser: this.browser,
      manifestPath: this.manifestPath
    }).apply(compiler)

    new PruneMainWorldBridges({
      manifestPath: this.manifestPath,
      browser: this.browser
    }).apply(compiler)

    // A minifier turns an escape into the character itself, and Chrome refuses
    // the whole extension over a raw noncharacter in a content script or sheet.
    new EscapeNoncharacters().apply(compiler)

    // swc tolerates some early syntax errors and emits them into the bundle; the
    // browser then silently never injects the file. Fail loudly in every mode.
    new ValidateEmittedScriptSyntax().apply(compiler)

    new StampWebkitUtf8Bom({browser: this.browser}).apply(compiler)

    // A user cache group can split an entry into several initial files while
    // every surface loads one. The build stays green, so name it here.
    new WarnSplitInitialChunks().apply(compiler)

    // The worker file ships, but the browser refuses to start it from a
    // script running in the page. Say so instead of leaving it to runtime.
    new WarnPageContextWorker().apply(compiler)

    // Firefox resolves a path without a leading slash against the page that
    // registers it and stays silent when that file is missing.
    new WarnPageRelativeScriptPath({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList,
      browser: this.browser
    }).apply(compiler)

    // A page shipped in another folder keeps the relative src and href its
    // scripts set, which then name a file beside the page that is not there.
    new WarnMovedPageRelativeUrls({
      manifestPath: this.manifestPath,
      pageList: this.pageList
    }).apply(compiler)

    // A world the call computes cannot be read, so the file is built for
    // the isolated world and the build names the call that left it open.
    new WarnUnknownRegistrationWorld({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList
    }).apply(compiler)

    // A dev session picks each scripts/ file's world as it starts, so a
    // MAIN world registration written later is named with what to do.
    new WarnMainWorldRegistrationChanged({
      manifestPath: this.manifestPath,
      includeList,
      pageList: this.pageList
    }).apply(compiler)

    // A constant the author forgot to define reads as a bare global in the
    // background and kills it at start while the build stays green.
    new WarnMissingBuildConstants({
      manifestPath: this.manifestPath,
      browser: this.browser,
      devSession: this.devSession,
      define: this.define
    }).apply(compiler)

    // A path a script builds or keeps as a string is not traced, so its
    // folder is left out while the build stays green. Name the folder.
    new WarnUnshippedRuntimeAssets({
      manifestPath: this.manifestPath
    }).apply(compiler)
  }
}
