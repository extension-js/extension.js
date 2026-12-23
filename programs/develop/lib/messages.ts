// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import type {Stats, StatsAsset} from '@rspack/core'
import colors, {supportsColor} from 'pintor'
import type {DevOptions, Manifest} from '../types'
import {stripLoaderWrapper} from './build-summary'
import type {BuildToolchain} from './build-toolchain'
import {isChromiumBasedBrowser, isGeckoBasedBrowser} from './constants'
import type {InstallFailure} from './install-registry-failure'
import {isUsageLaunchCode} from './launch-codes'
import {
  artifactNoun,
  browserDisplayName,
  type Channel,
  fmt,
  hasChannelPrefix,
  prefix,
  stripChannelPrefix
} from './messaging'
import {foldOutputFiles, type OutputFile} from './output-files'
import {asAskedPath, displayPath} from './paths'

// Imported for local use and re-exported: consumers and snapshots read fmt
// from this module, and the definition now lives in messaging.ts.

function getLoggingPrefix(type: Channel, text?: string): string {
  return prefix(type, text)
}

function isPathLike(input: string) {
  return input.includes('/') || input.includes('\\') || path.isAbsolute(input)
}

export function resolvedWorkspaceManifest(
  projectPath: string,
  manifestPath: string
) {
  const manifestDir = path.dirname(manifestPath)
  const packageDir =
    path.basename(manifestDir) === 'src'
      ? path.dirname(manifestDir)
      : manifestDir
  const display = path.relative(projectPath, packageDir) || packageDir

  return (
    `${getLoggingPrefix('info')} ${colors.gray('Workspace root detected.')}\n` +
    `${colors.gray('PACKAGE')} ${colors.underline(display)}`
  )
}

// Said out loud because the alternative is a build whose output, special
// folders and install all silently belong to a project the author never named.
export function declinedProjectRoot(
  projectManifestPath: string,
  manifestPath: string,
  previewing = false,
  rootDir = path.dirname(manifestPath)
) {
  // A preview compiles nothing, so there is no build to keep anything out of.
  const consequence = previewing
    ? 'That project does not depend on Extension.js, so its dist, its special folders and its config stay out of this preview. Name that project folder, or depend on Extension.js there, to use it as the project root.'
    : 'That project does not depend on Extension.js, so its dist, its special folders and its dependencies stay out of this build. Add a package.json next to your manifest, or depend on Extension.js there, to use it as the project root.'

  return (
    `${getLoggingPrefix('info')} ${colors.gray(`Using ${path.basename(rootDir)}/ as the project root.`)}\n` +
    `${colors.gray('IGNORED')} ${colors.underline(projectManifestPath)}\n` +
    `${colors.gray(consequence)}`
  )
}

// A build reads one manifest, and the other file may ask for other permissions.
export function usingManifestOver(
  projectPath: string,
  manifestPath: string,
  ignored: ReadonlyArray<{path: string; webApp: boolean}>
) {
  const shown = (filePath: string) =>
    path.relative(projectPath, filePath) || filePath

  return [
    `${getLoggingPrefix('info')} ${colors.gray(`Using ${shown(manifestPath)} as the extension manifest.`)}`,
    ...ignored.map(
      (other) =>
        `${colors.gray('IGNORED')} ${colors.underline(shown(other.path))}${other.webApp ? colors.gray(' (a web app manifest)') : ''}`
    ),
    ...(ignored.every((other) => other.webApp)
      ? []
      : [
          colors.gray(
            'A build reads one manifest. Keep only the one your extension ships.'
          )
        ])
  ].join('\n')
}

export function remoteFetchTimedOut(target: string, ms: number) {
  return (
    `${getLoggingPrefix('error')} Timed out after ${Math.round(ms / 1000)} s fetching the remote file.\n` +
    `${colors.gray('URL')} ${colors.underline(target)}\n` +
    `Check your network, or set ${colors.blue('EXTENSION_FETCH_TIMEOUT_MS')} to allow more time.`
  )
}

export function manifestInvalidJson(manifestPath: string, error: unknown) {
  const detail = error instanceof Error ? error.message : String(error)

  return (
    `${getLoggingPrefix('error')} Couldn't parse manifest.json as JSON.\n` +
    `${colors.gray('PATH')} ${colors.underline(manifestPath)}\n` +
    `${colors.gray('REASON')} ${colors.red(detail)}\n` +
    `Fix the syntax error, then run the command again.`
  )
}

export function packageJsonInvalid(packageJsonPath: string, reason: string) {
  return (
    `${getLoggingPrefix('error')} Couldn't read package.json as JSON.\n` +
    `${colors.gray('PATH')} ${colors.underline(packageJsonPath)}\n` +
    `${colors.gray('REASON')} ${colors.red(reason)}\n` +
    `Fix the file, then run the command again.`
  )
}

export function packageJsonUnopened(packageJsonPath: string, reason: string) {
  return (
    `${getLoggingPrefix('error')} Couldn't open package.json.\n` +
    `${colors.gray('PATH')} ${colors.underline(packageJsonPath)}\n` +
    `${colors.gray('REASON')} ${colors.red(reason)}\n` +
    `Make it a file this user can read, then run the command again.`
  )
}

export function packageJsonNotAFile(packageJsonPath: string, found: string) {
  return (
    `${getLoggingPrefix('error')} package.json is ${found}, not a file.\n` +
    `${colors.gray('PATH')} ${colors.underline(packageJsonPath)}\n` +
    `Remove or rename it, or put a package.json file there, then run the command again.`
  )
}

export function packageJsonNotUtf8(packageJsonPath: string, encoding: string) {
  return (
    `${getLoggingPrefix('error')} package.json is saved as ${encoding}, which the build cannot resolve modules through.\n` +
    `${colors.gray('PATH')} ${colors.underline(packageJsonPath)}\n` +
    `Save the file as UTF-8 without a byte order mark, then run the command again.`
  )
}

export function notAnExtensionManifestError(manifestPath: string) {
  return (
    `${getLoggingPrefix('error')} manifest.json isn't a browser extension manifest.\n` +
    `It has no ${colors.blue('manifest_version')} field, so it looks like a PWA web-app manifest.\n` +
    `${colors.gray('PATH')} ${colors.underline(manifestPath)}\n` +
    `Point Extension.js at the directory that contains your extension manifest.`
  )
}

export function previewHasNothingToRun(manifestAtOutput: string) {
  return (
    `${getLoggingPrefix('error')} Preview is run-only and does not compile.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(asAskedPath(manifestAtOutput))}\n` +
    `Run ${colors.blue('extension build')} first, or pass ${colors.blue('--output-path')} an unpacked extension directory.`
  )
}

export function manifestNotFoundError(
  manifestPath: string,
  candidates: string[] = []
) {
  const base =
    `${getLoggingPrefix('error')} Manifest file not found.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(manifestPath)}\n` +
    `Ensure the path to your extension exists, then try again.`

  if (!candidates.length) return base

  const projectRoot = path.dirname(manifestPath)
  const hint =
    candidates.length === 1
      ? `Did you mean to point at this workspace package?`
      : `Did you mean to point at one of these workspace packages?`
  const suggestions = candidates
    .map((candidate) => {
      // Suggest the directory that contains the manifest, that's the path the
      // user passes to `extension dev`, not the manifest file itself.
      const dir =
        path.basename(candidate) === 'manifest.json'
          ? path.dirname(candidate)
          : candidate
      const normalized = path.basename(dir) === 'src' ? path.dirname(dir) : dir
      const display = path.isAbsolute(normalized)
        ? path.relative(projectRoot, normalized) || normalized
        : normalized

      return `  extension dev ${display}`
    })
    .join('\n')

  return `${base}\n\n${colors.gray(hint)}\n${colors.blue(suggestions)}`
}

// The manifest sits in the folder copied as is, so the way out is moving it.
export function manifestInPublicError(manifestPath: string) {
  return (
    `${getLoggingPrefix('error')} manifest.json sits in the public/ folder.\n` +
    `${colors.gray('FOUND')} ${colors.underline(manifestPath)}\n` +
    `Files in public/ are copied to the output as they are. Move manifest.json to the project root or src/, then try again.`
  )
}

export function companionManifestNotProjectError(
  manifestPath: string,
  companionManifestPath: string
) {
  const projectRoot = path.dirname(manifestPath)
  const companionDir = path.dirname(companionManifestPath)
  const display = path.relative(projectRoot, companionDir) || companionDir

  return (
    `${getLoggingPrefix('error')} Manifest file not found.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(manifestPath)}\n` +
    `The only manifest.json here belongs to a companion extension under ${colors.blue('extensions/')}.\n` +
    `Companions load next to your extension and never stand in for it.\n` +
    `${colors.gray('COMPANION')} ${colors.underline(display)}\n` +
    `Add a manifest.json at the project root or in ${colors.blue('src/')}, or point Extension.js at your extension's directory.`
  )
}

// The run-only preview quietly serves the SOURCE manifest dir when
// dist/<browser> is absent (typical after `build --browser all`, which
// writes chrome/edge/firefox but not the default chromium target). Say so,
// or the user previews unbuilt files and blames the build.
// A first dev session or build appends one line to the project's own
// .gitignore; a tracked file changing under the user is said out loud.
export function sessionStateIgnoreAdded(gitignorePath: string) {
  return `${getLoggingPrefix('info')} Added .extension-js to ${gitignorePath} so the local session state stays out of commits.`
}

export function typesFileIgnoreAdded(gitignorePath: string) {
  return `${getLoggingPrefix('info')} Added extension-env.d.ts to ${gitignorePath} so the generated types file stays out of commits.`
}

export function previewingSourceFallback(
  browser: DevOptions['browser'],
  distDir: string
) {
  return (
    `${getLoggingPrefix('warn')} No production build found at ${asAskedPath(distDir)}, previewing the source manifest directory instead.\n` +
    `Run \`extension build --browser ${String(browser)}\` first to preview the built output.`
  )
}

export function previewing(
  browser: DevOptions['browser'],
  noBrowser?: boolean
) {
  const suffix = noBrowser ? ' (no-browser mode)' : ''

  return `${getLoggingPrefix('info')} Previewing on ${capitalizedBrowserName(browser)}${suffix}.`
}

export function starting(browser: DevOptions['browser'], noBrowser?: boolean) {
  const suffix = noBrowser ? ' (no-browser mode)' : ''

  return `${getLoggingPrefix('info')} Starting on ${capitalizedBrowserName(browser)}${suffix}.`
}

// The browser accepted a dist it had refused, so the guest is running now.
export function extensionLoadRecovered() {
  return (
    `${getLoggingPrefix('success')} The browser accepted the extension.\n` +
    `It's running now.`
  )
}

// Still refused after an edit: the reason is the browser's current answer,
// not a replay of the one printed at launch.
export function extensionLoadStillRefused(reason: string) {
  return (
    `${getLoggingPrefix('error')} The browser still refuses to load this extension.\n` +
    `${colors.gray('REASON')} ${colors.red(reason)}`
  )
}

// A launcher that throws leaves a session with no browser to drive. The
// emitter alone cannot report it: its default 'error' listener discards.
export function browserLaunchFailed(
  browser: DevOptions['browser'],
  reason: string,
  code?: unknown
) {
  return (
    `${getLoggingPrefix('error')} ${capitalizedBrowserName(browser)} couldn't start, so the extension isn't running.\n` +
    // The reason is often a block of its own. Inside this one it is a detail,
    // so it loses its glyph and the frame stays one frame.
    `${hasChannelPrefix(reason) ? stripChannelPrefix(reason) : reason}\n` +
    // A value the user set ends the session, since no compile can change it.
    (isUsageLaunchCode(code)
      ? `The dev session ends here. Fix the value, then run the command again.`
      : `The dev server keeps watching, but nothing will load until this is fixed.`)
  )
}

export function authorInstallNotice(target: string) {
  return `${prefix('debug')} install  target=${target}`
}

// The first files are enough to see what kind of install this is, and a
// wiped dist would otherwise print every entry.
const LISTED_MISSING_ARTIFACTS = 5

export function developArtifactsMissing(
  missing: string[],
  rebuild?:
    | {command: string; developRoot: string; testRunOptIn?: string}
    | {watching: true}
) {
  const count = missing.length
  const listed = missing.slice(0, LISTED_MISSING_ARTIFACTS)
  const rest = count - listed.length
  const lines = [
    !rebuild
      ? `${getLoggingPrefix('error')} Extension.js is missing ${count} of its own build files.`
      : 'watching' in rebuild
        ? `${getLoggingPrefix('error')} Extension.js is missing ${count} of its own build files and the running watch build did not write them.`
        : rebuild.testRunOptIn
          ? `${getLoggingPrefix('error')} Extension.js is missing ${count} of its own build files.`
          : `${getLoggingPrefix('error')} Extension.js is missing ${count} of its own build files and could not rebuild.`,
    ...listed.map((file) => `  ${colors.underline(file)}`)
  ]

  if (rest > 0) lines.push(`  and ${rest} more`)

  lines.push(
    !rebuild
      ? `Reinstall ${fmt.code('extension')}, then run the command again.`
      : 'watching' in rebuild
        ? 'Fix the build error the watch prints, then run the command again.'
        : rebuild.testRunOptIn
          ? `A test run does not compile Extension.js into the checkout. Run ${rebuild.command} in ${rebuild.developRoot} first, or set ${rebuild.testRunOptIn}=1 to let the run compile.`
          : `Run ${fmt.code(rebuild.command)} in ${colors.underline(rebuild.developRoot)} to see the build error.`
  )

  return lines.join('\n')
}

// The tail of a failed compile of Extension.js itself, as the compiler
// printed it, so the reason sits right above the refusal.
const DEVELOP_COMPILE_OUTPUT_LINES = 40

export function developCompileOutput(output: string) {
  const lines = output.replace(/\s+$/, '').split('\n')
  const shown = lines.slice(-DEVELOP_COMPILE_OUTPUT_LINES)
  const cut = lines.length - shown.length

  return [
    `${getLoggingPrefix('error')} The rebuild of Extension.js printed:`,
    ...(cut > 0 ? [colors.gray(`  (${cut} earlier lines not shown)`)] : []),
    ...shown.map((line) => `  ${line}`)
  ].join('\n')
}

export function projectInstallInWorkspaceRoot(
  workspaceRoot: string,
  managerName = 'pnpm'
) {
  return (
    `${getLoggingPrefix('info')} This project is a ${managerName} workspace member, ` +
    `installing from the workspace root at ${colors.blue(workspaceRoot)}.`
  )
}

function installFailureReason(failure: InstallFailure): string {
  if (failure.kind === 'tarball-not-served') {
    return `The registry lists ${fmt.code(failure.packageSpec)} but is not serving its tarball yet.`
  }

  if (failure.kind === 'version-not-listed') {
    return `A dependency asks for ${fmt.code(failure.packageSpec)}, which the registry does not list yet.`
  }

  if (failure.kind === 'registry-unavailable') {
    return `The registry did not answer the install (${failure.detail}).`
  }

  return 'The install failed.'
}

function secondsLabel(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000))

  return seconds === 1 ? '1 second' : `${seconds} seconds`
}

export function projectInstallRetry(
  failure: InstallFailure,
  delayMs: number,
  attempt: number,
  attempts: number
) {
  return (
    `${getLoggingPrefix('warn')} ${installFailureReason(failure)} ` +
    `Retrying the install in ${secondsLabel(delayMs)} (attempt ${attempt} of ${attempts}).`
  )
}

export function projectInstallRegistryNotReady(
  failure: InstallFailure,
  pmName: string,
  attempts: number,
  waitedMs: number
) {
  const cause =
    failure.kind === 'registry-unavailable'
      ? 'The registry is having trouble answering right now.'
      : 'A new release takes a minute or two to reach the whole registry.'

  return (
    `${getLoggingPrefix('error')} Couldn't install the project dependencies with ${pmName}.\n` +
    `${installFailureReason(failure)}\n` +
    `${cause} Extension.js tried ${attempts} times over ${secondsLabel(waitedMs)}.\n` +
    `Run the command again in a minute. The ${pmName} error is printed above.`
  )
}

// Each setting is named the way the manager's own refusal names it.
export function projectInstallReleaseTooYoung(
  failure: Extract<InstallFailure, {kind: 'release-too-young'}>,
  pmName: string
) {
  const isDeno = failure.manager === 'deno'
  const spec = failure.packageSpec ? fmt.code(failure.packageSpec) : ''
  const release = isDeno ? spec && `the newest release matching ${spec}` : spec
  const rule = isDeno
    ? 'Deno refuses releases younger than its minimum dependency age'
    : `pnpm refuses releases younger than ${fmt.code('minimumReleaseAge')} allows`
  const lift = isDeno
    ? `set ${fmt.code('minimumDependencyAge')} in deno.json`
    : `add the package to the ${fmt.code('minimumReleaseAgeExclude')} setting`

  return (
    `${getLoggingPrefix('error')} Couldn't install the project dependencies with ${pmName}.\n` +
    `${rule}, and ${release || 'a release this project asks for'} is too young.\n` +
    `Wait until the release is old enough, pin the previous version, or ${lift}.\n` +
    `The ${pmName} error is printed above.`
  )
}

// Only managers whose npm package was seen to ship the binary get a command.
const MANAGER_INSTALL_STEP: Record<string, string> = {
  pnpm: 'npm install -g pnpm',
  yarn: 'npm install -g yarn'
}

export function projectInstallManagerNotFound(pmName: string) {
  const command = MANAGER_INSTALL_STEP[pmName]
  const step = command
    ? `Install it with ${fmt.code(command)}, then run the command again.`
    : pmName === 'npm'
      ? 'It ships with Node.js, so reinstall Node.js, then run the command again.'
      : `Install ${pmName}, then run the command again.`

  return (
    `${getLoggingPrefix('error')} Couldn't install the project dependencies with ${pmName}.\n` +
    `This project installs with ${pmName}, but ${pmName} is not on PATH.\n` +
    step
  )
}

export function projectInstallManagerNotDownloaded(
  failure: Extract<InstallFailure, {kind: 'manager-not-downloaded'}>,
  pmName: string,
  // Set only when Extension.js chose the registry Corepack asked.
  registryReadFrom?: 'npm_config_registry' | '.npmrc'
) {
  const from = failure.registry ? ` from ${fmt.code(failure.registry)}` : ''
  const detail = failure.detail ? ` (${failure.detail})` : ''
  const origin =
    registryReadFrom === '.npmrc'
      ? "Extension.js pointed Corepack at that registry because the project's .npmrc names it.\n"
      : registryReadFrom === 'npm_config_registry'
        ? `Extension.js pointed Corepack at that registry because ${fmt.code('npm_config_registry')} names it.\n`
        : ''

  return (
    `${getLoggingPrefix('error')} Couldn't install the project dependencies with ${pmName}.\n` +
    `Corepack could not download ${pmName}${from}${detail}, so ${pmName} never started.\n` +
    origin +
    `Check that the registry serves ${pmName} and can be reached, or set ${fmt.code('COREPACK_NPM_REGISTRY')} to one that does.\n` +
    `The Corepack error is printed above.`
  )
}

// Only the project's own manager installs, so its failure is the last word.
export function projectInstallFailed(
  pmName: string,
  exitCode: number | null | undefined,
  reason?: string
) {
  const what =
    typeof exitCode === 'number'
      ? `${pmName} exited with code ${exitCode}. The ${pmName} error is printed above.`
      : `${pmName} could not start${reason ? ` (${reason})` : ''}.`

  return (
    `${getLoggingPrefix('error')} Couldn't install the project dependencies with ${pmName}.\n` +
    `${what}\n` +
    `Fix it, or run ${fmt.code(`${pmName} install`)} yourself, then run the command again.`
  )
}

export function projectInstallScriptsDisabled(pmName: string) {
  return (
    `${getLoggingPrefix('info')} Installing the project dependencies with ${pmName}…\n` +
    `Lifecycle scripts are disabled for safety.\n` +
    `Set ${colors.blue('EXTENSION_ALLOW_INSTALL_SCRIPTS=true')} to run them.`
  )
}

export function projectInstallWroteLockfile(pmName: string, lockfile: string) {
  return (
    `${getLoggingPrefix('info')} ${pmName} wrote a new lockfile, since the project had none.\n` +
    `${colors.gray('PATH')} ${colors.underline(lockfile)}\n` +
    'Commit it to pin the versions, or delete it to leave the project as it was.'
  )
}

export function anotherDevSessionActive(
  browser: string,
  pid: number,
  runId: string
) {
  const run = runId ? `, run ${runId}` : ''

  return (
    `${getLoggingPrefix('warn')} Another dev session is already writing dist/${browser} (PID ${pid}${run}).\n` +
    `Both sessions rebuild the same output, so the last compile wins.\n` +
    `Stop the other session. A distinct ${fmt.code('EXTENSION_INSTANCE_ID')} keeps the ports apart, but ready.json and the eval token hold one session per browser.`
  )
}

// A dev session owns its contract, so another command beside it leaves it be.
export function liveDevSessionOwnsContract(
  command: string,
  pid: number,
  readyPath: string
) {
  return (
    `${getLoggingPrefix('warn')} A live dev session (PID ${pid}) owns ${colors.underline(asAskedPath(readyPath))}, so this ${command} run leaves its ready.json and events.ndjson as they are.\n` +
    `The output folder is shared, so the dev browser may pick up the files this ${command} writes. Stop the dev session first for a clean ${command} receipt.`
  )
}

// The session contract is the only way a tool learns the run's state, so a
// write that failed is said once instead of leaving the tool to time out.
export function sessionContractUnwritable(filePath: string, reason: string) {
  return (
    `${getLoggingPrefix('warn')} Could not write ${colors.underline(asAskedPath(filePath))} (${reason}).\n` +
    `Tools that read the session contract, such as ${fmt.code('--wait')} and ${fmt.code('extension doctor')}, see no update until it can be written.`
  )
}

const PROTECTED_FOLDER_NAMES = {
  project: 'the project root or a folder above it',
  cwd: 'the current folder or a folder above it',
  home: 'the home folder or a folder above it',
  'session-state': 'where Extension.js keeps session state and browser profiles'
} as const

export function buildOutDirInvalid(
  value: string,
  reason: 'project-root' | 'not-a-build' | keyof typeof PROTECTED_FOLDER_NAMES,
  resolved?: string,
  where: 'inside' | 'outside' = 'outside'
) {
  if (reason === 'project-root') {
    return (
      `${getLoggingPrefix('error')} ${fmt.code('--out-dir')} needs a folder path other than the project root, got ${fmt.code(value || '(empty)')}.\n` +
      `Pass a folder such as ${fmt.code('--out-dir build')}, and the build writes ${fmt.code('build/<browser>')}.`
    )
  }

  const why =
    reason === 'not-a-build'
      ? `got ${fmt.code(value)}, and ${fmt.code(String(resolved))} is ${where} the project and holds files no extension build wrote`
      : `got ${fmt.code(value)}, which resolves to ${fmt.code(String(resolved))}, ${PROTECTED_FOLDER_NAMES[reason]}`
  const fix =
    reason === 'not-a-build'
      ? `The build replaces that folder, so nothing was deleted. Pass a folder that does not exist yet, or one a previous build wrote, which holds ${fmt.code('manifest.json')}.`
      : `The build replaces ${fmt.code('<out-dir>/<browser>')}, so nothing was deleted. Pass a folder of its own such as ${fmt.code('--out-dir build')}.`

  return `${getLoggingPrefix('error')} ${fmt.code('--out-dir')} ${why}.\n${fix}`
}

// The stock dist/<browser> holding something a build did not write.
export function buildOutputFolderForeign(resolved: string) {
  return (
    `${getLoggingPrefix('error')} The build output folder ${fmt.code(resolved)} holds files no extension build wrote.\n` +
    `The build replaces that folder, so nothing was deleted. Move or delete it, or build beside it with ${fmt.code('--out-dir build')}.`
  )
}

// Output used to land beside a manifest found below the named folder.
export function leftoverOutputFolder(leftover: string, current: string) {
  return (
    `${getLoggingPrefix('warn')} An earlier build left output in ${fmt.code(displayPath(leftover))}, and that folder is no longer written.\n` +
    `Output now goes to ${fmt.code(displayPath(current))} at the project root. The old folder was left as it is and can be removed.`
  )
}

// A config hook can point the bundler anywhere, and the bundler empties the
// folder it is pointed at.
export function buildOutputPathRefused(
  resolved: string,
  reason: keyof typeof PROTECTED_FOLDER_NAMES
) {
  return (
    `${getLoggingPrefix('error')} ${fmt.code('output.path')} in the extension config resolves to ${fmt.code(resolved)}, ${PROTECTED_FOLDER_NAMES[reason]}.\n` +
    `The build empties its output folder before it writes, so nothing was built and nothing was deleted. Point ${fmt.code('output.path')} at a folder of its own such as ${fmt.code('build')}.`
  )
}

// The compile is done and the finished folder could not take its place.
export function buildOutputFolderNotWritable(folder: string, reason: string) {
  return (
    `${getLoggingPrefix('error')} Couldn't write the build into its output folder.\n` +
    `${colors.gray('PATH')} ${colors.underline(folder)}\n` +
    `${colors.gray('REASON')} ${colors.red(reason)}\n` +
    `Make that folder writable, or pick another with ${colors.blue('--out-dir')}, then run the build again.`
  )
}

export function buildOutputNotPublished(distPath: string, error: unknown) {
  return (
    `${getLoggingPrefix('error')} Couldn't move the finished build into place.\n` +
    `${colors.gray('PATH')} ${colors.underline(distPath)}\n` +
    `${colors.red(describeThrown(error))}\n` +
    `Close whatever holds that folder open, check that it is writable, then run the build again.`
  )
}

export function buildZipDirInvalid(
  value: string,
  reason: 'empty' | 'outside' | 'inside-build',
  resolved?: string
) {
  const why =
    reason === 'empty'
      ? `needs a folder path, got ${fmt.code(value || '(empty)')}`
      : reason === 'outside'
        ? `got ${fmt.code(value)}, a relative path that leaves the project`
        : `got ${fmt.code(value)}, a folder inside the build output, which ships whole`
  const fix =
    reason === 'outside'
      ? `Pass a folder inside the project such as ${fmt.code('--zip-dir release')}, or the absolute path ${fmt.code(String(resolved))} to write there on purpose.`
      : `Pass a folder such as ${fmt.code('--zip-dir release')}, and the archive is written as ${fmt.code('release/<name>-<browser>.zip')}.`

  return `${getLoggingPrefix('error')} ${fmt.code('--zip-dir')} ${why}.\n${fix}`
}

// One line per loopback origin, with where it sits, then the per-mode recipe.
export function productionLoopbackOrigins(
  origins: Array<{pattern: string; where: string}>
) {
  const list = origins
    .map((origin) => `  ${fmt.code(origin.pattern)} in ${origin.where}`)
    .join('\n')

  return (
    `${getLoggingPrefix('warn')} The production manifest reaches the local machine:\n${list}\n` +
    `Store reviewers read a loopback origin as host access with no purpose in a published extension. Keep it to development with an ${fmt.code('$EXTENSION_PUBLIC_*')} placeholder in the manifest and its value in ${fmt.code('.env.development')}.`
  )
}

export function productionLoopbackOriginsText(
  origins: Array<{pattern: string; where: string}>
) {
  const list = origins
    .map((origin) => `${origin.pattern} in ${origin.where}`)
    .join(', ')

  return `the production manifest reaches the local machine (${list}). Keep loopback origins to development with an $EXTENSION_PUBLIC_* placeholder and a .env.development value.`
}

// A production bundle written over a live dev session's folder takes the dev
// stubs and the control file away from the browser that is running them, so
// the build stops before it writes anything.
export function buildSharesDevDist(
  browser: string,
  distDisplay: string,
  pid: number
) {
  return (
    `${getLoggingPrefix('error')} A dev session (PID ${pid}) owns ${distDisplay}, so this build was not written.\n` +
    `Stop that session, or pass ${fmt.code('--out-dir <path>')} to write the ${browser} build next to it and keep the dev session as it is.`
  )
}

export function anotherDevSessionRefused(
  browser: string,
  pid: number,
  port: number | null
) {
  const where = port ? ` on port ${port}` : ''

  return (
    `${getLoggingPrefix('error')} Another dev session already owns dist/${browser} (PID ${pid}${where}).\n` +
    `A second session would overwrite its eval token and leave its contract pointing at the wrong one.\n` +
    `Stop that session first. One dev session per browser owns dist/${browser}, whatever its ${fmt.code('EXTENSION_INSTANCE_ID')}.`
  )
}

export function buildAssetsTree(
  stats: Stats | undefined,
  outputFiles?: OutputFile[]
): string {
  const statsJson = stats?.toJson?.({
    all: false,
    assets: true
  })
  const assets: StatsAsset[] = statsJson?.assets || []
  const tree = getAssetsTree(assets)

  if (!tree || !outputFiles?.length) return tree

  const folded = foldOutputFiles(
    outputFiles,
    assets.map((asset) => asset?.name)
  )

  if (folded.count === 0) return tree

  const noun = folded.sourceMapsOnly ? 'source map' : 'file'

  return (
    tree +
    colors.gray(
      `+ ${pluralize(folded.count, noun)} not shown (${getFileSize(folded.bytes)})`
    ) +
    '\n'
  )
}

export function buildComplete(
  browser: DevOptions['browser'],
  distDisplayPath: string,
  totalBytes?: number,
  mode?: 'development' | 'production' | 'none',
  sourceMapBytes?: number
) {
  const noun = artifactNoun(String(browser))
  // The closer said production whatever the build ran as, so a build passed
  // --mode development finished by reporting the opposite of what it did.
  const builtFor =
    mode === 'development'
      ? 'built for development in'
      : mode === 'none'
        ? 'built in'
        : 'built for production in'
  // The size is what ships. Maps sit beside it and no zip carries them.
  const maps =
    typeof sourceMapBytes === 'number' && sourceMapBytes > 0
      ? `, plus ${getHumanSize(sourceMapBytes)} of source maps left out of the zip`
      : ''
  const size =
    typeof totalBytes === 'number' && totalBytes > 0
      ? ` (${getHumanSize(totalBytes)}${maps})`
      : ''

  return (
    `${getLoggingPrefix('success')} ${noun} ${builtFor} ` +
    `${colors.underline(distDisplayPath)}${size}.`
  )
}

// A store reviewer rebuilds the package and compares; the versions that made
// it are what the note has to quote for the rebuild to match.
export function buildToolchain(toolchain: BuildToolchain) {
  const packageManager = toolchain.package_manager
    ? `, ${toolchain.package_manager.name} ${toolchain.package_manager.version}`
    : ''

  return (
    `${getLoggingPrefix('info')} Built with Node ${toolchain.node}${packageManager} ` +
    `and Extension.js ${toolchain.extension_js}. Name these versions in the ` +
    `store's reviewer note so a reviewer can rebuild it and match these bytes.`
  )
}

// A first build ends here, so its last line is how to see the result.
// Safari loads through Xcode, which the Safari build says for itself.
export function buildNextStep(
  browser: DevOptions['browser'],
  distDisplayPath: string
): string | undefined {
  const name = String(browser)
  const preview = colors.blue(`extension preview --browser=${name}`)
  const dist = colors.underline(distDisplayPath)

  if (isGeckoBasedBrowser(name)) {
    return (
      `${getLoggingPrefix('info')} To try it in ${browserDisplayName(name)}, open ` +
      `${colors.underline('about:debugging#/runtime/this-firefox')} and choose ` +
      `Load Temporary Add-on on ${dist}/manifest.json. ${preview} opens it for you.`
    )
  }

  if (!isChromiumBasedBrowser(name)) return undefined

  const page = name === 'edge' ? 'edge://extensions' : 'chrome://extensions'

  return (
    `${getLoggingPrefix('info')} To try it in ${browserDisplayName(name)}, open ` +
    `${colors.underline(page)}, turn on Developer mode and choose Load unpacked ` +
    `on ${dist}. ${preview} opens it for you.`
  )
}

export function operaBuildUnminified() {
  return (
    `${getLoggingPrefix('info')} Opera Add-ons reviews readable source, so this build does ` +
    `not minify first-party code. Pass ${colors.blue('--minify')} to minify it anyway.`
  )
}

function pluralize(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? '' : 's'}`
}

export function addonLintSummary(
  errorCount: number,
  warningCount: number,
  distDisplay: string
) {
  const parts: string[] = []
  if (errorCount > 0) parts.push(pluralize(errorCount, 'error'))
  if (warningCount > 0) parts.push(pluralize(warningCount, 'warning'))

  return (
    `${getLoggingPrefix('warn')} Store check for addons.mozilla.org: ` +
    `addons-linter found ${parts.join(' and ')} in ${colors.underline(distDisplay)}`
  )
}

// Linter errors get the warning glyph, linter warnings the quieter info one,
// so the ones AMO rejects outright stand apart at a glance.
export function addonLintFinding(
  level: 'error' | 'warning',
  code: string,
  message: string,
  location: string,
  attribution?: string
) {
  const glyph = getLoggingPrefix(level === 'error' ? 'warn' : 'info')
  const where = location ? ` ${colors.gray(`(${location})`)}` : ''
  const from = attribution ? ` ${colors.gray(attribution)}` : ''

  return `${glyph} AMO ${level} ${colors.yellow(code)}: ${message}${where}${from}`
}

// The finding stays, because AMO still reports it on a submission. What this
// adds is whose code it is, which the file name alone can get exactly wrong:
// `shared/framework.js` is our chunk name for the project's own dependencies.
export function addonLintDependencyAttribution(
  packages: string[],
  onlyDependencies: boolean
) {
  if (packages.length === 0) return ''

  const named = packages.slice(0, 3).join(', ')
  const rest = packages.length > 3 ? `, +${packages.length - 3} more` : ''

  return onlyDependencies
    ? `- this file is bundled dependency code (${named}${rest}), not yours`
    : `- this file also bundles ${named}${rest}, so the finding may be theirs`
}

// Library code never names a browser API, so an API-name finding is the
// author's own and the engine already has the fix: `EnvPlugin` replaces the
// browser name at compile time and the production minifier drops the branch.
export function addonLintUnsupportedApiFix(browser: string) {
  return (
    `- this names a browser API, so it is your code, not a library's: guard it with a build-time check of ` +
    `process.env.EXTENSION_PUBLIC_BROWSER (return early when it reads "${browser}") and the production build drops the branch from the ${browser} bundle`
  )
}

// A size finding is fixed by the shape of the bundle, not by whose code it
// is, and only a page can be handed more than one file.
export function addonLintFileTooLargeFix(
  limitMb: number,
  singleFileSurface: string | null
) {
  const limit = `addons.mozilla.org does not parse a file of ${limitMb} MB or more`

  const article = /^[aeiou]/i.test(singleFileSurface || '') ? 'an' : 'a'

  return singleFileSurface
    ? `- ${limit}, and Firefox loads ${article} ${singleFileSurface} as one file, so the build cannot split it: ` +
        `load a large dependency with a dynamic import() so it ships as its own file under the limit, or remove it`
    : `- ${limit}: split the largest module or data in this file into parts under the limit`
}

// The limit is the store's, but this line is the build's own: it is printed
// when no linter answered, so it does not carry the AMO finding label.
export function fileTooLargeForStore(file: string, bytes: number, fix: string) {
  const size = `${(bytes / (1024 * 1024)).toFixed(1)} MB`

  return `${getLoggingPrefix('warn')} Firefox build: ${colors.underline(file)} is ${size} ${colors.gray(fix)}`
}

export function addonLintReviewerNote(noteDisplay: string) {
  return (
    `${getLoggingPrefix('info')} Notes to reviewer for addons.mozilla.org are at ${colors.underline(noteDisplay)} ` +
    `(paste its bundled libraries section into the submission, the author findings are yours to fix)`
  )
}

export function addonLintMore(hiddenCount: number, distDisplay: string) {
  return (
    `${getLoggingPrefix('info')} ${pluralize(hiddenCount, 'more finding')} not shown. ` +
    `Run ${colors.blue(`npx addons-linter ${distDisplay}`)} for the full report.`
  )
}

// A build that ran no lint to the end says where the last lint's note went.
function retiredReviewerNote(staleNote: string | null) {
  return staleNote
    ? ` The reviewer note of the last lint moved to ${colors.underline(staleNote)}, since it does not describe this build.`
    : ''
}

export function addonLintNotInstalled(
  installHint: string,
  staleNote: string | null = null
) {
  const retired = retiredReviewerNote(staleNote)

  return (
    `${getLoggingPrefix('info')} Skipped the addons.mozilla.org lint: addons-linter is not installed. ` +
    `Install it with: ${colors.blue(installHint)}, or turn the lint off with ${colors.blue('--no-addon-lint')} ` +
    `or ${colors.blue('commands.build.addonLint: false')} in extension.config.js.${retired}`
  )
}

export function addonLintFailed(
  reason: string,
  distDisplay: string,
  staleNote: string | null = null
) {
  return (
    `${getLoggingPrefix('warn')} Store check for addons.mozilla.org did not finish: ${reason}. ` +
    `The build is complete, run ${colors.blue(`npx addons-linter ${distDisplay}`)} to see what AMO would flag.` +
    retiredReviewerNote(staleNote)
  )
}

// npx would run the same install that just failed to load, so the advice is
// the one step that replaces it.
export function addonLintUnusable(
  reason: string,
  installHint: string,
  staleNote: string | null = null
) {
  return (
    `${getLoggingPrefix('warn')} Store check for addons.mozilla.org did not finish: ${reason}. ` +
    `The build is complete. Reinstall the linter with ${colors.blue(installHint)} and build again to see what AMO would flag, ` +
    `or turn the lint off with ${colors.blue('--no-addon-lint')}.` +
    retiredReviewerNote(staleNote)
  )
}

// Another install stood in for a copy that threw, which changes the version
// in use, so the copy that failed and the one that loaded are both named.
export function optionalCopyFellBack(
  dependencyId: string,
  failed: {copy: string; why: string}[],
  usedCopy: string
) {
  const broken = failed.map(({copy, why}) => `${copy} (${why})`).join(', ')

  return (
    `${getLoggingPrefix('warn')} ${dependencyId} could not be loaded from ${broken}. ` +
    `The copy at ${usedCopy} is used instead. Install ${dependencyId} in the project to choose the copy yourself.`
  )
}

export function addonLintFailedDebug(reason: string) {
  return `${getLoggingPrefix('debug')} addon-lint failed=true reason="${reason}"`
}

// A step after the compile can fail with the folder already in place, and
// the closer then says so, or it reads against the compile line above it.
export function buildFailed(errorCount: number, outputInPlace?: string) {
  const count = Math.max(1, Math.floor(errorCount || 1))
  const noun = count === 1 ? 'error' : 'errors'
  const output = outputInPlace
    ? ` The output folder ${colors.underline(outputInPlace)} is in place and loads as built.`
    : ''

  return `${getLoggingPrefix('error')} Build failed with ${count} ${noun}.${output}`
}

type BuildWarningCategory =
  | 'Performance'
  | 'Deprecation'
  | 'Configuration'
  | 'Compatibility'
  | 'Runtime-risk'
  | 'Warning'

// Bundler warnings arrive in several shapes (strings, rspack WebpackError,
// plugin objects); this loose view lists every field the formatters probe.
type LooseBuildWarning =
  | string
  | null
  | undefined
  | {
      message?: unknown
      details?: unknown
      reason?: unknown
      description?: unknown
      name?: unknown
      moduleName?: unknown
      moduleIdentifier?: unknown
      originName?: unknown
      pluginName?: unknown
      file?: unknown
      chunkName?: unknown
    }

// eslint-disable-next-line no-control-regex
const ANSI_CODES = /\u001b\[[0-9;]*m/g
const WARNING_HEAD_MARKER =
  // eslint-disable-next-line no-control-regex
  /^\s*(?:\u001b\[[0-9;]*m)*⚠\s*(?:\u001b\[[0-9;]*m)*\s?/

// The bundler renders every warning it reports with a warning-sign head
// marker and a bar gutter on each following line. That is its frame, not
// the warning's text, so both are read off before the text is framed here.
function stripBundlerDecoration(message: string): string {
  // The bundler colors its frame by its own reading of the environment,
  // so the text is made plain when the stream it goes to takes no color.
  const text = supportsColor(process.stdout)
    ? message
    : message.replace(ANSI_CODES, '')

  return text
    .replace(/\r/g, '')
    .split('\n')
    .map((line, index) =>
      index === 0
        ? line.replace(WARNING_HEAD_MARKER, '')
        : line.replace(/^\s*│ ?/, '')
    )
    .join('\n')
    .trim()
}

function cleanWarningText(message: string): string {
  return stripLoaderWrapper(stripBundlerDecoration(message))
}

function getWarningMessage(warning: LooseBuildWarning): string {
  if (!warning) return ''

  if (typeof warning === 'string') {
    return cleanWarningText(warning)
  }

  const candidates = [
    warning.message,
    warning.details,
    warning.reason,
    warning.description
  ]

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return cleanWarningText(candidate)
    }
  }

  return ''
}

function getWarningSource(warning: LooseBuildWarning): string {
  if (!warning || typeof warning === 'string') return 'bundler'

  const candidates = [
    warning.name,
    warning.moduleName,
    warning.moduleIdentifier,
    warning.originName,
    warning.pluginName
  ]

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }

  return 'bundler'
}

function getWarningArtifact(warning: LooseBuildWarning): string {
  if (!warning || typeof warning === 'string') return ''

  const candidates = [warning.file, warning.chunkName, warning.moduleName]

  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim()) {
      return candidate.trim()
    }
  }

  return ''
}

// The lines the bundler draws a source excerpt with: its corners, the line
// numbers before a bar, and the underline row.
const CODE_FRAME_LINE = /^\s*(?:[╭╰·]|\d+\s*│)/

function classifyWarning(
  message: string,
  source: string
): BuildWarningCategory {
  // A code frame and a file path hold the author's own words, so neither
  // decides the label. Frame lines and a source that is a path are left out.
  const said = message
    .split('\n')
    .filter((line) => !CODE_FRAME_LINE.test(line))
    .join('\n')
  const namedSource = /[\\/!|]/.test(source) ? '' : source
  const haystack = `${said} ${namedSource}`.toLowerCase()

  if (
    haystack.includes('performance') ||
    haystack.includes('asset size') ||
    haystack.includes('entrypoint size') ||
    haystack.includes('exceeds the recommended size') ||
    haystack.includes('hints')
  ) {
    return 'Performance'
  }

  if (
    haystack.includes('deprecat') ||
    haystack.includes('[dep_') ||
    haystack.includes('legacy')
  ) {
    return 'Deprecation'
  }

  if (
    haystack.includes('invalid') ||
    haystack.includes('unknown option') ||
    haystack.includes('configuration') ||
    haystack.includes('schema')
  ) {
    return 'Configuration'
  }

  if (
    haystack.includes('manifest') ||
    haystack.includes('browser') ||
    haystack.includes('target')
  ) {
    return 'Compatibility'
  }

  if (
    haystack.includes('runtime') ||
    haystack.includes('will fail') ||
    haystack.includes('cannot resolve') ||
    haystack.includes('service_worker')
  ) {
    return 'Runtime-risk'
  }

  return 'Warning'
}

function suggestedHintForWarning(category: BuildWarningCategory): string {
  if (category === 'Performance') {
    return 'Inspect the largest startup bundles and split optional code paths.'
  }

  if (category === 'Deprecation') {
    return 'Move to the supported API or plugin path before the next update.'
  }

  if (category === 'Configuration') {
    return 'Review extension and bundler config keys, then remove or rename invalid options.'
  }

  if (category === 'Compatibility') {
    return 'Verify browser target and manifest compatibility for this build.'
  }

  if (category === 'Runtime-risk') {
    return 'Address this before release. It may fail or degrade at runtime.'
  }

  return 'Re-run with EXTENSION_VERBOSE=1 to inspect full warning details.'
}

export function buildWarningsDetails(warnings: LooseBuildWarning[]): string {
  if (!Array.isArray(warnings) || warnings.length === 0) return ''

  const blocks: string[] = []

  warnings.forEach((warning, index) => {
    const message = getWarningMessage(warning)
    const source = getWarningSource(warning)
    const artifact = getWarningArtifact(warning)
    const category = classifyWarning(message, source)
    const hint = suggestedHintForWarning(category)

    if (!message) {
      blocks.push(
        `${getLoggingPrefix('warn', 'Warning')} Warning ${index + 1}: details were suppressed by tool output.\n` +
          `${formatWarningLabelLine('Source', colors.gray(source))}\n` +
          `${formatWarningLabelLine(
            'Hint',
            'Re-run with EXTENSION_VERBOSE=1 to inspect full warning messages.'
          )}`
      )

      return
    }

    const performanceWarning = parsePerformanceWarning(
      warning,
      source,
      artifact
    )

    if (performanceWarning) {
      blocks.push(performanceWarning)

      return
    }

    // A warning that opens with the channel glyph framed itself where it was
    // written, so it prints as is: no category, no source row, no hint.
    if (hasChannelPrefix(message)) {
      blocks.push(message)

      return
    }

    // A body with a second line explains itself. The generic hint is for the
    // one-line warnings the bundler reports with nothing else to go on.
    const [headline, ...body] = message
      .split('\n')
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter(Boolean)
    const explained = body.length > 0
    const artifactSuffix = artifact ? ` ${colors.gray(`(${artifact})`)}` : ''
    blocks.push(
      `${getLoggingPrefix('warn', category)} ${category}: ${headline}${artifactSuffix}\n` +
        body.map((line) => `${line}\n`).join('') +
        formatWarningLabelLine('Source', colors.gray(source)) +
        (explained ? '' : `\n${formatWarningLabelLine('Hint', hint)}`)
    )
  })

  return blocks.join('\n\n')
}

export function downloadingProjectPath(projectName: string, url: string) {
  const formatted = isPathLike(projectName)
    ? colors.underline(projectName)
    : projectName

  return (
    `${getLoggingPrefix('info')} Downloading ${formatted}…\n` +
    `${colors.gray('URL')} ${fmt.val(url)}`
  )
}

// A remote source lands in a folder the card's rows already point at. PATH
// is an error-evidence label, and the URL pathname it used to carry was
// never a directory on this machine.
export function creatingProjectPath() {
  return `${getLoggingPrefix('info')} Creating a new browser extension…`
}

// The tree is the one this tool recorded as fetched from this url, so it is
// reused as-is. Saying so is the difference between a cache and a download.
export function reusingDownloadedProject(destinationPath: string, url: string) {
  return (
    `${getLoggingPrefix('info')} Using the extension already downloaded here, which is up to date…\n` +
    `${colors.gray('PATH')} ${colors.underline(destinationPath)}\n` +
    `${colors.gray('URL')} ${fmt.val(url)}\n` +
    `Delete that folder to download it again.`
  )
}

export function updatingDownloadedProject(url: string) {
  return (
    `${getLoggingPrefix('info')} The extension at this address changed, updating to the newest version…\n` +
    `${colors.gray('URL')} ${fmt.val(url)}`
  )
}

// Offline, or a host that would not answer: the copy may be an old one.
export function reusingUncheckedDownload(
  destinationPath: string,
  url: string,
  reason: string
) {
  return (
    `${getLoggingPrefix('warn')} Could not check for a newer version (${reason}), so this is the extension already downloaded here.\n` +
    `${colors.gray('PATH')} ${colors.underline(destinationPath)}\n` +
    `${colors.gray('URL')} ${fmt.val(url)}`
  )
}

export function remoteSourceDestinationTaken(
  destinationPath: string,
  source: string
) {
  const isUrl = /^https?:\/\//i.test(source)

  return (
    `${getLoggingPrefix('error')} ` +
    (isUrl
      ? `A folder is already here, and it isn't a download from this URL.\n`
      : `A folder is already here, and it wasn't extracted from this ZIP file.\n`) +
    `${colors.gray('PATH')} ${colors.underline(destinationPath)}\n` +
    `${colors.gray(isUrl ? 'URL' : 'ZIP')} ${fmt.val(source)}\n` +
    `Rename or remove that folder, or run the command from another folder.`
  )
}

export function downloadedProjectFolderNotFound(
  cwd: string,
  candidates: string[]
) {
  return (
    `${getLoggingPrefix('error')} Downloaded project folder not found.\n` +
    `${colors.gray('PATH')} ${colors.underline(cwd)}\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(candidates.join(', '))}`
  )
}

export function packagingSourceFiles(zipPath: string) {
  return `${prefix('debug')} zip      pack=source gitignore=excluded path=${zipPath}`
}

export function zipSkippedSymlinks(links: string[]) {
  return (
    `${getLoggingPrefix('warn')} The source zip skipped ${links.length === 1 ? 'a symlink' : `${links.length} symlinks`}, because an archive stores files.\n` +
    `${colors.gray('SKIPPED')} ${links.join(', ')}\n` +
    `Copy what the link points at into the project if the archive needs it.`
  )
}

export function zipArtifactNotCreated(
  kind: 'source' | 'dist',
  zipPath: string,
  reason: string
) {
  return (
    `${getLoggingPrefix('error')} The ${kind === 'source' ? 'source' : 'distribution'} zip was requested and not created.\n` +
    `${colors.gray('PATH')} ${colors.underline(zipPath)}\n` +
    `${colors.red(reason)}`
  )
}

// The same failure as one plain sentence, for the summary's errors list.
export function zipArtifactNotCreatedText(
  kind: 'source' | 'dist',
  zipPath: string,
  reason: string
) {
  return `The ${kind === 'source' ? 'source' : 'distribution'} zip was requested and not created at ${zipPath}: ${reason}`
}

// What ready.json says when the folder was built and a later step failed:
// a reader told only "failed" would not know the folder can be loaded.
export function buildFailedOutputInPlace(reasons: string[], distPath: string) {
  return `${reasons.join(' ')} The output folder ${distPath} is in place and loads as built.`
}

export function zipArtifactReady(
  zipPath: string,
  sizeInBytes: number,
  fileCount?: number
) {
  const count =
    typeof fileCount === 'number'
      ? `, ${fileCount} ${fileCount === 1 ? 'file' : 'files'}`
      : ''

  return (
    `${getLoggingPrefix('success')} Packaged ${colors.underline(zipPath)} ` +
    `(${getHumanSize(sizeInBytes)}${count}).`
  )
}

// Said once, so a reviewer note can name the folder to install and build in.
export function zipSourceStartsAbove(
  root: string,
  projectInRoot: string,
  outsideCount: number
) {
  return (
    `The source zip starts at ${colors.underline(root)}, with the project in ${colors.yellow(projectInRoot)} ` +
    `and ${outsideCount} ${outsideCount === 1 ? 'file' : 'files'} the build needs from outside it.`
  )
}

export function zipSourceFileList(files: string[]) {
  return files.map((file) => colors.gray(`  ${file}`)).join('\n')
}

export function zipSourceFileListHint(count: number) {
  return colors.gray(
    `  The ${count} file names are in zip_artifacts under --output json.`
  )
}

export function zipEdgeKeyDropped(zipPath: string) {
  return (
    `${prefix('warn')} Edge Add-ons refuses a package whose manifest carries ${colors.yellow('key')}, so ${colors.underline(zipPath)} leaves it out.\n` +
    `The ${colors.yellow('dist/edge')} folder keeps it, so an unpacked install and the OAuth redirect id it pins stay stable. ` +
    `Partner Center assigns the store id, and the zip is the package it reads.`
  )
}

// Two emitted files with one content, named together with the size, and
// with the cause when the bundler recorded one: the asset an import emitted
// names its source file, so the other one is the copy to drop.
export function duplicateOutputFiles(
  distDisplay: string,
  group: {names: string[]; size: number},
  importedFrom: ReadonlyMap<string, string>
) {
  const names = group.names.map((name) => colors.yellow(name))
  const subject = `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
  const times =
    group.names.length === 2 ? 'twice' : `${group.names.length} times`
  const imported = group.names.filter((name) => importedFrom.has(name))
  const copies = group.names.filter((name) => !importedFrom.has(name))
  const cause =
    imported.length > 0 && copies.length > 0
      ? ` ${imported
          .map(
            (name) =>
              `${colors.yellow(name)} comes from the import of ${colors.underline(String(importedFrom.get(name)))}`
          )
          .join(
            ', '
          )}, so ${copies.map((name) => colors.yellow(name)).join(', ')} ${copies.length === 1 ? 'is a copy' : 'are copies'} a config plugin or public/ added.`
      : ''

  return (
    `${prefix('warn')} ${subject} in ${colors.underline(distDisplay)} are the same ${getHumanSize(group.size)}, byte for byte, so the package carries that file ${times}.${cause} ` +
    `Drop ${copies.length > 0 && imported.length > 0 ? 'the copy' : 'one of them'} to shrink the package.`
  )
}

export function developmentArtifactsKept(distPath: string, kept: string[]) {
  const count =
    kept.length === 1
      ? 'a development file'
      : `${kept.length} development files`
  const names = kept.map((name) => colors.yellow(name)).join(', ')

  return (
    `${prefix('warn')} The production build could not delete ${count} from ${colors.underline(distPath)}, so the package still carries ${names}.\n` +
    `Delete ${kept.length === 1 ? 'it' : 'them'} before you upload, and check the folder permissions.`
  )
}

export function packagingDistributionFiles(zipPath: string) {
  return `${prefix('debug')} zip      pack=dist path=${zipPath}`
}

export function treeWithSourceAndDistFiles(
  browser: DevOptions['browser'],
  name: string,
  sourceZip: string,
  destZip: string
) {
  return (
    `${prefix('debug')} zip      name=${name} browser=${String(browser)} ` +
    `source=${sourceZip} dist=${destZip}`
  )
}

export function treeWithDistFilesBrowser(
  name: string,
  ext: string,
  browser: DevOptions['browser'],
  zipPath: string
) {
  return (
    `${prefix('debug')} zip      name=${name}.${ext} ` +
    `browser=${String(browser)} dist=${zipPath}`
  )
}

export function treeWithSourceFiles(
  name: string,
  ext: string,
  browser: DevOptions['browser'],
  zipPath: string
) {
  return (
    `${prefix('debug')} zip      name=${name}-source.${ext} ` +
    `browser=${String(browser)} source=${zipPath}`
  )
}

export function writingTypeDefinitions(manifest: Manifest) {
  return (
    `${getLoggingPrefix('info')} ` +
    `Writing the type definitions for ${manifest.name || 'the extension'}…`
  )
}

export function updatingTypeDefinitions(filePath: string) {
  return (
    `${getLoggingPrefix('info')} ` +
    `Updating the type definitions in ${filePath} to match this version.`
  )
}

export function writingTypeDefinitionsError(error: unknown) {
  return (
    `${getLoggingPrefix('error')} Couldn't write the extension type definitions.\n` +
    `${colors.gray('REASON')} ${colors.red(String(error))}\n` +
    `Check the file permissions, then try again.`
  )
}

export function downloadingText(url: string) {
  return (
    `${getLoggingPrefix('info')} Downloading the browser extension…\n` +
    `${colors.gray('URL')} ${fmt.val(url)}`
  )
}

export function unpackagingExtension(zipFilePath: string) {
  return (
    `${getLoggingPrefix('info')} Unpackaging the browser extension…\n` +
    `${colors.gray('PATH')} ${colors.underline(zipFilePath)}`
  )
}

export function unpackagedSuccessfully() {
  return `${getLoggingPrefix('success')} Extension unpackaged.`
}

// Extraction failures carry their own code and block, so what lands here is
// the download itself or the write of the unpacked files.
export function failedToDownloadOrWriteZIPFileError(error: unknown) {
  return (
    `${getLoggingPrefix('error')} ` +
    `Couldn't download the ZIP file or write it to disk.\n` +
    `${colors.gray('REASON')} ${colors.red(String(error))}\n` +
    `Check the URL, your network and that the destination is writable, then try again.`
  )
}

// A 401 or 403 is the link's to fix, not the network's: the token in it
// has expired, been revoked, or been changed on the way through a clipboard.
export function remoteZipAccessRefused(
  url: string,
  status: number,
  expiry?: {at: Date; expired: boolean}
) {
  const when = expiry
    ? `${colors.gray(expiry.expired ? 'EXPIRED' : 'EXPIRES')} ${expiry.at.toISOString()}\n`
    : ''

  return (
    `${getLoggingPrefix('error')} ` +
    `The server refused access to this link (HTTP ${status}).\n` +
    `${colors.gray('URL')} ${colors.underline(url)}\n` +
    when +
    `Its access token may have expired, been revoked, or been changed while copying.\n` +
    `Copy the link again on one line, or get a new one from where it was shared.`
  )
}

export function removedWhitespaceFromUrl(url: string) {
  return (
    `${getLoggingPrefix('warn')} The link had spaces inside it, so they were removed.\n` +
    `${colors.gray('URL')} ${colors.underline(url)}\n` +
    `A line wrapped by the terminal does that. Copy the link again on one line if the download is refused.`
  )
}

export function failedToWriteZIPFileError(error: unknown) {
  return (
    `${getLoggingPrefix('error')} ` +
    `Couldn't write the unpacked ZIP file to disk.\n` +
    `${colors.gray('REASON')} ${colors.red(String(error))}\n` +
    `Check that the destination is writable, then try again.`
  )
}

export function invalidRemoteZip(url: string, contentType: string) {
  return (
    `${getLoggingPrefix('error')} ` +
    `The remote URL doesn't point to a ZIP archive.\n` +
    `${colors.gray('URL')} ${colors.underline(url)}\n` +
    `${colors.gray('GOT')} ${colors.underline(contentType || 'unknown')}\n` +
    `Use a direct-download URL, or download the file and pass the local path.`
  )
}

export function notAZipArchive(source: string, contentType?: string) {
  return (
    `${getLoggingPrefix('error')} ` +
    `The downloaded content isn't a ZIP archive.\n` +
    `${colors.gray('SOURCE')} ${colors.underline(source)}\n` +
    (contentType
      ? `${colors.gray('GOT')} ${colors.underline(contentType)}\n`
      : '') +
    `The URL likely requires authentication and returned an HTML login page instead of the file.\n` +
    `This happens with Slack, Google Drive, and Dropbox file pages.\n` +
    `Download the ZIP in the browser and pass the local path, ` +
    `or use a direct-download URL.`
  )
}

// The archive arrived and would not unpack. A cut-short download is fixed by
// fetching again, a bad upload by a good copy passed as a local path.
export function remoteZipDamaged(url: string, cause: unknown) {
  const detail = cause instanceof Error ? cause.message : String(cause)

  return (
    `${getLoggingPrefix('error')} ` +
    `The ZIP archive at the remote URL is damaged.\n` +
    `${colors.gray('URL')} ${colors.underline(url)}\n` +
    `${colors.gray('REASON')} ${colors.red(detail)}\n` +
    `Try again, or download a good copy of the archive and pass the local path.`
  )
}

// A path outside the folder is in the archive itself, so fetching it again
// gets the same refusal and no retry is offered.
export function zipEntryOutsideFolder(
  source: {url: string} | {path: string},
  entry: string
) {
  const where =
    'url' in source ? 'The ZIP archive at the remote URL' : 'The ZIP file'
  const row =
    'url' in source
      ? `${colors.gray('URL')} ${colors.underline(source.url)}`
      : `${colors.gray('PATH')} ${colors.underline(source.path)}`

  return (
    `${getLoggingPrefix('error')} ` +
    `${where} contains a path outside its folder, so it was refused. Nothing was written.\n` +
    `${row}\n` +
    `${colors.gray('ENTRY')} ${colors.red(entry)}\n` +
    `Use an archive whose entries all stay inside its folder.`
  )
}

// A local file has no URL and no login page behind it, so it gets its own
// block and not the one written for a download.
export function localZipUnreadable(zipFilePath: string, cause?: unknown) {
  const detail = cause instanceof Error ? cause.message : String(cause ?? '')

  return (
    `${getLoggingPrefix('error')} ` +
    `The file isn't a ZIP archive that can be unpacked.\n` +
    `${colors.gray('PATH')} ${colors.underline(zipFilePath)}\n` +
    (detail ? `${colors.gray('REASON')} ${colors.red(detail)}\n` : '') +
    `Check that the file opens as a ZIP, then try again.`
  )
}

export function localZipNotFound(zipFilePath: string) {
  return (
    `${getLoggingPrefix('error')} ` +
    `ZIP file not found.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(zipFilePath)}\n` +
    `Check the path, then try again.`
  )
}

function capitalizedBrowserName(browser: DevOptions['browser']) {
  const b = String(browser || '')
  const cap = b.charAt(0).toUpperCase() + b.slice(1)

  return colors.yellow(`${cap}`)
}

function getFileSize(fileSizeInBytes: number): string {
  return `${(fileSizeInBytes / 1024).toFixed(2)}KB`
}

function getHumanSize(sizeInBytes: number): string {
  const bytes = Math.max(0, sizeInBytes || 0)
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`

  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

interface AssetTreeNode {
  size?: number
  [child: string]: AssetTreeNode | number | undefined
}

function printTree(node: AssetTreeNode, prefix = ''): string {
  let output = ''

  Object.keys(node).forEach((key, index, array) => {
    const isLast = index === array.length - 1
    const connector = isLast ? '└─' : '├─'
    const child = node[key]
    const childNode = child && typeof child === 'object' ? child : undefined
    // A leaf is any node carrying a numeric size, including 0: testing the
    // number's truthiness printed a 0-byte asset as a folder holding "size".
    const isLeaf = typeof childNode?.size === 'number'
    const sizeInKB = isLeaf ? ` (${getFileSize(childNode?.size ?? 0)})` : ''
    output += `${colors.gray(prefix)}${colors.gray(connector)} ${key}${colors.gray(sizeInKB)}\n`

    if (childNode && !isLeaf) {
      output += printTree(
        childNode,
        `${prefix}${isLast ? '   ' : colors.gray('│  ')}`
      )
    }
  })

  return output
}

function getAssetsTree(assets: StatsAsset[] | undefined): string {
  const assetTree: Record<string, {size: number}> = {}

  assets?.forEach((asset) => {
    // Failed builds can report asset stubs without a name; skip them
    // instead of throwing inside the compiler.run callback.
    if (typeof asset?.name !== 'string') return

    const paths = asset.name.split('/')
    let currentLevel: AssetTreeNode = assetTree

    paths.forEach((part, index) => {
      if (!currentLevel[part]) {
        currentLevel[part] = {}
      }

      if (index === paths.length - 1) {
        currentLevel[part] = {size: asset.size}
      } else {
        currentLevel = currentLevel[part] as AssetTreeNode
      }
    })
  })

  if (Object.keys(assetTree).length === 0) return ''

  return `.\n${printTree(assetTree)}`
}

function formatWarningLabelLine(label: string, value: string): string {
  return `${colors.gray('│')}  ${colors.gray(`${label}:`)} ${value}`
}

function parsePerformanceWarning(
  warning: LooseBuildWarning,
  source: string,
  _artifact: string
): string | undefined {
  const normalized = getWarningBody(warning).replace(/\r/g, '')
  const lower = normalized.toLowerCase()
  const threshold =
    normalized.match(/\(([\d.]+\s(?:bytes?|KiB|MiB|GiB|KB|MB|GB))\)/)?.[1] || ''

  if (lower.includes('asset size limit')) {
    return formatPerformanceWarningBlock({
      title: 'asset size limit exceeded',
      threshold,
      impact:
        'Large emitted files can increase package size and slow extension startup.',
      source,
      hint: 'Inspect the largest startup bundles and split optional code paths.'
    })
  }

  if (lower.includes('entrypoint size limit')) {
    return formatPerformanceWarningBlock({
      title: 'entrypoint size limit exceeded',
      threshold,
      impact: 'Startup entrypoints are heavier than recommended.',
      source,
      hint: 'Keep startup entrypoints thin and defer non-critical code.'
    })
  }

  return undefined
}

function formatPerformanceWarningBlock(options: {
  title: string
  threshold: string
  impact: string
  source: string
  hint: string
}): string {
  const lines = [`${getLoggingPrefix('warn')} Performance: ${options.title}`]

  if (options.threshold) {
    lines.push(formatWarningLabelLine('Threshold', options.threshold))
  }

  lines.push(formatWarningLabelLine('Impact', options.impact))

  lines.push(colors.gray('│'))
  // The limit is the build's own setting, whichever bundler plugin checks it.
  const source = /rspack|webpack/i.test(options.source)
    ? 'build size limits'
    : options.source

  lines.push(formatWarningLabelLine('Source', colors.gray(source)))
  lines.push(formatWarningLabelLine('Hint', options.hint))

  return lines.join('\n')
}

function getWarningBody(warning: LooseBuildWarning): string {
  if (!warning) return ''
  if (typeof warning === 'string') return warning

  return [warning.message, warning.details, warning.reason, warning.description]
    .filter(
      (value): value is string =>
        typeof value === 'string' && value.trim().length > 0
    )
    .join('\n')
}

// Why the check for a second copy of a build package did not run.
export function debugManagedDepsSkipped(error: unknown) {
  return `${prefix('debug')} managed-deps skipped=${describeThrown(error)}`
}

export function debugConfigFileInUse(fileName: string) {
  return `${prefix('debug')} config   using=${fileName}`
}

export function debugDirs(manifestDir: string, packageJsonDir: string) {
  return `${prefix('debug')} dirs     manifest=${manifestDir} pkg=${packageJsonDir}`
}

export function debugBrowser(
  browser: DevOptions['browser'],
  chromiumBinary?: string,
  geckoBinary?: string
) {
  return (
    `${prefix('debug')} browser  target=${String(browser)} ` +
    `chromiumBinary=${String(chromiumBinary || 'auto')} ` +
    `geckoBinary=${String(geckoBinary || 'auto')}`
  )
}

export function debugSplitChunksNarrowed(optionPaths: string[]) {
  return (
    `${prefix('debug')} chunks   narrowed=${optionPaths.join(',')} ` +
    `single-file=background,content_scripts/,scripts/`
  )
}

export function runtimeChunkKeptInline(runtimeChunk: unknown) {
  const setting =
    typeof runtimeChunk === 'string'
      ? `'${runtimeChunk}'`
      : typeof runtimeChunk === 'object'
        ? 'an object'
        : String(runtimeChunk)

  return (
    `${getLoggingPrefix('warn')} optimization.runtimeChunk is set to ${setting}, kept at false.\n` +
    `The background and the content scripts load one file each, so a separate runtime file never reaches them and the entry never starts. ` +
    `Pages already share code through the shared/ files.`
  )
}

export function configResolvedChangeIgnored(keys: string[]) {
  const many = keys.length > 1

  return (
    `${getLoggingPrefix('warn')} configResolved changed ${keys.join(', ')}, ` +
    `which the hook cannot change. ` +
    `The change is ignored, set ${many ? 'them' : 'it'} in config instead.`
  )
}

export function debugOutputPath(pathValue: string) {
  return `${prefix('debug')} output   path=${pathValue}`
}

export function previewingCustomOutput(
  browser: DevOptions['browser'],
  outputPath: string,
  distPath: string
) {
  return (
    `${getLoggingPrefix('info')} Previewing ${String(browser)} from ${asAskedPath(outputPath)}.\n` +
    `This is not the build folder ${asAskedPath(distPath)}. The run record describes the folder loaded.`
  )
}

// A library call that launches a browser has to bring the launcher: the
// engine holds no browser code of its own.
export function previewLauncherRequired() {
  return (
    `${getLoggingPrefix('error')} extensionPreview was called without a browser launcher.\n` +
    `Pass a launcher as the third argument, or set noBrowser to launch none.`
  )
}

// The control channel of a production run lives in the browser it opens.
export function controlNeedsBrowser(command: string) {
  return (
    `${getLoggingPrefix('error')} --no-browser cannot be combined with --allow-control or --allow-eval on ${command}.\n` +
    `The control channel is carried by the browser this command opens, and --no-browser opens none. Drop --no-browser, or drop --allow-control and --allow-eval.`
  )
}

export function previewBuildBrowserMismatch(
  outputPath: string,
  builtFor: string,
  asked: string
) {
  return (
    `${getLoggingPrefix('error')} ${asAskedPath(outputPath)} was built for ${builtFor} and cannot be previewed in ${asked}.\n` +
    `Run \`extension build --browser ${asked}\` and preview that build, or pass \`--browser ${builtFor}\`.`
  )
}

export function productionControlOpen(
  browser: DevOptions['browser'],
  controlledPath: string,
  distPath: string,
  allowEval: boolean,
  hasBackground = true,
  staticTheme = false
) {
  const controlled = asAskedPath(controlledPath)
  const dist = asAskedPath(distPath)

  // A theme never gets a background, so advice to declare one would break it.
  if (staticTheme) {
    return (
      `${getLoggingPrefix('warn')} Control channel open for the ${String(browser)} production build, but this build is a static theme, which runs no code, so every act verb will be refused.\n` +
      `The browser loads ${controlled}, a copy of ${dist}. ${dist} is unchanged.`
    )
  }

  // With no background there is nothing to carry the producer, so the open
  // port answers every verb with a refusal. Saying so here saves the round trip.
  if (!hasBackground) {
    return (
      `${getLoggingPrefix('warn')} Control channel open for the ${String(browser)} production build, but this build has no background this browser runs, so nothing in it can connect and every act verb will be refused.\n` +
      `Declare one in the manifest (background.service_worker on Chromium, background.scripts on Firefox) and build again. The browser loads ${controlled}, a copy of ${dist}. ${dist} is unchanged.`
    )
  }

  return (
    `${getLoggingPrefix('info')} Control channel open for the ${String(browser)} production build (${allowEval ? 'eval, ' : ''}storage, reload, open).\n` +
    `The browser loads ${controlled}, a copy of ${dist} with the control producer prepended to the background. ${dist} is unchanged.`
  )
}

export function debugPreviewOutput(outputPath: string, distPath: string) {
  return `${prefix('debug')} preview  output=${outputPath} dist=${distPath}`
}

export function debugContextPath(packageJsonDir: string) {
  return `${prefix('debug')} context  path=${packageJsonDir}`
}

export function debugExtensionsToLoad(extensions: string[]) {
  return (
    `${prefix('debug')} extensions count=${extensions.length} ` +
    `paths=${extensions.join(',')}`
  )
}

export function companionExtensionNotResolved(
  entry: string,
  manifestPath: string,
  declaredIn: string
) {
  return (
    `${getLoggingPrefix('warn')} A companion extension entry is not an unpacked extension folder, so it is not loaded.\n` +
    `${colors.gray('ENTRY')} ${colors.underline(entry)}\n` +
    `${colors.gray('DECLARED IN')} ${declaredIn}\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(manifestPath)}\n` +
    `Point the entry at a folder that holds a manifest.json, or remove it.`
  )
}

// One line on purpose: it is said on every session that loads a companion.
export function companionsLoadedBesideProject(
  folders: string[],
  named: boolean
) {
  const count =
    folders.length === 1
      ? '1 companion extension'
      : `${folders.length} companion extensions`
  const off = named
    ? `Remove an entry from the ${colors.blue('extensions')} option to stop loading it.`
    : `Set ${colors.blue('extensions: []')} in ${colors.blue('extension.config.js')} to load none.`

  return (
    `${getLoggingPrefix('info')} Loading ${count} beside yours: ` +
    `${folders.map((folder) => colors.underline(folder)).join(', ')}. ${off}`
  )
}

export function scannedCompanionOutsideProject(entry: string, leadsTo: string) {
  return (
    `${getLoggingPrefix('warn')} A companion extension entry leads outside the project, so it is not loaded.\n` +
    `${colors.gray('ENTRY')} ${colors.underline(entry)}\n` +
    `${colors.gray('LEADS TO')} ${colors.underline(leadsTo)}\n` +
    `Companion extensions must be inside the project. Copy the folder into the project, or remove the link.`
  )
}

// Plain on purpose: the same four lines are printed where no browser runs.
export function scannedCompanionOutsideProjectText(
  entry: string,
  target: string
) {
  return [
    'A companion extension entry leads outside the project, so it is not loaded.',
    `ENTRY ${entry}`,
    `LEADS TO ${target}`,
    'Companion extensions must be inside the project. Copy the folder into the project, or remove the link.'
  ].join('\n')
}

// The launch path and preview refuse a companion entry in the same words,
// so the same entry reads the same with or without a browser.
export function companionLinkNotAStoreLink(entry: string) {
  return (
    `Companion extension link is not a store link this resolver recognizes: ${entry}\n` +
    'Supported links: https://chromewebstore.google.com/detail/<name>/<id>, ' +
    'https://microsoftedge.microsoft.com/addons/detail/<name>/<id>, ' +
    'https://addons.mozilla.org/<locale>/firefox/addon/<slug>'
  )
}

export function companionEntryLooksLikeStoreId(entry: string) {
  return (
    `Companion extension entry looks like a store id, not a store link: ${entry}\n` +
    'Use the full store link so the browser it belongs to is known, ' +
    `for example https://chromewebstore.google.com/detail/<name>/${entry}`
  )
}

export function companionEntryNotLinkOrFolder(entry: string) {
  return (
    `Companion extension entry is neither a store link nor a folder path: ${entry}\n` +
    'Give a store link or the path of a folder inside the project'
  )
}

// The folder is named from the project root, never by an absolute path.
export function companionStoreDownloadEmpty(storeUrl: string, folder: string) {
  return (
    `The store download of ${storeUrl} left no unpacked extension in ${colors.yellow(folder)} to load.\n` +
    'Run the command again. If it fails the same way, unpack the extension into a folder inside the project and name that folder instead of the link.'
  )
}

export function companionExtensionsFolderNotFound(
  dir: string,
  folderPath: string,
  declaredIn: string
) {
  return (
    `${getLoggingPrefix('warn')} The companion extensions folder does not exist, so no extension is loaded from it.\n` +
    `${colors.gray('DIR')} ${colors.underline(dir)}\n` +
    `${colors.gray('DECLARED IN')} ${declaredIn}\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(folderPath)}\n` +
    `Create the folder, or remove extensions.dir.`
  )
}

export function noCompanionExtensionsResolved() {
  return (
    `${getLoggingPrefix('warn')} No companion extensions resolved from the ${colors.blue('extensions')} config.\n` +
    `Point each entry at an unpacked extension directory that contains a ` +
    `manifest.json, for example ./extensions/<name>/manifest.json.`
  )
}

// An Error has no enumerable own properties, so stringifying one renders {}
// and loses the single line whose job is to say why the config failed.
function describeThrown(error: unknown): string {
  if (error instanceof Error) {
    return error.message || error.name || 'Error'
  }

  if (typeof error === 'string') return error
  if (error === undefined) return 'undefined'
  if (error === null) return 'null'

  return fmt.truncate(error, 1200)
}

function shapeOf(value: unknown): string {
  if (Array.isArray(value)) return 'an array'
  if (value === null) return 'null'
  if (typeof value === 'function') return 'a function'

  return `a ${typeof value}`
}

export function configWrongShape(configPath: string, value: unknown) {
  const functionHint =
    typeof value === 'function'
      ? `\nTo change the bundler config, export it as ${colors.blue('export default {config: (config) => config}')}.`
      : ''

  return (
    `${getLoggingPrefix('error')} ${colors.blue('extension.config.js')} must export an object, found ${shapeOf(value)}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}${functionHint}`
  )
}

// A hook that hands back nothing leaves the build with no config at all.
export function configHookReturnedNoConfig(configPath: string, value: unknown) {
  const found =
    value === undefined
      ? 'undefined'
      : typeof (value as {then?: unknown} | null)?.then === 'function'
        ? 'a promise'
        : shapeOf(value)

  return (
    `${getLoggingPrefix('error')} The ${colors.blue('config')} hook in ${colors.blue('extension.config.js')} must return the config, found ${found}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    `End the hook with ${colors.blue('return config')}, then run the command again.`
  )
}

export function configUnknownKeys(
  configPath: string,
  keys: string[],
  accepted: readonly string[]
) {
  return (
    `${getLoggingPrefix('warn')} ${colors.blue('extension.config.js')} declares ${keys.length === 1 ? 'a key' : 'keys'} nothing reads: ${colors.yellow(keys.join(', '))}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    `Accepted keys are ${colors.blue(accepted.join(', '))}.`
  )
}

// One line per key, named by its full path, with the key it likely meant.
export function configUnknownNestedKey(
  configPath: string,
  keyPath: string,
  suggestion?: string
) {
  return (
    `${getLoggingPrefix('warn')} ${colors.blue('extension.config.js')} declares a key nothing reads: ${colors.yellow(keyPath)}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    (suggestion
      ? `Did you mean ${colors.blue(suggestion)}?`
      : 'Remove it, or check its spelling against the FileConfig type.')
  )
}

export function invalidConfigVerbosity(command: string, value: string) {
  return (
    `${getLoggingPrefix('error')} ${colors.blue(`commands.${command}.verbosity`)} got "${value}".\n` +
    `Use silent, error, warn, info or debug.`
  )
}

export function configLoadingError(configPath: string, error: unknown) {
  return (
    `${getLoggingPrefix('error')} Couldn't load ${colors.blue(path.basename(configPath) || 'extension.config.js')}.\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    `${colors.red(describeThrown(error))}\n` +
    `Fix the config file, then run the command again.`
  )
}

// What a build rejects with when the thrown value has no message to read.
export function thrownValueText(thrown: unknown): string {
  if (typeof thrown === 'string' && thrown.trim()) return thrown

  try {
    return `A value that is not an Error was thrown: ${describeThrown(thrown) || 'an empty string'}.`
  } catch {
    return 'A value that cannot be read was thrown.'
  }
}

// What a build says for an Error thrown with an empty message.
export function errorWithoutMessageText(thrownAt?: string): string {
  return thrownAt
    ? `An error with no message was thrown at ${thrownAt}.`
    : 'An error with no message was thrown, and its stack names no file.'
}

export function buildCommandFailed(error: unknown) {
  const message = (() => {
    if (error instanceof Error && error.message) return error.message

    return String(error || 'Unknown error')
  })()
  // A message carrying its own error glyph is already a rendered block, so a
  // second "Build failed." headline on top of it would double the label line.
  if (message.includes(getLoggingPrefix('error', 'Error'))) return message

  return `${getLoggingPrefix('error', message)} ${colors.red(fmt.truncate(message, 1200))}`
}

export function devCommandFailed(error: unknown) {
  const message = (() => {
    if (error instanceof Error && error.message) return error.message

    return String(error || 'Unknown error')
  })()

  // A refusal that is already a block becomes the detail of this one.
  const detail = hasChannelPrefix(message)
    ? stripChannelPrefix(message)
    : message

  return (
    `${getLoggingPrefix('error')} Dev mode failed.\n` +
    `${colors.red(fmt.truncate(detail, 1200))}`
  )
}

export function safariInvalidBundleId(bundleId: string) {
  return (
    `${getLoggingPrefix('error')} Can't use ${fmt.code(bundleId)} as a bundle identifier.\n` +
    `Use letters, digits, hyphens and periods, with no empty segment ` +
    `(e.g. ${fmt.code('com.example.my-extension')}).`
  )
}

export function safariInvalidAppCategory(appCategory: string) {
  return (
    `${getLoggingPrefix('error')} Can't use ${fmt.code(appCategory)} as the Safari app category.\n` +
    `Use one of Apple's category types, which start with ${fmt.code('public.app-category.')} ` +
    `(e.g. ${fmt.code('public.app-category.productivity')}).`
  )
}

export function safariInvalidBuildNumber(buildNumber: string) {
  return (
    `${getLoggingPrefix('error')} Can't use ${fmt.code(buildNumber)} as the Safari build number.\n` +
    `Use one to three whole numbers separated by periods (e.g. ${fmt.code('42')} or ${fmt.code('1.2.3')}).`
  )
}

export function safariAppIconNotFound(iconPath: string) {
  return (
    `${getLoggingPrefix('error')} Can't find the Safari app icon ${fmt.code(iconPath)}.\n` +
    `Point ${fmt.code('appIcon')} at a square PNG, 1024 px, relative to the project.`
  )
}

export function safariBuildOutputNotFound(outputPath: string) {
  return (
    `${getLoggingPrefix('error')} No build output to package for Safari.\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(outputPath)}\n` +
    `The bundler emitted nothing there, so there is no extension to convert into an app.`
  )
}

export function managedDependencyCopyWarning(
  duplicates: Array<{name: string; shipped: string}>,
  configPath: string
) {
  const list = duplicates
    .map((d) => `- ${colors.yellow(d.name)} (Extension.js ships ${d.shipped})`)
    .join('\n')

  return (
    `${getLoggingPrefix('warn')} ${colors.blue(path.basename(configPath))} loads its own copy of ${duplicates.length === 1 ? 'a package' : 'packages'} Extension.js already ships.\n` +
    `${list}\n` +
    `${fmt.label('PATH')} ${fmt.val(configPath)}\n` +
    `Both copies take part in one build, and when their versions differ the build can break or behave differently.\n` +
    `The build goes on. If it misbehaves, install the version shown or drop the import.`
  )
}

// Chrome's support timeline names 138 as the last version to run Manifest V2,
// and Chromium 151 dropped the flag that still loaded one unpacked.
const CHROME_LAST_MANIFEST_V2_VERSION = 138
const CHROMIUM_MANIFEST_V2_FLAG_REMOVED_VERSION = 151
// The Edge version measured loading and running an unpacked Manifest V2 one.
const EDGE_VERSION_MEASURED_RUNNING_MANIFEST_V2 = 157

function manifestV2OnChromiumVerdict(target: string): string[] {
  const last = CHROME_LAST_MANIFEST_V2_VERSION
  const removed = CHROMIUM_MANIFEST_V2_FLAG_REMOVED_VERSION

  if (target === 'chrome') {
    return [
      `This extension declares Manifest V2, and Chrome no longer runs it.`,
      `Chrome ${last} was the last version to support Manifest V2, and Chrome ${removed} removed the flag that still loaded one unpacked.`,
      `The chrome build will not install. Options:`
    ]
  }

  // Microsoft deprecated it and has named no version that stops loading it,
  // so an Edge build is told what is coming, not that it fails today.
  if (target === 'edge') {
    return [
      `This extension declares Manifest V2, which Microsoft Edge has deprecated.`,
      `Edge ${EDGE_VERSION_MEASURED_RUNNING_MANIFEST_V2} still loads and runs one unpacked with no warning, and Microsoft names no final version yet.`,
      `Chrome ${last} was the last Chrome version to support it. Options:`
    ]
  }

  return [
    `This extension declares Manifest V2, and Chromium no longer runs it.`,
    `Chromium ${removed} removed the last flag that loaded a Manifest V2 extension, and Chrome ${last} was the last Chrome version to support it.`,
    `The ${target} build installs only where the browser keeps its own Manifest V2 support. Options:`
  ]
}

// A url() the bundler resolved to nothing, read the way the stylesheet check
// reads a dead one. Under strict refs the reader already set the variable.
export function unresolvedCssUrlRef(
  issuerPath: string,
  request: string,
  strict = false
) {
  return [
    `A ${colors.blue(`url(${request})`)} reference names no file beside the stylesheet and no installed package.`,
    ...(issuerPath
      ? [`${colors.gray('PATH')} ${colors.underline(issuerPath)}`]
      : []),
    `${colors.gray('NOT FOUND')} ${colors.underline(request)}`,
    `Chrome applies the rest of the stylesheet and 404s this reference silently, so it's likely dead code.`,
    ...(strict
      ? []
      : [
          `Set ${colors.blue('EXTENSION_STRICT_REFS=true')} to make this a build error.`
        ])
  ].join('\n')
}

// The same request written in a script, where no stylesheet is involved.
export function unresolvedScriptUrlRef(
  issuerPath: string,
  request: string,
  strict = false
) {
  return [
    `A ${colors.blue(`new URL(${JSON.stringify(request)}, import.meta.url)`)} reference names no file beside the script and no installed package.`,
    ...(issuerPath
      ? [`${colors.gray('PATH')} ${colors.underline(issuerPath)}`]
      : []),
    `${colors.gray('NOT FOUND')} ${colors.underline(request)}`,
    'The build keeps the address as written, so the browser answers it with a 404 when the script runs.',
    ...(strict
      ? []
      : [
          `Set ${colors.blue('EXTENSION_STRICT_REFS=true')} to make this a build error.`
        ])
  ].join('\n')
}

export function manifestV2OnChromium(
  target: string,
  usesBlockingWebRequest: boolean
) {
  return [
    ...manifestV2OnChromiumVerdict(target),
    ``,
    `  • Build for Firefox (still supports MV2):  extension build --browser firefox`,
    `  • Migrate the manifest to MV3 (action, background.service_worker, host_permissions)`,
    `  • Or ship both from one source with browser-prefixed keys`,
    `    (chromium:manifest_version: 3, firefox:manifest_version: 2, …)`,
    ...(usesBlockingWebRequest
      ? [
          ``,
          `  Note: this extension uses webRequestBlocking, which MV3 replaces with`,
          `  declarativeNetRequest, a code change, not just a manifest edit.`
        ]
      : [])
  ].join('\n')
}
