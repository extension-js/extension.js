// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import {createRequire} from 'node:module'
import * as path from 'node:path'
import colors from 'pintor'
import type {DevAddition} from '../lib/dev-additions'
import {resolveLocalizedManifestName} from '../lib/localized-manifest-name'
import {
  artifactNoun,
  browserRowValue,
  type Channel,
  card,
  prefix
} from '../lib/messaging'
import {collapseHomeDir, displayPath} from '../lib/paths'

const cjsRequire = createRequire(import.meta.url)

function getLoggingPrefix(type: Channel): string {
  return prefix(type)
}

export function ready(mode: 'development' | 'production', browser: string) {
  const noun = artifactNoun(browser)
  const state = colors.green(`ready for ${mode}`)
  const watching = mode === 'development' ? ' Watching for file changes.' : ''

  return `${getLoggingPrefix('success')} ${noun} ${state}.${watching}`
}

function readJsonRecord(filePath: string): Record<string, unknown> | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<
      string,
      unknown
    >
  } catch {
    return null
  }
}

function capitalizeToken(value: string): string {
  if (value === 'chromium-emulator') return 'Emulated Chromium'

  return value
    .split('-')
    .filter(Boolean)
    .map((token) => token.charAt(0).toUpperCase() + token.slice(1))
    .join('-')
}

function getExtensionVersion(): string {
  return (
    process.env.EXTENSION_DEVELOP_VERSION ||
    process.env.EXTENSION_CLI_VERSION ||
    (() => {
      try {
        return cjsRequire('../package.json').version
      } catch {
        return 'unknown'
      }
    })()
  )
}

export function browserRunnerDisabled(args: {
  browser: string
  manifestPath: string
  readyPath: string
  distPath?: string
}) {
  // The written manifest has its $EXTENSION_PUBLIC_* values filled, so the
  // card names what ships. The source stands in when none was written.
  const manifest =
    (args.distPath
      ? readJsonRecord(path.join(args.distPath, 'manifest.json'))
      : null) ?? readJsonRecord(args.manifestPath)
  const ready = readJsonRecord(args.readyPath)
  const browserLabel = capitalizeToken(String(args.browser || 'unknown'))
  const runId = String(ready?.runId || '').trim()
  const pid = Number.isInteger(ready?.pid) ? String(ready?.pid) : ''
  // No 'n/a' row: card() drops a row whose value is empty.
  const runLabel = runId
    ? `${runId}${pid ? ` · PID ${pid}` : ''}`
    : pid
      ? `PID ${pid}`
      : ''
  const extensionName =
    resolveLocalizedManifestName(manifest, [
      String(args.distPath || ''),
      path.dirname(args.manifestPath)
    ]) || 'Extension'
  const extensionVersion = String(manifest?.version || '').trim()
  const extensionLabel = extensionVersion
    ? `${extensionName} ${extensionVersion}`
    : extensionName
  const extensionJsVersion = getExtensionVersion()

  // Consume the update-suffix env var only once committed to printing, the
  // same way the build card does, so the hint lands on exactly one card.
  const updateSuffix = process.env.EXTENSION_CLI_UPDATE_SUFFIX || ''
  if (updateSuffix) delete process.env.EXTENSION_CLI_UPDATE_SUFFIX

  return card({
    version: extensionJsVersion,
    suffix: updateSuffix,
    rows: [
      {
        label: 'Browser',
        value: browserRowValue(
          String(args.browser || 'unknown'),
          `${browserLabel} (no-browser mode)`
        )
      },
      {label: 'Extension', value: extensionLabel},
      // Run ID before Output: the run id is this card's contract (two preview
      // specs assert it) and is the join key into ready.json. The row cap drops
      // Output, so a directory that is not the stock build folder is named by
      // the fallback line instead.
      {label: 'Run ID', value: runLabel},
      {
        label: 'Output',
        value: collapseHomeDir(String(args.distPath || '').trim())
      }
    ]
  })
}

// What the dev manifest grants that the production build lacks, one line per
// kind under the card. The reasons stay in the ready contract, under devAdditions.
export function devAdditionsNote(additions: readonly DevAddition[]): string {
  const row = (label: string, value: string) =>
    `    ${label.padEnd(15)}${colors.gray(value)}`
  const valuesOf = (kind: DevAddition['kind']) => [
    ...new Set(
      additions.filter((entry) => entry.kind === kind).map((e) => e.value)
    )
  ]
  const lines: string[] = []
  const kinds: Array<[DevAddition['kind'], string]> = [
    ['permission', 'permissions'],
    ['host_permission', 'host access'],
    ['web_accessible_resource', 'web_accessible_resources'],
    ['manifest_change', 'manifest']
  ]

  for (const [kind, noun] of kinds) {
    const values = valuesOf(kind)
    if (!values.length) continue

    lines.push(row('Dev only', `${noun} ${values.join(', ')}`))
  }

  return lines.join('\n')
}

// Port 0 asks the OS for any free port, so a differing answer is the
// requested behavior, not a conflict worth a warning.
export function shouldWarnPortConflict(
  requested: unknown,
  actual: number
): boolean {
  const requestedPort = Number(requested)

  return (
    Number.isFinite(requestedPort) &&
    requestedPort !== 0 &&
    requestedPort !== actual
  )
}

export function emulatorViewerUrl(url: string) {
  return (
    `${getLoggingPrefix('info')} Emulated Chromium runs in a web page. Open this address to load your extension:\n` +
    `${colors.underline(url)}`
  )
}

export function strictPortTaken(port: number) {
  return (
    `${getLoggingPrefix('error')} Port ${port} is in use, and strict port allows no other.\n` +
    `Free the port, or drop ${colors.blue('--strict-port')} (${colors.blue('strictPort')} in extension.config.js) to let the dev server move to the next free one.`
  )
}

// --port 80 without the rights to bind it: no other process holds the port.
export function strictPortDenied(port: number) {
  return (
    `${getLoggingPrefix('error')} This user is not allowed to listen on port ${port}, and strict port allows no other.\n` +
    `Ports below 1024 need elevated rights on most systems. Pick a port from 1024 up, or drop ${colors.blue('--strict-port')} (${colors.blue('strictPort')} in extension.config.js) to let the dev server move to the next free one.`
  )
}

export function strictPortUnbindable(port: number, host: string, code: string) {
  const reason = code ? ` (${code})` : ''

  return (
    `${getLoggingPrefix('error')} The dev server cannot listen on ${host}:${port}${reason}, and strict port allows no other.\n` +
    `The port is not reported as in use, so check that ${colors.blue('--host')} names an address of this machine and that the port is a number from 0 to 65535.`
  )
}

export function portInUse(requestedPort: number, newPort: number) {
  return (
    `${getLoggingPrefix('warn')} Port ${requestedPort} is in use.\n` +
    `The dev server listens on port ${newPort} instead.`
  )
}

// A folder zipped by hand after a dev run ships the development build, so
// the session says it is about to replace a production one.
export function devReplacesProductionBuild(
  distPath: string,
  browser: string,
  outDirGiven: boolean
) {
  const rebuild = `extension build --browser ${browser}`
  const apart = outDirGiven
    ? ''
    : ` Pass ${colors.blue('--out-dir <path>')} to keep the dev output somewhere else.`

  return (
    `${getLoggingPrefix('warn')} ${colors.underline(displayPath(distPath))} holds a production build, and this dev session replaces it with a development build.\n` +
    `Run ${colors.blue(rebuild)} again before you zip or upload that folder.${apart}`
  )
}

// Printed once per refused name, so a proxy or tunnel is a one-step fix.
export function devServerHostRefused(host: string) {
  const name = host || 'an empty Host header'

  return (
    `${getLoggingPrefix('warn')} The dev server refused a request for the host ${colors.yellow(name)}.\n` +
    `Allow it with ${colors.blue(`--allowed-hosts ${host || '<host>'}`)} or ` +
    `${colors.blue('commands.dev.allowedHosts')} in extension.config.js. ` +
    'Both take more than one host, comma-separated on the flag.'
  )
}

// Printed once per session: the first page refused stands for the rest.
export function devServerOutsideRequestRefused(origin: string) {
  const from = origin ? ` (${colors.yellow(origin)})` : ''

  return (
    `${getLoggingPrefix('warn')} A page outside this session${from} made a request to the dev server and was refused.\n` +
    "Your extension's own pages still load. This line prints once per session."
  )
}

// Reload has no other transport, so a session that comes up without the
// control bridge must say so instead of looking healthy until the first save.
// The keys are the ready.json field names, so the line pairs with the contract.
export function debugSessionPorts(port: number, controlPort: number | null) {
  return `${getLoggingPrefix('debug')} ports    port=${port} controlPort=${controlPort ?? 'none'}`
}

// The guard reads fields the bundler's watcher keeps to itself, so a
// release that renames them has to show somewhere.
export function debugFolderScanGuardOff(missing: string[]) {
  return `${getLoggingPrefix('debug')} watch    the folder watcher has no ${missing.join(' or ')}, so scans asked for mid-scan are not held`
}

export function debugControlFrameTooLarge(maxBytes: number) {
  return `${getLoggingPrefix('debug')} control  closed a socket that sent a frame above ${maxBytes} bytes`
}

// The first page was let go because the background had gone quiet, and a
// registration followed. A registered script reaches no page already open.
export function lateBootRegistration(afterMs?: number) {
  const when =
    typeof afterMs === 'number'
      ? `${String(Math.round(afterMs / 100) / 10)}s after it started`
      : 'after it started'

  return `${getLoggingPrefix('warn')} The background registered a content script ${when}, when the first page was already open. If the script did not run on that page, reload it.`
}

export function duplicateBackground(restarted: boolean) {
  const action = restarted
    ? 'so the extension was restarted once to leave a single one.'
    : 'and the extension could not be restarted. Reload it from the extensions page.'

  return `${getLoggingPrefix('warn')} Two background workers of this extension were running at once, ${action} If its background still fails, stop this session and start it again.`
}

export function browserReopening(browser: string) {
  return `${getLoggingPrefix('info')} Reopening ${browser}…`
}

// The launcher already said why a launch failed, so this only says what the
// terminal still takes.
export function browserNotReopened(
  browser: string,
  outcome: 'failed' | 'unavailable'
) {
  const why =
    outcome === 'failed'
      ? `${browser} did not come back.`
      : `${browser} cannot be reopened yet, a build or a launch is still running.`

  return `${getLoggingPrefix('warn')} ${why} Press Enter in this terminal to try again.`
}

export function controlBridgeUnavailable(reason: string) {
  return (
    `${getLoggingPrefix('error')} Extension.js couldn't open the control port.\n` +
    `${colors.red(reason)}\n` +
    'Saves will compile but nothing reloads in the browser. Restart the dev ' +
    'session, and if you passed --host make sure it is an address this ' +
    'machine can listen on.'
  )
}

export function extensionJsRunnerError(error: unknown) {
  return (
    `${getLoggingPrefix('error')} Extension.js couldn't start the runner.\n` +
    `${colors.red(String(error))}`
  )
}

export function autoExitModeEnabled(ms: number) {
  return (
    `${getLoggingPrefix('info')} Auto-exit is enabled.\n` +
    `The process exits after ${ms} ms of idle time.`
  )
}

export function autoExitTriggered(ms: number) {
  return (
    `${getLoggingPrefix('info')} Auto-exit triggered after ${ms} ms.\n` +
    `The process cleans up and exits now.`
  )
}

export function autoExitForceKill(ms: number) {
  return (
    `${getLoggingPrefix('warn')} The process didn't exit within ${ms} ms, ` +
    `so it exits forcibly now.`
  )
}

export function devServerStartTimeout(ms: number) {
  return [
    `${getLoggingPrefix('warn')} The dev server didn't start within ${ms} ms.`,
    `The bundler may have hit an error before emitting the first build.`,
    `If nothing else prints, set ${colors.blue('EXTENSION_VERBOSE=1')} to see more logs.`
  ].join('\n')
}

export function bundlerFatalError(error: unknown) {
  const text =
    error instanceof Error ? error.stack || error.message : String(error)

  return `${getLoggingPrefix('error')} The build failed to start.\n${colors.red(text)}`
}

export function devServerRestarting(request: {
  reason: string
  pathAfter?: string
  pathBefore?: string
  pathChanged?: string
  registeredBy?: string
  alsoChanged?: number
  manifestField?: string
  manifestFieldBefore?: string
}) {
  if (request.reason === 'main-world' && request.pathChanged) {
    const file = displayPath(request.pathChanged)
    const others = request.alsoChanged ? ` and ${request.alsoChanged} more` : ''
    const why = request.registeredBy
      ? `for the MAIN world, where ${displayPath(request.registeredBy)} now registers it`
      : `as a content script, now that nothing registers it into the MAIN world`

    return `${getLoggingPrefix('info')} Restarting the dev server to build ${file}${others} ${why}…`
  }

  // Every reason names its own noun. A reason with no branch here would print
  // the script-entry noun, which is the wrong sentence for any other change.
  const what =
    request.reason === 'icons'
      ? 'a manifest icon'
      : request.reason === 'html'
        ? 'an HTML entrypoint'
        : request.reason === 'json'
          ? 'a manifest JSON entry'
          : request.reason === 'env'
            ? 'an environment file'
            : request.reason === 'public'
              ? 'a public folder'
              : request.reason === 'styles'
                ? 'a PostCSS setup'
                : 'a manifest script entry'
  const lines = [
    `${getLoggingPrefix('info')} Restarting the dev server to pick up ${what} change…`
  ]

  if (request.pathChanged) {
    lines.push(
      `${colors.gray('CHANGED')} ${colors.underline(displayPath(request.pathChanged))}`
    )
  }

  // A file that kept its path and moved to another manifest key.
  if (request.manifestFieldBefore && request.manifestField) {
    lines.push(
      `${colors.gray('BEFORE')} ${colors.yellow(request.manifestFieldBefore)}`,
      `${colors.gray('AFTER')} ${colors.yellow(request.manifestField)}`
    )
  }

  if (request.pathBefore) {
    lines.push(
      `${colors.gray('BEFORE')} ${colors.underline(displayPath(request.pathBefore))}`
    )
  }

  if (request.pathAfter) {
    lines.push(
      `${colors.gray('AFTER')} ${colors.underline(displayPath(request.pathAfter))}`
    )
  }

  return lines.join('\n')
}

function errorText(error: unknown) {
  return String((error as Error)?.message || error)
}

type RestartFailureOutcome = 'previous-build' | 'no-server' | 'unknown'

// Says what the session is left with: the build it had, nothing at all, or
// no claim when the failure came from a step that reports neither.
export function devServerRestartFailed(
  error: unknown,
  outcome: RestartFailureOutcome
) {
  const lines = [
    outcome === 'unknown'
      ? `${getLoggingPrefix('error')} The dev server restart did not finish.`
      : `${getLoggingPrefix('error')} The dev server could not restart.`,
    colors.red(errorText(error))
  ]

  if (outcome === 'previous-build') {
    lines.push(
      'The previous build keeps serving. Fix the error, then save a project file to retry.'
    )
  }

  if (outcome === 'no-server') {
    lines.push(
      'The session has no server left. Fix the error, then run the command again.'
    )
  }

  return lines.join('\n')
}

export function devServerStopFailedOnRestart(error: unknown) {
  return (
    `${getLoggingPrefix('warn')} The previous dev server did not stop cleanly, ` +
    `so the restart goes on without it: ${errorText(error)}`
  )
}

export function bundlerRecompiling() {
  return `${getLoggingPrefix('info')} Recompiling due to file changes…`
}

export function spacerLine() {
  // Turbo-prefixed logs can collapse truly empty lines; keep one space.
  return ' '
}

// Shutdown paths print through the shared prefix like every other line; a
// bracketed runner tag was a retired prefix the rulebook forbids.
export function runnerCleanupError(error: unknown) {
  return `${prefix('error')} The dev server could not shut down cleanly: ${String(
    (error as Error)?.message || error
  )}`
}

export function shutdownTimedOut(ms: number) {
  return (
    `${prefix('warn')} The dev server didn't shut down within ${ms} ms, ` +
    `so the process exits now.`
  )
}

export function shutdownForcedBySignal(signal: string) {
  return (
    `${prefix('warn')} Received ${signal} again during shutdown, ` +
    `so the process exits now.`
  )
}

export function runnerUncaughtException(error: unknown) {
  return `${prefix('error')} Uncaught exception in the dev server: ${String(
    (error as Error)?.message || error
  )}`
}

export function runnerUnhandledRejection(reason: unknown) {
  return `${prefix('error')} Unhandled rejection in the dev server: ${String(
    (reason as Error)?.message || reason
  )}`
}
