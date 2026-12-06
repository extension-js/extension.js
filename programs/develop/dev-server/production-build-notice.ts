// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {HOT_UPDATES_FOLDER} from '../lib/hot-update-files'
import {humanLineAt} from '../lib/messaging'
import {readReadyRecord} from '../lib/ready-contract-writer'
import {CONTROL_PORT_ASSET_NAME} from './control-bridge/producer-runtime'
import * as messages from './messages'

// Every other file a dev session writes sits beside one of these two.
const DEV_SESSION_FILES = [CONTROL_PORT_ASSET_NAME, HOT_UPDATES_FOLDER]

// A build never keeps the files above. A dev session with reload off writes
// none either, so the last contract naming this folder as dev's counts.
function holdsProductionBuild(distPath: string, readyPath: string): boolean {
  if (!fs.existsSync(path.join(distPath, 'manifest.json'))) return false

  if (
    DEV_SESSION_FILES.some((name) => fs.existsSync(path.join(distPath, name)))
  ) {
    return false
  }

  const last = readReadyRecord(readyPath)

  return !(
    last?.command === 'dev' &&
    typeof last.distPath === 'string' &&
    path.resolve(last.distPath) === path.resolve(distPath)
  )
}

// Read before this session's contract replaces the last one, which is how a
// folder a dev session with reload off wrote is told from a production build.
export function announceProductionBuildReplaced(input: {
  distPath: string
  readyPath: string
  browser: string
  outDirGiven: boolean
}): boolean {
  if (!holdsProductionBuild(input.distPath, input.readyPath)) return false

  humanLineAt(
    'warn',
    messages.devReplacesProductionBuild(
      input.distPath,
      input.browser,
      input.outDirGiven
    )
  )

  return true
}
