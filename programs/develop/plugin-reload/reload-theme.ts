// ██████╗ ███████╗██╗      ██████╗  █████╗ ██████╗
// ██╔══██╗██╔════╝██║     ██╔═══██╗██╔══██╗██╔══██╗
// ██████╔╝█████╗  ██║     ██║   ██║███████║██║  ██║
// ██╔══██╗██╔══╝  ██║     ██║   ██║██╔══██║██║  ██║
// ██║  ██║███████╗███████╗╚██████╔╝██║  ██║██████╔╝
// ╚═╝  ╚═╝╚══════╝╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {recordCodedWarning} from '../lib/coded-warnings'
import {isStaticTheme, isStaticThemeSource} from '../lib/manifest-utils'
import {CODES, humanLine, warnLine} from '../lib/messaging'
import type {ReloadInstruction} from './classify-reload'
import * as messages from './messages'
import type {ReloadBroker} from './reload-dispatch'

export type LoadThemeAgain = () => Promise<{
  status: 'loaded' | 'refused' | 'unknown'
  reason?: string
}>

interface ThemeFolder {
  outputPath: string
  loadThemeAgain?: LoadThemeAgain
}

// The theme a session's browser last loaded, kept per broker since a restart
// of the dev server replaces the compiler and keeps the browser.
const heldThemes = new WeakMap<object, ThemeFolder & {manifest: string}>()

// Dev adds nothing to a theme, so the manifest it wrote still says whether
// the folder is one. Undefined when it is not.
function readThemeManifest(outputPath: string | undefined): string | undefined {
  if (!outputPath) return undefined

  try {
    const text = fs.readFileSync(path.join(outputPath, 'manifest.json'), 'utf8')

    return isStaticTheme(JSON.parse(text)) ? text : undefined
  } catch {
    // A manifest that cannot be read names no theme, so the bridge is used
    return undefined
  }
}

export function noteLoadedFolder(
  broker: ReloadBroker,
  folder: ThemeFolder
): void {
  const manifest = readThemeManifest(folder.outputPath)

  if (manifest) heldThemes.set(broker, {...folder, manifest})
  else heldThemes.delete(broker)
}

// The bridge reaches no theme. 'wait' is a theme saved as an extension: the
// output is still the theme until the dev server restart that follows.
export function themeReloadFor(
  broker: ReloadBroker,
  outputPath: string,
  source: {manifestPath?: string; browser: string}
): 'load' | 'wait' | 'bridge' {
  if (!readThemeManifest(outputPath)) {
    return heldThemes.has(broker) ? 'load' : 'bridge'
  }

  return source.manifestPath &&
    !isStaticThemeSource(source.manifestPath, source.browser)
    ? 'wait'
    : 'load'
}

// The label names what an extension reloads, such as a page. A theme is
// applied whole, so only the saved files are named. After a failed build the
// list also holds output files, which the project does not have.
function changedFiles(
  instruction: ReloadInstruction,
  contextDir: string
): string {
  const changed = instruction.changedAssets || []
  const saved = changed.filter((file) =>
    fs.existsSync(path.join(contextDir, file))
  )
  const files = saved.length > 0 ? saved : changed
  if (files.length === 0) return 'manifest.json'

  const extra = files.length > 2 ? ` +${files.length - 2} more` : ''

  return `${files.slice(0, 2).join(', ')}${extra}`
}

// Has the browser load the folder again, for a theme and for an extension
// that takes the place of one. True only when the browser took it.
export async function dispatchThemeReload(
  instruction: ReloadInstruction,
  broker: ReloadBroker,
  folder: ThemeFolder & {contextDir?: string}
): Promise<boolean> {
  if (process.env.EXTENSION_NO_RELOAD === 'true') return false

  const {outputPath, loadThemeAgain} = folder
  const files = changedFiles(instruction, folder.contextDir || '')
  const what = readThemeManifest(outputPath) ? 'theme' : 'extension'

  if (!loadThemeAgain) {
    humanLine(messages.themeNeedsReloadByHand(files, what))
    noteLoadedFolder(broker, {outputPath})

    return false
  }

  const outcome = await loadThemeAgain().catch(
    () => ({status: 'unknown', reason: undefined}) as const
  )

  if (outcome.status === 'loaded') {
    noteLoadedFolder(broker, {outputPath, loadThemeAgain})
    broker.noteReloadApplied('full', instruction.label)
    humanLine(
      what === 'theme'
        ? messages.appliedTheme(files)
        : messages.loadedInPlaceOfTheme()
    )

    return true
  }

  warnLine(
    outcome.status === 'refused'
      ? messages.themeRefused(files, what, outcome.reason)
      : messages.themeNotApplied(files, what)
  )

  recordCodedWarning(
    CODES.W_RELOAD_NOT_APPLIED,
    `${files} compiled but the browser did not load the ${what} again`,
    broker
  )

  return false
}

// The reload after a dev server restart, when the browser holds a theme.
// Undefined leaves it to the bridge. A theme it already shows is left alone.
export async function dispatchThemeRestart(
  broker: ReloadBroker | undefined
): Promise<boolean | undefined> {
  const held = broker && heldThemes.get(broker)
  if (!broker || !held) return undefined
  if (readThemeManifest(held.outputPath) === held.manifest) return false

  return await dispatchThemeReload(
    {type: 'full', label: 'extension'},
    broker,
    held
  )
}
