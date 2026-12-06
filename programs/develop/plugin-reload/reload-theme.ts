// ██████╗ ███████╗██╗      ██████╗  █████╗ ██████╗
// ██╔══██╗██╔════╝██║     ██╔═══██╗██╔══██╗██╔══██╗
// ██████╔╝█████╗  ██║     ██║   ██║███████║██║  ██║
// ██╔══██╗██╔══╝  ██║     ██║   ██║██╔══██║██║  ██║
// ██║  ██║███████╗███████╗╚██████╔╝██║  ██║██████╔╝
// ╚═╝  ╚═╝╚══════╝╚══════╝ ╚═════╝ ╚═╝  ╚═╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compilation} from '@rspack/core'
import {recordCodedWarning} from '../lib/coded-warnings'
import {isStaticTheme} from '../lib/manifest-utils'
import {CODES, humanLine, warnLine} from '../lib/messaging'
import type {ReloadInstruction} from './classify-reload'
import * as messages from './messages'
import type {ReloadBroker} from './reload-dispatch'

export type LoadThemeAgain = () => Promise<{
  status: 'loaded' | 'refused' | 'unknown'
  reason?: string
}>

// Dev adds nothing to a theme, so the manifest it wrote still says whether
// the browser holds one.
export function isThemeBuild(compilation: Compilation | undefined): boolean {
  const outputPath = compilation?.options?.output?.path
  if (!outputPath) return false

  try {
    return isStaticTheme(
      JSON.parse(
        fs.readFileSync(path.join(outputPath, 'manifest.json'), 'utf8')
      )
    )
  } catch {
    // A manifest that cannot be read names no theme, so the bridge is used
    return false
  }
}

// The label names what an extension reloads, such as a page. A theme is
// applied whole, so only the saved files are named.
function changedFiles(instruction: ReloadInstruction): string {
  const files = instruction.changedAssets || []
  if (files.length === 0) return 'manifest.json'

  const extra = files.length > 2 ? ` +${files.length - 2} more` : ''

  return `${files.slice(0, 2).join(', ')}${extra}`
}

// A theme has no background to take a reload over the bridge, so the browser
// loads its folder again. Resolves true only when the browser took it.
export async function dispatchThemeReload(
  instruction: ReloadInstruction,
  broker: ReloadBroker,
  loadThemeAgain: LoadThemeAgain | undefined
): Promise<boolean> {
  if (process.env.EXTENSION_NO_RELOAD === 'true') return false

  const files = changedFiles(instruction)

  if (!loadThemeAgain) {
    humanLine(messages.themeNeedsReloadByHand(files))

    return false
  }

  const outcome = await loadThemeAgain().catch(
    () => ({status: 'unknown', reason: undefined}) as const
  )

  if (outcome.status === 'loaded') {
    broker.noteReloadApplied('full', instruction.label)
    humanLine(messages.appliedTheme(files))

    return true
  }

  warnLine(
    outcome.status === 'refused'
      ? messages.themeRefused(files, outcome.reason)
      : messages.themeNotApplied(files)
  )

  recordCodedWarning(
    CODES.W_RELOAD_NOT_APPLIED,
    `${files} compiled but the browser did not load the theme again`,
    broker
  )

  return false
}
