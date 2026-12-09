// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import type {ManagedExtensionRecord} from '../../../develop/lib/extension-id'
import {
  type PidStartProbes,
  patchReadyRecord,
  type ReadyRecord,
  readReadyRecord,
  stampLaunchedProcess,
  stampLaunchedProcessStart
} from '../../../develop/lib/ready-contract-writer'
import {
  claimedReadyPath,
  isDevSessionStarting,
  readyContractPathFor,
  releaseHeldReady,
  sessionArtifactsRootDirBesideBuild
} from '../../../develop/lib/session-contract'
import {cdpFaultWarningCode, stripChannelPrefix} from '../../helpers/messaging'
import type {ConfigPreferencesRecord} from './config-preferences'
import {pinnedBinaryExitNote} from './pinned-binary'
import {
  pidStartedAtIso,
  pidStartId,
  windowsPidStartedAtIso
} from './resolve-live-pid'
import {isThemeFolder} from './runtime-options'

// A run-only session loading a source folder keeps its contract under the
// project's dist, a place the loaded directory cannot name, so it claims it.
// A dev session writing outside dist/<browser> claims its folder the same way.
export {claimReadyPath} from '../../../develop/lib/session-contract'

// The session root that holds the contract, which a claimed contract names
// when the loaded folder cannot.
export function sessionRootFor(extensionOutputPath: string): string {
  const owned = claimedReadyPath(extensionOutputPath)

  return owned
    ? path.dirname(path.dirname(owned))
    : sessionArtifactsRootDirBesideBuild(extensionOutputPath)
}

// Every flow keeps managed profiles under the session root.
export function managedProfileBaseDir(
  extensionOutputPath: string,
  browser: string
): string {
  return path.resolve(
    sessionRootFor(extensionOutputPath),
    'profiles',
    `${browser}-profile`
  )
}

// Where earlier versions put the profile when the loaded folder was not a
// build under dist, so a kept profile left there can still be found.
export function earlierManagedProfileBaseDir(
  extensionOutputPath: string,
  browser: string
): string | undefined {
  const earlier = path.resolve(
    sessionArtifactsRootDirBesideBuild(extensionOutputPath),
    'profiles',
    `${browser}-profile`
  )

  return earlier === managedProfileBaseDir(extensionOutputPath, browser)
    ? undefined
    : earlier
}

export function readyPathFor(extensionOutputPath: string): string {
  return readyContractPathFor(extensionOutputPath)
}

// Matches no record, so every stamp a launcher guards with it stays off.
const ANOTHER_PROCESS_RUN = 'run-of-another-process'

// The run a stamp belongs to, read once when the browser launches. Every later
// stamp is evidence about THAT browser, so it has to name the run it came from.
export function readReadyRunId(
  extensionOutputPath: string | undefined
): string | undefined {
  try {
    if (!extensionOutputPath) return undefined

    const ready = readReadyRecord(readyPathFor(extensionOutputPath))
    const runId = ready?.runId

    // A preview over a live dev session writes nothing, so the record here
    // is the dev process's run and no browser of this process belongs to it.
    if (typeof ready?.pid === 'number' && ready.pid !== process.pid) {
      return ANOTHER_PROCESS_RUN
    }

    return typeof runId === 'string' && runId ? runId : undefined
  } catch {
    return undefined
  }
}

// A browser dying as the session restarts would otherwise stamp its exit onto
// the FRESH run's contract, failing a browser that is on screen.
function isForeignRun(ready: unknown, runId: string | undefined): boolean {
  if (!runId) return false

  const owner = (ready as {runId?: unknown})?.runId

  return typeof owner === 'string' && owner !== '' && owner !== runId
}

// A reader dates the status by ts, so a status written here moves it. A fact
// beside the status leaves it, or a late one would read as a fresh start.
function dateStatus(ready: {ts?: unknown}) {
  ready.ts = new Date().toISOString()
}

// Every stamp is a patch of the record on disk, handed to the one writer of
// ready.json. Best-effort: a stamp never blocks a launch or a close handler.
function patchReady(
  extensionOutputPath: string | undefined,
  runId: string | undefined,
  patch: (ready: ReadyRecord) => boolean | undefined
) {
  try {
    if (!extensionOutputPath) return

    patchReadyRecord(readyPathFor(extensionOutputPath), (ready) =>
      isForeignRun(ready, runId) ? false : patch(ready)
    )
  } catch {
    // A stamp that could not be made leaves the record as it was.
  }
}

// Publish the Gecko RDP debugger-server port next to Chromium's cdpPort so
// downstream tooling can pair protocol clients from the ready contract alone.
export function stampReadyRdpPort(
  extensionOutputPath: string | undefined,
  rdpPort: number,
  runId?: string
) {
  if (!Number.isFinite(rdpPort)) return

  patchReady(extensionOutputPath, runId, (ready) => {
    const held = isDevSessionStarting(ready)
    if (ready.rdpPort === rdpPort && !ready.rdpPortError && !held) return false

    // The port, or the reason there is none, is what a held dev compile
    // waits for, so the stamp that names it is the one that turns it ready.
    ready.rdpPort = rdpPort
    delete ready.rdpPortError
    if (releaseHeldReady(ready, {rdpPort: true})) dateStatus(ready)
  })
}

// Firefox never opened its debugger port, or never got the chance to. The
// contract says why instead of going ready without the port, or never ready.
export function stampReadyRdpPortError(
  extensionOutputPath: string | undefined,
  reason: string,
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    // A session that ended on request names no fault for the port it closed.
    if (ready.status === 'stopped') return false

    delete ready.rdpPort
    ready.rdpPortError =
      String(reason || '').trim() ||
      'Firefox did not open its remote debugging port'

    if (releaseHeldReady(ready, {rdpPort: true})) dateStatus(ready)
  })
}

// Publish the CDP port a client can attach to. Every Chromium session that
// asked the browser about its guest names the wire it asked over.
export function stampReadyCdpPort(
  extensionOutputPath: string | undefined,
  cdpPort: number,
  runId?: string
) {
  if (!Number.isFinite(cdpPort)) return

  patchReady(extensionOutputPath, runId, (ready) => {
    const held = isDevSessionStarting(ready)
    if (ready.cdpPort === cdpPort && !held) return false

    ready.cdpPort = cdpPort
    if (releaseHeldReady(ready, {cdpPort: true})) dateStatus(ready)
  })
}

// The port turned out to be closed or another browser's, so the contract
// stops naming it: a client that dialed it would drive the wrong browser.
export function clearReadyCdpPort(
  extensionOutputPath: string | undefined,
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    if (!('cdpPort' in ready)) return false

    delete ready.cdpPort
  })
}

// Publish the safaridriver session the launcher holds beside the app, or why
// it holds none. Safari grants one automation session at a time, so a client
// attaches to this one instead of opening its own.
export function stampReadyWebDriver(
  extensionOutputPath: string | undefined,
  details: {
    port?: number
    sessionId?: string
    unavailableReason?: string
    requestPath?: string
  },
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    const sessionId = String(details?.sessionId || '').trim()
    const port = details?.port
    const requestPath = String(details?.requestPath || '').trim()

    if (requestPath) ready.webdriverRequestPath = requestPath

    if (typeof port === 'number' && Number.isFinite(port) && sessionId) {
      ready.webdriverPort = port
      ready.webdriverSessionId = sessionId
      delete ready.webdriverUnavailableReason
    } else {
      const reason = String(details?.unavailableReason || '').trim()

      if (!reason) return Boolean(requestPath)

      delete ready.webdriverPort
      delete ready.webdriverSessionId
      ready.webdriverUnavailableReason = reason
    }
  })
}

export interface SafariEnableStamp {
  bundleId: string
  extensionId: string
  team: string
  switchId: string
  enableAttempted: boolean
  step:
    | 'not-asked'
    | 'accessibility'
    | 'safari'
    | 'unsigned'
    | 'pluginkit'
    | 'enabled'
    | 'websites'
    | 'done'
  enabled: boolean | null
  listed: boolean | null
  otherWebsites: string | null
  reason?: string
  earlierExtensionIds?: string[]
}

// Publish how far the Safari enable step got and why it stopped, so a reader
// never parses the session log to learn whether the switch is on.
export function stampReadySafariEnable(
  extensionOutputPath: string | undefined,
  details: SafariEnableStamp,
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    const safari: Record<string, unknown> = {
      bundleId: details.bundleId,
      extensionId: details.extensionId,
      team: details.team,
      switchId: details.switchId,
      enableAttempted: details.enableAttempted,
      step: details.step,
      enabled: details.enabled,
      listed: details.listed,
      otherWebsites: details.otherWebsites
    }

    const reason = String(details.reason || '').trim()
    if (reason) safari.reason = reason

    if (details.earlierExtensionIds && details.earlierExtensionIds.length > 0) {
      safari.earlierExtensionIds = [...details.earlierExtensionIds]
    }

    ready.safari = safari
  })
}

// Publish whether the starting URL reached the window, or why it did not.
// Safari opens it in the automation window the WebDriver session holds, so a
// run without that session has nowhere to open it and has to say so.
export function stampReadyStartingUrl(
  extensionOutputPath: string | undefined,
  details: {url: string; opened: boolean; reason?: string},
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    ready.startingUrl = details.url
    ready.startingUrlOpened = details.opened

    if (details.opened) delete ready.startingUrlUnopenedReason
    else ready.startingUrlUnopenedReason = String(details.reason || '').trim()
  })
}

// A pid alone cannot prove the process behind it is still this session's: the
// number is reused once its owner exits, so each pid is stamped with when the
// process table says it started.
export type {PidStartProbes}

const pidStartProbes: PidStartProbes = {
  startedAt: (pid) => pidStartedAtIso(pid),
  startId: (pid) => pidStartId(pid)
}

export interface LateStartProbe {
  platform: NodeJS.Platform
  startedAt: (pid: number) => Promise<string | undefined>
}

const lateStartProbe: LateStartProbe = {
  platform: process.platform,
  startedAt: (pid) => windowsPidStartedAtIso(pid)
}

// Publish which profile directory and browser process this session launched.
// An ephemeral profile's leaf name is generated, so no path helper can rebuild
// it, and the pid is the only supported handle for reaping the browser.
export function stampReadyBrowserLaunch(
  extensionOutputPath: string | undefined,
  details: {
    profilePath?: string
    browserPid?: number
    // The pid we spawned, kept once the browser handed its session to another
    // process. browserPid names the live one, this one says where it came from.
    launcherPid?: number
    extensionId?: string
    // Which binary actually ran, and how it was chosen. This matters MOST for
    // the runs that did not name one: someone who passed --chromium-binary
    // already knows the path, while everyone else gets a browser the resolver
    // picked and has no way to see which. The card stays uniform, so this
    // contract is where that fact lives.
    binary?: string
    binaryProvenance?: 'managed' | 'pinned' | 'system' | 'snapshot'
    binaryPinnedBy?: string
    // Whether a browser had run with this profile before, the first thing to
    // know when the browser is up and nothing inside it ever connects.
    profileReused?: boolean
    // What the launch loads beside the project. The compile wrote what it
    // asked for, and the launcher can leave a theme out.
    managedExtensions?: ManagedExtensionRecord[]
    // What became of the preferences extension.config.js sets, since a
    // launch that skipped them otherwise looks like one that applied them.
    configPreferences?: ConfigPreferencesRecord
  },
  runId?: string,
  probes: PidStartProbes = pidStartProbes,
  late: LateStartProbe = lateStartProbe
) {
  // Windows dates a pid through PowerShell, which a stamp never waits for:
  // the pid is written now and its start time when the answer arrives.
  const dateLater = late.platform === 'win32' && probes === pidStartProbes
  const undated: Array<['browser' | 'launcher', number]> = []

  if (dateLater) probes = {startedAt: () => undefined, startId: probes.startId}

  patchReady(extensionOutputPath, runId, (ready) => {
    for (const which of ['browser', 'launcher'] as const) {
      const pid = details?.[`${which}Pid`]

      if (
        dateLater &&
        typeof pid === 'number' &&
        Number.isFinite(pid) &&
        ready[`${which}Pid`] !== pid
      ) {
        undated.push([which, pid])
      }
    }

    const profilePath = String(details?.profilePath || '').trim()
    if (profilePath) ready.profilePath = profilePath

    if (typeof details?.profileReused === 'boolean') {
      ready.profileReused = details.profileReused
    }

    if (details?.configPreferences) {
      ready.configPreferences = details.configPreferences
    }

    if (details?.managedExtensions?.length) {
      ready.managedExtensions = details.managedExtensions
    } else if (details?.managedExtensions) {
      delete ready.managedExtensions
    }

    if (
      typeof details?.browserPid === 'number' &&
      Number.isFinite(details.browserPid)
    ) {
      stampLaunchedProcess(ready, 'browser', details.browserPid, probes)

      // A browser reopened in the same session is the one running now, so
      // the exit of the one before it comes off the record.
      delete ready.browserExitedAt
      delete ready.browserExitCode
      delete ready.browserExitSignal

      if (ready.code === 'browser_exited') {
        ready.status = 'ready'
        delete ready.code
        delete ready.message
        dateStatus(ready)
      }
    }

    if (
      typeof details?.launcherPid === 'number' &&
      Number.isFinite(details.launcherPid)
    ) {
      stampLaunchedProcess(ready, 'launcher', details.launcherPid, probes)
    }

    const extensionId = String(details?.extensionId || '').trim()

    if (extensionId && ready.extensionIdSource !== 'browser') {
      ready.extensionId = extensionId
      ready.extensionIdSource = 'derived'
    }

    const binary = String(details?.binary || '').trim()
    if (binary) ready.binary = binary

    const provenance = String(details?.binaryProvenance || '').trim()
    if (provenance) ready.binaryProvenance = provenance

    // Only a pin has a name to give, and a later launch that has none
    // must not keep the one an earlier launch wrote.
    const pinnedBy = String(details?.binaryPinnedBy || '').trim()

    if (pinnedBy) ready.binaryPinnedBy = pinnedBy
    else if (provenance) delete ready.binaryPinnedBy

    // A browser that is running now outranks an earlier attempt that never
    // spawned one, so that verdict comes off along with its error status.
    if (typeof ready.browserLaunchFailedAt === 'string') {
      delete ready.browserLaunchFailedAt
      delete ready.browserLaunchFailedReason

      if (ready.code === 'browser_launch_failed') {
        ready.status = 'ready'
        delete ready.code
        delete ready.message
        dateStatus(ready)
      }
    }
  })

  for (const [which, pid] of undated) {
    const dated: Promise<void> = late
      .startedAt(pid)
      .then((startedAt) => {
        if (!startedAt) return

        patchReady(extensionOutputPath, runId, (ready) => {
          stampLaunchedProcessStart(ready, which, pid, startedAt)
        })
      })
      .catch(() => {})
      .finally(() => pendingLateStamps.delete(dated))

    pendingLateStamps.add(dated)
  }
}

const pendingLateStamps = new Set<Promise<void>>()

// Resolves once no late date is still being read. The reader is a process of
// its own on Windows, and it holds the folders its environment names open.
export async function lateStampsSettled(): Promise<void> {
  await Promise.allSettled([...pendingLateStamps])
}

// The launch listed every companion it was about to load, so one the browser
// did not take comes off the list.
export function stampReadyCompanionsNotLoaded(
  extensionOutputPath: string | undefined,
  notLoaded: string[],
  runId?: string
) {
  const gone = new Set(notLoaded.map((each) => path.resolve(each)))

  patchReady(extensionOutputPath, runId, (ready) => {
    if (!Array.isArray(ready.managedExtensions)) return false

    const loaded = (ready.managedExtensions as ManagedExtensionRecord[]).filter(
      (record) => !gone.has(path.resolve(record.path))
    )

    if (loaded.length > 0) ready.managedExtensions = loaded
    else delete ready.managedExtensions
  })
}

// A browser applies one theme, and the project's own turns the others off for
// the rest of the session. Chrome then uninstalls them by itself.
export function stampReadyThemeApplied(
  extensionOutputPath: string | undefined,
  runId?: string
) {
  if (!extensionOutputPath || !isThemeFolder(extensionOutputPath)) return

  patchReady(extensionOutputPath, runId, (ready) => {
    if (!Array.isArray(ready.managedExtensions)) return false

    const listed = ready.managedExtensions as ManagedExtensionRecord[]
    const loaded = listed.filter((record) => !isThemeFolder(record.path))
    if (loaded.length === listed.length) return false

    if (loaded.length > 0) ready.managedExtensions = loaded
    else delete ready.managedExtensions
  })
}

// Whether the runtime inside the guest has connected for THIS run. The dev
// server stamps the attach; the launcher reads it to decide when the browser
// is truly running the extension and not merely open.
export function readReadyExecutorAttached(
  extensionOutputPath: string | undefined,
  runId?: string
): boolean {
  try {
    if (!extensionOutputPath) return false

    const ready = readReadyRecord(readyPathFor(extensionOutputPath))
    if (!ready || isForeignRun(ready, runId)) return false

    return (
      typeof ready.executorAttachedAt === 'string' ||
      ready.runtime === 'attached'
    )
  } catch {
    return false
  }
}

// The browser is up and the extension compiled, yet nothing inside the guest
// has connected past the grace period. The session stays ready and alive, so
// this sits beside the status, with the sentence a reader can act on, and the
// dev server clears it on the first attach.
export function stampReadyBrowserUpNotAttached(
  extensionOutputPath: string | undefined,
  details: {waitedMs: number; hint: string},
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    ready.browserUpNotAttachedAt = new Date().toISOString()
    ready.browserUpNotAttachedWaitMs = details.waitedMs
    ready.browserUpNotAttachedHint =
      String(details.hint || '').trim() ||
      'the browser is up, but the extension has not connected'
  })
}

// The reason a launch failed, as one plain line: a thrown human frame carries
// its glyph, colors and line breaks, none of which belong in the contract.
export function describeLaunchFailure(error: unknown): string {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : String((error as {message?: unknown} | null)?.message ?? error ?? '')

  return stripChannelPrefix(message).replace(/\s+/g, ' ').trim()
}

// Stamp a launch that never produced a browser process: a spawn refusal, a
// missing binary, a bad pin. Nothing is running whatever the command, so the
// contract flips to error and names why. A more specific verdict already on
// the contract (a locked profile, a refused load) stands.
export function stampReadyBrowserLaunchFailed(
  extensionOutputPath: string | undefined,
  reason: string,
  runId?: string,
  errorCode?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    // A session that ended on request keeps that ending.
    if (ready.status === 'stopped') return false

    if (
      ready.status === 'error' &&
      ready.code &&
      ready.code !== 'browser_launch_failed'
    ) {
      return false
    }

    const detail =
      String(reason || '').trim() || 'the browser process could not be started'

    ready.status = 'error'
    ready.code = 'browser_launch_failed'
    dateStatus(ready)
    ready.message = `the ${ready.browser || 'browser'} process could not start (${detail}), nothing is running`
    ready.browserLaunchFailedAt = new Date().toISOString()
    ready.browserLaunchFailedReason = detail
    // The coded class of the refusal, so a reader can tell a bad pin, which
    // is a value to change, from a browser that would not start.
    if (errorCode) ready.browserLaunchFailedCode = errorCode
  })
}

// A run-only session told to stop, stamped as the run leaves. The record then
// says what the terminal frame says, as a dev session's does at watch close.
export function stampReadySessionStopped(
  extensionOutputPath: string | undefined,
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    if (ready.command !== 'preview' && ready.command !== 'start') return false
    if (typeof ready.pid === 'number' && ready.pid !== process.pid) return false
    // A run that ended as failed keeps the code that ended it.
    if (typeof ready.endedAsFailedAt === 'string') return false

    ready.status = 'stopped'
    ready.code = 'shutdown'
    ready.message = `the ${ready.command} session ended`
    dateStatus(ready)
  })
}

// The code a launcher refusal was thrown with, when it carries one.
export function launchFailureCode(error: unknown): string | undefined {
  const code = (error as {code?: unknown} | null)?.code

  return typeof code === 'string' && code.startsWith('E_') ? code : undefined
}

// One thing a dev session has that the production build of the same source
// does not, in the shape the dev server writes under devAdditions.
export interface DevAdditionEntry {
  kind: string
  value: string
  reason?: string
  matches?: string[]
  applied?: boolean
  // A browser flag only: what decided applied, so a reader need not parse reason.
  cause?:
    | 'default'
    | 'browser-flags'
    | 'debugger-permission'
    | 'exclude-browser-flags'
    | 'preferences'
    | 'unavailable'
  change?: string
}

function devAdditionEntries(value: unknown): DevAdditionEntry[] {
  if (!Array.isArray(value)) return []

  return value.filter(
    (entry): entry is DevAdditionEntry =>
      Boolean(entry) &&
      typeof (entry as DevAdditionEntry).kind === 'string' &&
      typeof (entry as DevAdditionEntry).value === 'string'
  )
}

// What the card prints under itself: the grants the dev server recorded and
// the flag verdict the launcher stamped beside them.
export function readReadyDevAdditions(
  extensionOutputPath: string | undefined
): DevAdditionEntry[] {
  try {
    if (!extensionOutputPath) return []

    return devAdditionEntries(
      readReadyRecord(readyPathFor(extensionOutputPath))?.devAdditions
    )
  } catch {
    return []
  }
}

// One entry the launcher owns, replaced by kind and by what it names. The
// dev server keeps these entries across recompiles.
function stampReadyLauncherAddition(
  extensionOutputPath: string | undefined,
  entry: DevAdditionEntry,
  named: (value: string) => string,
  runId?: string
) {
  if (!entry?.value) return

  patchReady(extensionOutputPath, runId, (ready) => {
    ready.devAdditions = [
      ...devAdditionEntries(ready.devAdditions).filter(
        (earlier) =>
          !(
            earlier.kind === entry.kind &&
            named(earlier.value) === named(entry.value)
          )
      ),
      entry
    ]
  })
}

// Name a launch flag that changes what the developer sees, and how to flip
// it.
export function stampReadyDevBrowserFlag(
  extensionOutputPath: string | undefined,
  flag: DevAdditionEntry,
  runId?: string
) {
  stampReadyLauncherAddition(
    extensionOutputPath,
    {...flag, kind: 'browser_flag'},
    (value) => value,
    runId
  )
}

// Name a preference the session writes into a profile the developer keeps,
// which stays there after the session, and how to keep the session off it.
export function stampReadyDevBrowserPreference(
  extensionOutputPath: string | undefined,
  preference: DevAdditionEntry,
  runId?: string
) {
  stampReadyLauncherAddition(
    extensionOutputPath,
    {...preference, kind: 'browser_preference'},
    (value) => value.split('=')[0],
    runId
  )
}

// A CDP fault after launch keeps the session alive and ready, so the contract
// names it beside the status instead of flipping to an error over it.
export function stampReadyCdpFault(
  extensionOutputPath: string | undefined,
  code: string,
  detail: string,
  runId?: string
) {
  if (!code) return

  patchReady(extensionOutputPath, runId, (ready) => {
    // The session carried on, so the fault reads under a warning name.
    ready.cdpFaultCode = cdpFaultWarningCode(code)
    ready.cdpFaultMessage =
      String(detail || '').trim() || 'the CDP wire failed after launch'

    // The browser is up with no port to name, which is all a held dev
    // contract was waiting to learn.
    if (releaseHeldReady(ready, {cdpPort: true})) dateStatus(ready)
  })
}

// Publish the id the browser serves the extension under. Launch stamps the
// derived id; this browser confirmation overwrites it and is never recomputed.
export function stampReadyExtensionId(
  extensionOutputPath: string | undefined,
  extensionId: string | undefined,
  runId?: string
) {
  const id = String(extensionId || '').trim()
  if (!id) return

  patchReady(extensionOutputPath, runId, (ready) => {
    if (ready.extensionId === id && ready.extensionIdSource === 'browser') {
      return false
    }

    ready.extensionId = id
    ready.extensionIdSource = 'browser'
  })
}

// Publish the address the browser serves the extension from. Firefox picks a
// per-profile UUID host no id reveals, so only the browser can name it.
export function stampReadyExtensionBaseUrl(
  extensionOutputPath: string | undefined,
  extensionBaseUrl: string | undefined,
  runId?: string
) {
  const base = String(extensionBaseUrl || '').trim()
  if (!base) return

  patchReady(extensionOutputPath, runId, (ready) => {
    if (ready.extensionBaseUrl === base) return false

    ready.extensionBaseUrl = base
  })
}

// Stamp a browser-side load refusal into ready.json. Unlike a browser exit this
// always flips to error: the session is running but the guest is not in it, and
// every other surface (stdout, logs) looks identical to a healthy run.
export function stampReadyExtensionLoadRefused(
  extensionOutputPath: string | undefined,
  reason: string,
  runId?: string,
  cause?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    ready.status = 'error'
    ready.code = 'extension_load_refused'
    dateStatus(ready)
    const browserLabel = String(ready.browser || 'the browser')
    ready.message = `${
      browserLabel.charAt(0).toUpperCase() + browserLabel.slice(1)
    } refused to load the extension at ${extensionOutputPath}${
      reason ? `: ${reason}` : ''
    }`

    ready.extensionLoadRefusedAt = new Date().toISOString()
    if (reason) ready.extensionLoadRefusedReason = reason

    // The cause belongs to this refusal only, so an older one never lingers.
    if (cause) ready.extensionLoadRefusedCause = cause
    else delete ready.extensionLoadRefusedCause

    // A refused extension holds no id. The derived one was only a forecast.
    if (ready.extensionIdSource !== 'browser') {
      delete ready.extensionId
      delete ready.extensionIdSource
    }
  })
}

// Stamp a profile another live session already holds. The browser never starts,
// so without this the contract is indistinguishable from a browser that died.
export function stampReadyProfileLocked(
  extensionOutputPath: string | undefined,
  details: {message?: string; owner?: {host: string; pid: number}},
  runId?: string
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    ready.status = 'error'
    ready.code = 'profile_locked'
    dateStatus(ready)
    ready.message =
      String(details?.message || '').trim() ||
      'the browser profile is already in use by another session'

    ready.profileLockedAt = new Date().toISOString()
    if (details?.owner) ready.profileLockOwner = details.owner
  })
}

// Stamp an unexpected browser exit into the session's ready.json so automation
// sees a browserless session. Run-only commands flip to error; dev keeps compile
// status, unless the browser left before the extension ever loaded, in which
// case ready would describe a session that never had anything running.
export function stampReadyBrowserExited(
  extensionOutputPath: string | undefined,
  code: number | null,
  signal: string | null = null,
  runId?: string,
  details: {beforeReady?: boolean} = {}
) {
  patchReady(extensionOutputPath, runId, (ready) => {
    ready.browserExitedAt = new Date().toISOString()
    ready.browserExitCode = code
    // The ports closed with the browser, and a client that dialed one would
    // reach nothing or a later browser.
    delete ready.cdpPort
    delete ready.rdpPort
    // A crash exits with no code and only a signal, so the signal is the one
    // clue the contract can carry about why the browser went.
    ready.browserExitSignal = signal

    const how =
      code == null && signal ? `signal ${signal}` : `code ${code ?? 'unknown'}`

    if (ready.status === 'stopped') {
      // A session that ended on request keeps that ending beside the exit.
    } else if (ready.command === 'preview' || ready.command === 'start') {
      ready.status = 'error'
      ready.code = 'browser_exited'
      dateStatus(ready)
      ready.message = `the ${ready.browser || 'browser'} process exited (${how}); nothing is running`
    } else if (details.beforeReady) {
      ready.status = 'error'
      ready.code = 'browser_exited'
      dateStatus(ready)
      ready.message = `the ${ready.browser || 'browser'} process exited (${how}) before the extension loaded, nothing is running`
    }

    // A pinned file that left at once is the first suspect, so the verdict
    // names it and what pinned it. The launch stamped both before this.
    const pinNote = details.beforeReady
      ? pinnedBinaryExitNote({
          path: typeof ready.binary === 'string' ? ready.binary : '',
          pinnedBy:
            typeof ready.binaryPinnedBy === 'string' ? ready.binaryPinnedBy : ''
        })
      : ''

    if (pinNote && ready.code === 'browser_exited') {
      ready.message = `${String(ready.message).replace(/; nothing/, ', nothing')}. ${pinNote}`
    }
  })
}
