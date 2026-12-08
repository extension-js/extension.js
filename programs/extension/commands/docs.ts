//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Command} from 'commander'
import colors from 'pintor'
import {getCliPackageJson} from '../helpers/cli-package-json'
import {
  AGENTS_FILE,
  type AgentsFileChange,
  DOCS_FOLDER,
  DOCS_SOURCE_URL,
  DOCS_STAMP_FILE,
  type DocsStamp,
  docsStamp,
  mergeAgentsFile,
  readDocsStamp,
  renderAgentsBlock,
  renderDocsIndex,
  splitDocsPages
} from '../helpers/docs-snapshot'
import {exitAfterDrain} from '../helpers/exit-after-drain'
import {commandDescriptions, usageRefusal} from '../helpers/messages'
import {
  CODES,
  ENVELOPE,
  type ErrorCode,
  fatalLine,
  infoLine
} from '../helpers/messaging'
import {isJsonOutput, refuseUnreadableOutput} from '../helpers/output-flag'
import {missingProjectRefusal} from '../helpers/project-folder'
import {
  applyVerbosity,
  VERBOSITY_FLAG,
  VERBOSITY_HELP
} from '../helpers/verbosity'

const FETCH_TIMEOUT_MS = 30_000
// The whole reference is about 1.3 MB. Anything far past it is not the docs.
const MAX_BYTES = 20 * 1024 * 1024
// The site documents a release some time after it is published, so a copy
// saved on release day is checked again once it is this old.
const RECHECK_AFTER_MS = 3 * 24 * 60 * 60 * 1000

type DocsOptions = {
  output?: 'pretty' | 'json'
  dir?: string
  force?: boolean
  agentsFile?: boolean
}

type FetchLike = (
  url: string,
  init: {signal: AbortSignal; headers: Record<string, string>}
) => Promise<{ok: boolean; status: number; text(): Promise<string>}>

// The calls the action makes outside this file.
interface DocsCommandDeps {
  fetchDocs?: FetchLike
  cwd?: () => string
  now?: () => Date
  cliVersion?: () => string
}

interface DocsFailure {
  code: ErrorCode
  message: string
  hint: string
}

export interface DocsResult {
  folder: string
  path: string
  pages: number
  cliVersion: string
  source: string
  fetchedAt: string
  agentsFile: AgentsFileChange | 'skipped'
}

class DocsRefusal extends Error {
  constructor(readonly failure: DocsFailure) {
    super(failure.message)
  }
}

function refuse(code: ErrorCode, message: string, hint: string): never {
  throw new DocsRefusal({code, message, hint})
}

function resolveTarget(project: string, dir: string): string {
  const target = path.resolve(project, dir)
  const relative = path.relative(project, target)

  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) {
    refuse(
      CODES.E_INVALID_OPTION,
      `--dir got "${dir}", which is not a folder inside the project.`,
      `Pass a folder under ${project}, such as ${DOCS_FOLDER}.`
    )
  }

  return target
}

// A folder is ours when it carries our stamp. An empty one is free to take.
function readTargetStamp(target: string): DocsStamp | undefined {
  if (!fs.existsSync(target)) return undefined

  if (!fs.statSync(target).isDirectory()) {
    refuse(
      CODES.E_DESTINATION_NOT_EMPTY,
      `${target} is a file, so the docs cannot be saved there.`,
      'Pass another folder with --dir.'
    )
  }

  const stampPath = path.join(target, DOCS_STAMP_FILE)
  const stamp = fs.existsSync(stampPath)
    ? readDocsStamp(fs.readFileSync(stampPath, 'utf8'))
    : undefined

  if (!stamp && fs.readdirSync(target).length > 0) {
    refuse(
      CODES.E_DESTINATION_NOT_EMPTY,
      `${target} holds files this command did not write.`,
      'Pass another folder with --dir, or empty that one.'
    )
  }

  return stamp
}

async function download(fetchDocs: FetchLike, version: string) {
  let text: string

  try {
    const response = await fetchDocs(DOCS_SOURCE_URL, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: {'user-agent': `extension-js-cli/${version}`}
    })

    if (!response.ok) throw new Error(`HTTP ${response.status}`)

    text = await response.text()
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)

    return refuse(
      CODES.E_NETWORK,
      `Could not fetch the docs from ${DOCS_SOURCE_URL} (${reason}).`,
      'Check the connection and run the command again. Nothing was changed.'
    )
  }

  const snapshot = splitDocsPages(text)

  // The site answered, so this is not the network. No page in the layout
  // this CLI reads means the layout moved on, and a newer CLI reads it.
  if (snapshot.pages.length === 0 || Buffer.byteLength(text) > MAX_BYTES) {
    refuse(
      CODES.E_NOT_IMPLEMENTED,
      `${DOCS_SOURCE_URL} answered in a format Extension.js ${version} does not read.`,
      'Upgrade the CLI and run the command again. Nothing was changed.'
    )
  }

  return {text, snapshot}
}

// Written beside the target and swapped in, so a failed run leaves the old
// copy whole and a reader never sees half a folder.
function writeFolder(target: string, files: Map<string, string>): void {
  const staging = `${target}.tmp-${process.pid}`

  try {
    fs.rmSync(staging, {recursive: true, force: true})

    for (const [file, content] of files) {
      const filePath = path.join(staging, ...file.split('/'))

      fs.mkdirSync(path.dirname(filePath), {recursive: true})
      fs.writeFileSync(filePath, content)
    }

    fs.rmSync(target, {recursive: true, force: true})
    fs.renameSync(staging, target)
  } catch (error) {
    fs.rmSync(staging, {recursive: true, force: true})

    const reason = error instanceof Error ? error.message : String(error)

    refuse(
      CODES.E_DESTINATION_NOT_WRITABLE,
      `Could not write the docs to ${target} (${reason}).`,
      'Check write permissions on the project folder.'
    )
  }
}

function writeAgentsFile(
  project: string,
  folder: string,
  version: string
): AgentsFileChange {
  const filePath = path.join(project, AGENTS_FILE)

  try {
    const existing = fs.existsSync(filePath)
      ? fs.readFileSync(filePath, 'utf8')
      : undefined
    const {content, change} = mergeAgentsFile(
      existing,
      renderAgentsBlock(folder, version)
    )

    if (change !== 'unchanged') fs.writeFileSync(filePath, content)

    return change
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)

    return refuse(
      CODES.E_DESTINATION_NOT_WRITABLE,
      `Could not write ${filePath} (${reason}).`,
      'Check write permissions, or pass --no-agents-file.'
    )
  }
}

export async function saveDocs(
  projectArg: string | undefined,
  opts: DocsOptions,
  deps: Required<DocsCommandDeps>
): Promise<{status: 'saved' | 'current'; value: DocsResult}> {
  const project = path.resolve(deps.cwd(), projectArg ?? '.')

  if (!fs.existsSync(project)) {
    const refusal = missingProjectRefusal('docs', project)

    refuse(CODES.E_PROJECT_NOT_FOUND, refusal.message, refusal.hint)
  }

  const version = deps.cliVersion()
  const target = resolveTarget(project, opts.dir ?? DOCS_FOLDER)
  const folder = path.relative(project, target).split(path.sep).join('/')
  const held = readTargetStamp(target)
  const sameVersion = !opts.force && held?.cliVersion === version
  const age = held ? deps.now().getTime() - Date.parse(held.fetchedAt) : NaN
  // The copy is matched to the CLI that saved it, so the same version
  // answers from disk and a run with no network still succeeds.
  const settled = sameVersion && age >= 0 && age < RECHECK_AFTER_MS
  let stamp = held
  let status: 'saved' | 'current' = 'current'

  if (!settled || !stamp) {
    let fetched: Awaited<ReturnType<typeof download>> | undefined

    try {
      fetched = await download(deps.fetchDocs, version)
    } catch (error) {
      // An aged copy of this version still serves when the site does not.
      if (!sameVersion || !stamp || !(error instanceof DocsRefusal)) throw error
    }

    if (fetched) {
      const {text, snapshot} = fetched
      const next = docsStamp(text, snapshot, {
        cliVersion: version,
        source: DOCS_SOURCE_URL,
        fetchedAt: deps.now().toISOString()
      })
      const files = new Map<string, string>(
        snapshot.pages.map((page) => [page.file, page.body])
      )

      // The same bytes for the same version are the copy already on disk.
      status =
        sameVersion && stamp?.sha256 === next.sha256 ? 'current' : 'saved'

      stamp = next
      files.set('README.md', renderDocsIndex(snapshot, stamp))
      files.set(DOCS_STAMP_FILE, `${JSON.stringify(stamp, null, 2)}\n`)
      writeFolder(target, files)
    }
  }

  if (!stamp) throw new Error('unreachable: no docs stamp after a save')

  const agentsFile =
    opts.agentsFile === false
      ? 'skipped'
      : writeAgentsFile(project, folder, version)

  return {
    status,
    value: {
      folder,
      path: target,
      pages: stamp.pages,
      cliVersion: stamp.cliVersion,
      source: stamp.source,
      fetchedAt: stamp.fetchedAt,
      agentsFile
    }
  }
}

function summary(status: 'saved' | 'current', value: DocsResult): string {
  const lines = [
    status === 'saved'
      ? `${colors.green('✓')} Saved ${value.pages} pages of Extension.js docs to ${value.folder} (Extension.js ${value.cliVersion}).`
      : `${colors.green('✓')} The docs in ${value.folder} already match Extension.js ${value.cliVersion}. Pass ${colors.cyan('--force')} to fetch them again.`
  ]

  if (value.agentsFile === 'created') {
    lines.push(`Wrote ${AGENTS_FILE}, which points an agent at them.`)
  }

  if (value.agentsFile === 'updated') {
    lines.push(`Updated the Extension.js section of ${AGENTS_FILE}.`)
  }

  return lines.join('\n')
}

export function registerDocsCommand(
  program: Command,
  {
    fetchDocs = (url, init) => fetch(url, init),
    cwd = () => process.cwd(),
    now = () => new Date(),
    cliVersion = () => String(getCliPackageJson().version || '')
  }: DocsCommandDeps = {}
) {
  program
    .command('docs')
    .argument('[project-path]', 'project folder (default: current folder)')
    .description(commandDescriptions.docs)
    .option(
      '--dir <path>',
      `folder inside the project to save into (default: ${DOCS_FOLDER})`
    )
    .option('--force', 'fetch again even when the saved copy matches this CLI')
    .option('--no-agents-file', `leave ${AGENTS_FILE} alone`)
    .option(
      '--output <pretty|json>',
      'result format. Use json for a schema-1 envelope on stdout'
    )
    .option(VERBOSITY_FLAG, VERBOSITY_HELP)
    .hook('preAction', refuseUnreadableOutput())
    .hook('preAction', applyVerbosity())
    .action(async (projectArg: string | undefined, opts: DocsOptions = {}) => {
      const asJson = isJsonOutput(opts)

      try {
        const {status, value} = await saveDocs(projectArg, opts, {
          fetchDocs,
          cwd,
          now,
          cliVersion
        })

        if (asJson) {
          // eslint-disable-next-line no-console
          console.log(JSON.stringify(ENVELOPE.ok('docs', status, value)))
        } else {
          infoLine(summary(status, value))
        }

        await exitAfterDrain(0)
      } catch (error) {
        if (!(error instanceof DocsRefusal)) throw error

        const {code, message, hint} = error.failure

        if (asJson) {
          // eslint-disable-next-line no-console
          console.log(
            JSON.stringify(
              ENVELOPE.fail('docs', 'failed', {code, message}, {hint})
            )
          )
        } else {
          fatalLine(usageRefusal(`${message}\n${hint}`))
        }

        await exitAfterDrain(1)
      }
    })
}
