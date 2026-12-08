//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import colors from 'pintor'
import {fmt, isDebug, prefix} from './messaging'
import {
  resolveScaffoldPackageManager,
  type ScaffoldPackageManager,
  type UndeclaredReason
} from './package-manager'
import {shellQuote} from './utils'

// The full path, never its basename: the folder that refuses the write is
// usually the parent, and a bare name is not a path the user can act on.
export function destinationNotWriteable(workingDir: string, error?: unknown) {
  return (
    `${prefix('error')} Couldn't write to the destination directory.\n` +
    `${fmt.label('PATH')} ${fmt.val(workingDir)}\n` +
    (error
      ? `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String((error as Error | undefined)?.message || error)))}\n`
      : '') +
    `${colors.red('Choose a writable path, or update the folder permissions.')}`
  )
}

export async function directoryHasConflicts(
  projectPath: string,
  conflictingFiles: string[]
) {
  const projectName = path.basename(projectPath)

  let message =
    `${prefix('error')} ${colors.blue(projectName)} already contains files that would be overwritten.\n` +
    `${fmt.label('PATH')} ${fmt.val(projectPath)}\n`

  for (const file of conflictingFiles) {
    message += `   ${colors.yellow('-')} ${colors.yellow(file)}\n`
  }

  message += `${colors.red('Remove or rename them, or choose a different directory name.')}`

  return message
}

export function noProjectName() {
  return (
    `${prefix('error')} A project name is required.\n` +
    `${colors.red('Pass a name, for example')} ${colors.blue('extension create my-extension')}.\n` +
    `${colors.red('Run')} ${colors.blue('extension create --help')} ${colors.red('for the full usage.')}`
  )
}

export function projectFolderReserved(projectName: string) {
  return (
    `${prefix('error')} ${colors.blue(JSON.stringify(projectName))} can't be the project folder name: npm and the tools around it treat a folder of that name as their own.\n` +
    `${colors.red('Choose another folder name, for example')} ${colors.blue('extension create my-extension')}.`
  )
}

export function packageNameDerived(projectName: string, packageName: string) {
  return `${prefix('info')} package.json names it ${colors.blue(packageName)}, because npm refuses ${colors.blue(JSON.stringify(projectName))} as a package name. Change it in package.json if you like.`
}

export function noUrlAllowed() {
  return (
    `${prefix('error')} A URL is not a valid project path.\n` +
    `${colors.red('Pass a project name or a local directory path.')}`
  )
}

export async function scaffoldReady(
  projectPath: string,
  projectName: string,
  depsInstalled: boolean,
  packageManager?: ScaffoldPackageManager
) {
  const relativePath = path.relative(process.cwd(), projectPath)
  const pm = packageManager ?? resolveScaffoldPackageManager()

  let command = 'npm run dev'
  let installCmd = 'npm install'

  switch (pm) {
    case 'deno':
      // Deno runs package.json scripts via `deno task`, not `deno run`.
      command = 'deno task dev'
      installCmd = 'deno install'
      break
    case 'yarn':
      command = 'yarn dev'
      installCmd = 'yarn'
      break
    case 'pnpm':
      command = 'pnpm dev'
      installCmd = 'pnpm install'
      break
    case 'bun':
      command = 'bun dev'
      installCmd = 'bun install'
      break
    default:
      command = 'npm run dev'
      installCmd = 'npm install'
  }

  const runNote = `     ${colors.gray('Run the extension in a fresh browser profile.')}\n`

  // An in-place create already sits in the directory, so a `cd` step would
  // print as a bare `cd` the user cannot read as a no-op.
  const lines = [
    ...(relativePath
      ? [`${colors.blue('cd')} ${fmt.val(shellQuote(relativePath))}`]
      : []),
    ...(depsInstalled ? [command] : [installCmd, command]).map((line) =>
      colors.blue(line)
    )
  ]

  const steps =
    lines.map((line, index) => `  ${index + 1}. ${line}\n`).join('') + runNote

  return (
    `${prefix('success')} ${colors.blue(projectName)} is ready.\n\n` +
    `Next steps:\n` +
    steps
  )
}

export function startingNewExtension(projectName: string) {
  return `${prefix('info')} Creating the extension ${colors.blue(projectName)}…`
}

export function createDirectoryError(projectName: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't create the directory ${colors.blue(projectName)}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the path and its permissions, then try again.')}`
  )
}

export function writingTypeDefinitions(projectName: string) {
  return `${prefix('debug')} create types name=${projectName}`
}

export function writingTypeDefinitionsError(error: unknown) {
  return (
    `${prefix('error')} Couldn't write the extension type definitions.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function installingFromTemplate(templateName: string) {
  // Only the bundled default hides its name here, every other template is
  // named as the person typed it.
  if (templateName === 'javascript') {
    return `${prefix('info')} Copying the template files…`
  }

  return `${prefix('info')} Copying the template ${colors.blue(templateName)}…`
}

// A codeload or github.com URL reads as its owner/repo; the archive URL and
// its 40-character commit are noise on a first screen, so only debug shows them.
function templateSourceLabel(source: string): string {
  const match =
    /^https?:\/\/(?:codeload\.github\.com|github\.com)\/([^/\s]+)\/([^/\s#?]+)/i.exec(
      source
    )
  if (!match) return fmt.truncate(source, 120)

  return `${match[1]}/${match[2].replace(/\.git$/i, '')}`
}

export function usingTemplate(templateName: string, source: string) {
  const origin =
    source === 'bundled'
      ? 'bundled with this CLI'
      : source === 'local'
        ? 'from a directory on this machine'
        : `from ${fmt.val(templateSourceLabel(source))}`
  const debugSource =
    isDebug() && source !== 'bundled' && source !== 'local'
      ? ` (${source})`
      : ''

  return (
    `${prefix('info')} Using the ${colors.blue(templateName)} template, ` +
    `${origin}${debugSource}.`
  )
}

export function installingFromTemplateError(template: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't find the template ${colors.blue(template)}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Choose a template name from')} ${colors.blue('extension create --help')}${colors.red(', or pass a GitHub URL.')}`
  )
}

export function templateUrlNotHttps(url: string) {
  return (
    `${prefix('error')} Can't download a template over plain HTTP.\n` +
    `${fmt.label('GOT')} ${fmt.val(fmt.truncate(url, 120))}\n` +
    `${colors.red('- Use the')} ${colors.blue('https://')} ${colors.red('address of the template.')}\n` +
    `${colors.red('- Set')} ${colors.blue('EXTENSION_ALLOW_HTTP_TEMPLATE=true')} ${colors.red('to allow plain HTTP.')}`
  )
}

// A genuine "this slug is not in the catalog", distinct from a download/timeout
// failure, which the old code mislabelled as "template not found" (#56).
export function templateNotFoundInCatalog(
  templateName: string,
  error?: unknown
) {
  return (
    `${prefix('error')} The template ${colors.blue(templateName)} ` +
    `is not in the extension-js/templates catalog.\n` +
    (error
      ? `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n`
      : '') +
    `${colors.red('- Run')} ${colors.blue('extension create --help')} ${colors.red('to list the valid template names.')}\n` +
    `${colors.red('- Pass a GitHub URL to use a template from anywhere.')}`
  )
}

// A spawned tool reports its failure with its own stack attached, and those
// frames point inside node_modules. A refusal quotes the cause on one line and
// never the trace: the trace is ours to read, not the user's to act on.
const CAUSE_STACK_LINE = /^\s*at\s/

function causeDigest(error: unknown) {
  return String((error as Error | undefined)?.message || error)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !CAUSE_STACK_LINE.test(line))
    .join(' ')
}

// A path-shaped `--template` has two readings, a directory here and a catalog
// name, so a refusal names the value as given and says both were tried. The
// catalog reading takes only the basename, and reporting that alone told a user
// who asked for `./my-template` that `my-template` does not exist.
export function templatePathNotFound(requested: string) {
  return (
    `${prefix('error')} Couldn't find the template ${colors.blue(requested)}.\n` +
    `${fmt.label('SEARCHED')} ${fmt.val(`that path on this machine, then the extension-js/templates catalog for ${path.basename(requested)}`)}\n` +
    `${colors.red('- Pass the path of a template directory that exists.')}\n` +
    `${colors.red('- Run')} ${colors.blue('extension create --help')} ${colors.red('to list the valid template names.')}`
  )
}

// Copying a directory into itself has no meaning and would recurse, so the
// shape of the mistake is named instead of the failure it would become.
export function templateDirectoryIsDestination(
  templateDir: string,
  projectPath: string
) {
  return (
    `${prefix('error')} Can't scaffold a project inside the template it copies.\n` +
    `${fmt.label('TEMPLATE')} ${fmt.val(templateDir)}\n` +
    `${fmt.label('OUTPUT')} ${fmt.val(projectPath)}\n` +
    `${colors.red('Choose an output path outside the template directory.')}`
  )
}

// A URL the user typed is the one thing the refusal must carry: the catalog
// frame names a basename, and `.../examples/react` read as "react" hid the
// typo that was in the host or the repository name.
export function templateUrlFetchFailed(url: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't fetch the template from that URL.\n` +
    `${fmt.label('URL')} ${fmt.val(fmt.truncate(url, 160))}\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(causeDigest(error), 600))}\n` +
    `${colors.red('- Check the URL, and that the repository is public.')}\n` +
    `${colors.red('- Check your network connection, then try again.')}`
  )
}

// The server answered, with something that is not an archive. Create takes a
// folder and not a local ZIP, so the remedy names the folder.
export function templateUrlNotZip(url: string, got: string, override?: string) {
  return (
    `${prefix('error')} The remote URL doesn't point to a ZIP archive.\n` +
    `${fmt.label('URL')} ${fmt.val(fmt.truncate(url, 160))}\n` +
    `${fmt.label('GOT')} ${fmt.val(fmt.truncate(got, 160))}\n` +
    (override
      ? `${fmt.label('SET BY')} ${fmt.val('EXTENSION_CREATE_TEMPLATE_URL')}\n${overrideRemedy()}`
      : `${colors.red('Use a direct-download URL, or download and unpack the archive, then pass the folder path.')}`)
  )
}

// The archive arrived and would not unpack. Fetching it again is the remedy a
// cut-short download needs, and a good copy on disk the one a bad upload needs.
export function templateArchiveDamaged(
  url: string,
  reason: string,
  override?: string
) {
  return (
    `${prefix('error')} The ZIP archive at the remote URL is damaged.\n` +
    `${fmt.label('URL')} ${fmt.val(fmt.truncate(url, 160))}\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(reason, 160))}\n` +
    (override
      ? `${fmt.label('SET BY')} ${fmt.val('EXTENSION_CREATE_TEMPLATE_URL')}\n${overrideRemedy()}`
      : `${colors.red('Try again, or download and unpack a good copy of the archive, then pass the folder path.')}`)
  )
}

// A path outside the folder is in the archive itself, so fetching it again
// gets the same refusal and no retry is offered.
export function templateArchiveEntryOutside(
  url: string,
  entry: string,
  override?: string
) {
  return (
    `${prefix('error')} The ZIP archive at the remote URL contains a path outside its folder, so it was refused. Nothing was written.\n` +
    `${fmt.label('URL')} ${fmt.val(fmt.truncate(url, 160))}\n` +
    `${fmt.label('ENTRY')} ${fmt.val(fmt.truncate(entry, 160))}\n` +
    (override
      ? `${fmt.label('SET BY')} ${fmt.val('EXTENSION_CREATE_TEMPLATE_URL')}\n${overrideRemedy()}`
      : `${colors.red('Use an archive whose entries all stay inside its folder.')}`)
  )
}

// The URL came from the environment and not the command line, so the remedy
// names the variable to fix. No bundled template stands in for it.
function overrideRemedy() {
  return `${colors.red('Point')} ${colors.blue('EXTENSION_CREATE_TEMPLATE_URL')} ${colors.red('at a ZIP of the templates catalog, or unset it to use the default catalog.')}`
}

export function templateOverrideFetchFailed(url: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't fetch the template catalog from ${colors.blue('EXTENSION_CREATE_TEMPLATE_URL')}.\n` +
    `${fmt.label('URL')} ${fmt.val(fmt.truncate(url, 160))}\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(causeDigest(error), 600))}\n` +
    overrideRemedy()
  )
}

// The template exists but the DOWNLOAD failed (network, rate limit, 5xx, a git
// credential-helper hang); surface the real cause, not "choose a valid template".
export function templateDownloadFailed(templateName: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't download the template ${colors.blue(templateName)} ` +
    `from ${fmt.val('github.com/extension-js/templates')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String((error as Error | undefined)?.message || error)))}\n` +
    `${colors.red('- Check your network connection and any GitHub rate limit, then try again.')}\n` +
    `${colors.red('- Set')} ${colors.blue('EXTENSION_CREATE_TIMEOUT_MS')} ${colors.red('to allow more time.')}`
  )
}

// The default template downloads, so an offline machine can't fetch it. Rather
// than fail the whole create, the scaffold falls back to the bundled template
// and NAMES the network failure, so the swap is never silent and "javascript
// ran" can only mean the network was down.
export function templateOfflineFallback(
  requestedTemplate: string,
  fallbackTemplate: string,
  error: unknown
) {
  return (
    `${prefix('info')} Couldn't download the template ${colors.blue(requestedTemplate)} ` +
    `from ${fmt.val('github.com/extension-js/templates')}, so this scaffold uses the ` +
    `offline ${colors.blue(fallbackTemplate)} template instead.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String((error as Error | undefined)?.message || error)))}\n` +
    `${colors.gray('- Reconnect and run')} ${colors.blue(`extension create --template ${requestedTemplate}`)} ${colors.gray('to scaffold it.')}`
  )
}

// A lockfile copied from a template can never match the scaffold, because
// create pins the `extension` devDependency after the copy, so it is dropped
// instead of leaving an `npm ci` that fails on the first run.
export function removedStaleTemplateLockfiles(fileNames: string[]) {
  return (
    `${prefix('info')} Removed the template ` +
    `${fileNames.map((name) => fmt.val(name)).join(', ')}. ` +
    `The first install writes a fresh one.`
  )
}

export function droppedTemplateLinks(linkPaths: string[]) {
  const noun = linkPaths.length === 1 ? 'link' : 'links'

  return (
    `${prefix('info')} Left out the template ${noun} ` +
    `${linkPaths.map((name) => fmt.val(name)).join(', ')}: ` +
    `${linkPaths.length === 1 ? 'it points' : 'they point'} outside the template.`
  )
}

export function initializingGitForRepository(projectName: string) {
  return `${prefix('debug')} create git init name=${projectName}`
}

export function initializingGitSkipped(projectName: string, reason: string) {
  return (
    `${prefix('warn')} Skipping the git init for ${colors.blue(projectName)}.\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    `Run ${colors.blue('git init')} yourself if you want version control.`
  )
}

export function firstCommitSkipped(projectName: string, reason: string) {
  return (
    `${prefix('warn')} Left ${colors.blue(projectName)} uncommitted.\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    `Run ${colors.blue('git add -A && git commit')} to record the scaffold.`
  )
}

export function installingDependencies() {
  return (
    `${prefix('info')} Installing the dependencies…\n` +
    `${colors.gray('This can take a moment.')}`
  )
}

export function foundSpecializedDependencies(count: number) {
  return `${prefix('debug')} create integrations count=${count}`
}

export function installingProjectIntegrations(integrations: string[]) {
  if (integrations.length === 0) {
    return (
      `${prefix('info')} Installing the dependencies for the project tooling…\n` +
      `${colors.gray('This can take a moment.')}`
    )
  }

  const formatList = (items: string[]) => {
    if (items.length === 1) return items[0]
    if (items.length === 2) return `${items[0]} and ${items[1]}`

    return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`
  }

  const tools = formatList(integrations.map((name) => colors.blue(name)))

  return (
    `${prefix('info')} Installing the dependencies for ${tools}…\n` +
    `${colors.gray('This can take a moment.')}`
  )
}

// A package manager names the cause in its own error lines and re-throws a
// stack with them, which is noise inside a frame.
const INSTALL_STACK_LINE = /^(?:npm (?:error|ERR!)\s+)?at\s/

function installOutputDigest(output: string) {
  return String(output || '')
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter(
      (line) => line.trim() !== '' && !INSTALL_STACK_LINE.test(line.trim())
    )
    .join('\n')
}

// pnpm refuses a version younger than a minimum-release-age setting before it
// reaches the registry, and its error names neither the setting nor its source.
const RELEASE_AGE_REFUSAL =
  /NO_MATURE_MATCHING_VERSION|minimum[-_ ]?release[-_ ]?age/i

// A create that fails at install removes the project, because the steps that
// name the scaffold run after it and a half-named project is worse than none.
// So the way back is a fresh create, never the install command: the directory
// that command needs is already gone.
export interface ScaffoldRetry {
  projectPath: string
  template?: string
}

function createCommandFor(retry: ScaffoldRetry) {
  const relative = path.relative(process.cwd(), retry.projectPath)
  const target =
    relative && !relative.startsWith('..') ? relative : retry.projectPath

  return [
    'extension create',
    shellQuote(target),
    ...(retry.template ? [`--template ${shellQuote(retry.template)}`] : []),
    '--install'
  ].join(' ')
}

const PROJECT_FILES_REMOVED = 'The new project files were removed. '

function createAgainStep(retry?: ScaffoldRetry) {
  if (!retry) {
    return colors.red('Fix the error above, then create the project again.')
  }

  return (
    `${colors.red(`${PROJECT_FILES_REMOVED}Fix the error above, then run`)} ` +
    `${colors.blue(createCommandFor(retry))} ${colors.red('again.')}`
  )
}

// The cleanup of a failed create runs after its frame is written. One that
// falls short corrects the frame: the removal claim goes, the leftovers are named.
export function withIncompleteCleanup(
  frame: string,
  leftBehind: string[],
  notRestored: string[]
) {
  const pathRows = (paths: string[]) =>
    paths.map((file) => `   ${colors.yellow('-')} ${fmt.val(file)}`)

  return [
    frame.replace(PROJECT_FILES_REMOVED, ''),
    ...(leftBehind.length
      ? [
          colors.red(
            "Couldn't remove the new project files. Delete what is left before you create again."
          ),
          ...pathRows(leftBehind)
        ]
      : []),
    ...(notRestored.length
      ? [
          colors.red(
            "Couldn't put back the files this folder already had. Check them before you create again."
          ),
          ...pathRows(notRestored)
        ]
      : [])
  ].join('\n')
}

export function installingDependenciesFailed(
  pmCommand: string,
  pmArgs: string[],
  exit: number | string,
  output?: string,
  retry?: ScaffoldRetry
) {
  const digest = installOutputDigest(String(output || ''))
  const reason = fmt.truncate(digest, 600)
  const rule = RELEASE_AGE_REFUSAL.test(digest)
    ? `${fmt.label('RULE')} ${fmt.val('a minimum release age in the npm config holds back versions this new')}\n`
    : ''
  const nextStep = createAgainStep(retry)

  return (
    `${prefix('error')} Couldn't install the dependencies.\n` +
    `${fmt.label('COMMAND')} ${fmt.val(`${pmCommand} ${pmArgs.join(' ')}`)}\n` +
    `${fmt.label('EXIT')} ${fmt.val(String(exit))}\n` +
    (reason ? `${fmt.label('REASON')} ${reason}\n` : '') +
    rule +
    nextStep
  )
}

export function installingDependenciesProcessError(
  projectName: string,
  error: unknown,
  retry?: ScaffoldRetry
) {
  return (
    `${prefix('error')} Couldn't install the dependencies for ${colors.blue(projectName)}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('The install process exited unexpectedly.')}\n` +
    createAgainStep(retry)
  )
}

// The manager never started, so there is no exit and no output to quote.
// What is missing is the manager itself, and that is what the frame says.
export function packageManagerNotInstalled(
  projectName: string,
  pmCommand: string,
  pmArgs: string[],
  retry?: ScaffoldRetry
) {
  return (
    `${prefix('error')} Couldn't install the dependencies for ${colors.blue(projectName)}.\n` +
    `${fmt.label('COMMAND')} ${fmt.val(`${pmCommand} ${pmArgs.join(' ')}`)}\n` +
    `${fmt.label('REASON')} ${fmt.val(`${pmCommand} is not installed, or not on PATH`)}\n` +
    `${colors.red(`Install ${pmCommand} or add it to PATH.`)}\n` +
    createAgainStep(retry)
  )
}

export function manifestNotFound(projectPath: string, searchDepth: number) {
  return (
    `${prefix('error')} Couldn't read a manifest.json for this scaffold.\n` +
    `${fmt.label('PATH')} ${fmt.val(projectPath)}\n` +
    `${fmt.label('SEARCHED')} ${fmt.val(`the common locations, then every directory up to depth ${searchDepth}`)}\n` +
    `${colors.red('Add a manifest.json, or scaffold from a template that ships one.')}`
  )
}

export function manifestNotParseable(manifestPath: string, reason: string) {
  return (
    `${prefix('error')} Couldn't read a manifest.json for this scaffold.\n` +
    `${fmt.label('PATH')} ${fmt.val(manifestPath)}\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    `${colors.red('Fix that file, then create again.')}`
  )
}

// A config file the template ships that cannot be read or parsed is the
// template's to fix, the same refusal a broken package.json gets.
export function templateFileNotReadable(filePath: string, reason: string) {
  return (
    `${prefix('error')} Couldn't read the template's ${colors.blue(path.basename(filePath))}.\n` +
    `${fmt.label('PATH')} ${fmt.val(filePath)}\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    `${colors.red('Fix that file in the template, then create again.')}`
  )
}

// A package.json that exists and does not parse is a broken template. Writing
// a minimal one in its place would drop the author's dependencies and scripts.
export function templatePackageJsonNotParseable(
  packageJsonPath: string,
  reason: string
) {
  return (
    `${prefix('error')} Couldn't read the template's ${colors.blue('package.json')}.\n` +
    `${fmt.label('PATH')} ${fmt.val(packageJsonPath)}\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    `${colors.red('Fix that file in the template, then create again.')}`
  )
}

export function writingPackageJsonMetadata() {
  return `${prefix('debug')} create write file=package.json`
}

export function writingPackageJsonMetadataError(error: unknown) {
  return (
    `${prefix('error')} Couldn't write ${colors.blue('package.json')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

function undeclaredReasonText(manager: string, reason: UndeclaredReason) {
  const probe = `${manager} --version`

  switch (reason.kind) {
    case 'missing':
      return `${manager} is not on PATH`
    case 'timeout':
      return `${probe} did not answer within ${reason.seconds}s`
    case 'exit':
      return `${probe} exited with code ${reason.code}`
    case 'spawn':
      return `${probe} could not start (${reason.code})`
    default:
      return `${probe} printed no version`
  }
}

// The second probe may wait three times as long, so the wait is explained
// before it starts and the create never sits silent past the first limit.
export function packageManagerAskedAgain(
  manager: Exclude<ScaffoldPackageManager, 'deno'>,
  waitedSeconds: number,
  limitSeconds: number
) {
  return (
    `${prefix('info')} ${colors.blue(`${manager} --version`)} did not answer within ${waitedSeconds}s. ` +
    `Asking once more, for up to ${limitSeconds}s…`
  )
}

// The create still succeeds without the field, so its absence is said once
// with the cause, and the line to add is spelled out for the user to paste.
export function packageManagerUndeclared(
  manager: Exclude<ScaffoldPackageManager, 'deno'>,
  reason: UndeclaredReason
) {
  return (
    `${prefix('warn')} Left ${colors.blue('package.json')} without a ${colors.blue('packageManager')} field.\n` +
    `${fmt.label('REASON')} ${fmt.val(undeclaredReasonText(manager, reason))}\n` +
    `The project is fine. Add ${colors.blue(`"packageManager": "${manager}@<version>"`)} to pin the manager.`
  )
}

export function writingDenoJsonc() {
  return `${prefix('debug')} create write file=deno.jsonc`
}

export function writingDenoJsoncError(error: unknown, fileName = 'deno.jsonc') {
  return (
    `${prefix('error')} Couldn't write ${colors.blue(fileName)}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function writingTemplateProvenance() {
  return `${prefix('debug')} create write file=.extension-create.json`
}

export function writingTemplateProvenanceError(error: unknown) {
  return (
    `${prefix('warn')} Couldn't write ${colors.blue('.extension-create.json')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `The project is fine. Only the template provenance record is missing.`
  )
}

export function writingManifestJsonMetadata() {
  return `${prefix('debug')} create write file=manifest.json`
}

// The one manifest key the scaffold writes rather than copies, so the id the
// project now answers to is readable, and so is the template's that it left.
export function wroteProjectAddonId(addonId: string, replaced: string[] = []) {
  const was = replaced.length ? ` was=${replaced.join(',')}` : ''

  return `${prefix('debug')} create manifest addon-id=${addonId}${was}`
}

export function writingManifestJsonMetadataError(error: unknown) {
  return (
    `${prefix('error')} Couldn't write ${colors.blue('manifest.json')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function writingStoreMetadata(projectName: string) {
  return `${prefix('debug')} create write file=STORE.md name=${projectName}`
}

export function writingStoreMetadataError(error: unknown) {
  return (
    `${prefix('warn')} Couldn't update ${colors.blue('STORE.md')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `Edit the listing name in ${colors.blue('STORE.md')} before you submit.`
  )
}

export function writingReadmeMetaData() {
  return `${prefix('debug')} create write file=README.md`
}

export function writingAgentsFile() {
  return `${prefix('debug')} create write file=AGENTS.md`
}

export function writingGitIgnore() {
  return `${prefix('debug')} create write file=.gitignore`
}

// The path has its own row: a failed read of a folder names none in its text.
export function writingGitIgnoreError(gitIgnorePath: string, error: unknown) {
  return (
    `${prefix('error')} Couldn't write ${colors.blue('.gitignore')}.\n` +
    `${fmt.label('PATH')} ${fmt.val(gitIgnorePath)}\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function writingReadmeMetaDataError(error: unknown) {
  return (
    `${prefix('error')} Couldn't write ${colors.blue('README.md')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function writingAgentsFileError(error: unknown) {
  return (
    `${prefix('error')} Couldn't write ${colors.blue('AGENTS.md')}.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('Check the file permissions, then try again.')}`
  )
}

export function cantSetupBuiltInTests(error: unknown) {
  return (
    `${prefix('error')} Couldn't set up the built-in tests.\n` +
    `${fmt.label('REASON')} ${fmt.val(fmt.truncate(String(error)))}\n` +
    `${colors.red('The extension itself is fine. Re-run')} ${colors.blue('extension create')}${colors.red(', or skip the tests.')}`
  )
}

export function keepingExistingGitignore(projectName: string) {
  return (
    `${prefix('info')} ${colors.blue(projectName)} already has a ${colors.blue('.gitignore')}.\n` +
    'Keeping its rules and adding the template rules it lacks.'
  )
}

export function keepingExistingMcpConfig(projectName: string) {
  return (
    `${prefix('info')} ${colors.blue(projectName)} already has a ${colors.blue('.mcp.json')}.\n` +
    'Keeping it as it is. The template file was not written over it.'
  )
}

export function keepingExistingAgentsFile(projectName: string) {
  return (
    `${prefix('info')} ${colors.blue(projectName)} already has an ${colors.blue('AGENTS.md')}.\n` +
    'Keeping it as it is. No new one was written over it.'
  )
}

// The add names the project folder: a bare `git add -A` would stage every
// other change in the enclosing repository. Forward slashes suit every shell.
export function enclosingRepositoryKept(projectName: string, folder: string) {
  const posix = folder.replace(/\\/g, '/')
  const target = /^[\w./:-]+$/.test(posix) ? posix : `"${posix}"`

  return (
    `${prefix('info')} ${colors.blue(projectName)} is inside a git repository, so it got no repository of its own.\n` +
    `Left it uncommitted. Review the scaffold and, from this folder, run ${colors.blue(`git add ${target} && git commit`)} yourself.`
  )
}

export function existingRepositoryKept(projectName: string) {
  return (
    `${prefix('info')} ${colors.blue(projectName)} is already a git repository with history.\n` +
    `Left it uncommitted. Review the scaffold and run ${colors.blue('git add -A && git commit')} yourself.`
  )
}
