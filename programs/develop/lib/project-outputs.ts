// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {CHROMIUM_BASED_BROWSERS, CHROMIUM_FAMILY_ALIASES} from './constants'
import {realPath} from './real-path'

// The build engine and the CLI browser launcher both record here, so the
// CLI bundles this file. Every function takes the project's session root.
const OUTPUTS_FILE = 'outputs.json'

// One record for every browser: a Chrome build can be previewed in Edge.
function outputsFile(sessionRoot: string): string {
  return path.join(sessionRoot, 'profiles', OUTPUTS_FILE)
}

function projectRootOf(sessionRoot: string): string {
  return realPath(path.dirname(path.dirname(sessionRoot)))
}

// The folders this project's runs load with no --out-dir, for any Chromium
// browser.
function standardOutputs(sessionRoot: string, browser: string): string[] {
  const browsers = new Set([
    browser,
    ...CHROMIUM_BASED_BROWSERS,
    ...CHROMIUM_FAMILY_ALIASES
  ])

  return [...browsers]
    .flatMap((name) => [
      path.join(path.dirname(sessionRoot), name),
      path.join(sessionRoot, name),
      path.join(sessionRoot, name, 'controlled')
    ])
    .map(realPath)
}

function readRecorded(file: string): string[] {
  try {
    const recorded = JSON.parse(fs.readFileSync(file, 'utf-8'))

    return Array.isArray(recorded)
      ? recorded.filter((entry) => typeof entry === 'string' && entry)
      : []
  } catch {
    return []
  }
}

// An --out-dir folder can be anywhere, so the command that wrote it says so.
// Kept relative: a copied project must not claim the original's folder.
export function rememberProjectOutput(
  sessionRoot: string,
  browser: string,
  outPath: string
): void {
  const output = realPath(outPath)
  if (standardOutputs(sessionRoot, browser).includes(output)) return

  const file = outputsFile(sessionRoot)
  const entry = path.relative(projectRootOf(sessionRoot), output)
  const recorded = readRecorded(file)
  if (recorded.includes(entry)) return

  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, `${JSON.stringify([...recorded, entry], null, 2)}\n`)
}

// Every folder this project's own commands wrote for a Chromium browser.
export function projectOutputs(sessionRoot: string, browser: string): string[] {
  const projectRoot = projectRootOf(sessionRoot)

  return [
    ...standardOutputs(sessionRoot, browser),
    ...readRecorded(outputsFile(sessionRoot)).map((entry) =>
      realPath(path.resolve(projectRoot, entry))
    )
  ]
}
