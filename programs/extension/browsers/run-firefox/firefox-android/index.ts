// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {CODES, humanLine, humanWarn, isDebug} from '../../../helpers/messaging'
import {readGeckoRefusalCause} from '../../browsers-lib/manifest-refusal'
import * as messages from '../../browsers-lib/messages'
import {ready as devServerReady} from '../../browsers-lib/ready-message'
import {
  describeLaunchFailure,
  launchFailureCode,
  readReadyRunId,
  readReadySessionPorts,
  sessionRootFor,
  stampReadyAndroidTarget,
  stampReadyBrowserLaunchFailed,
  stampReadyExtensionBaseUrl,
  stampReadyExtensionId,
  stampReadyExtensionLoadRefused,
  stampReadyRdpPort,
  stampReadyStartingUrl
} from '../../browsers-lib/ready-stamp'
import type {
  BrowserLogSink,
  BrowserType,
  CompilationLike,
  PluginInterface
} from '../../browsers-types'
import {waitForStableExtensionOutput} from '../../run-chromium/manifest-readiness'
import {setupRdpAfterLaunch} from '../firefox-launch/setup-rdp-after-launch'
import type {FirefoxPluginRuntime} from '../firefox-types'
import type {FirefoxRDPController} from '../rdp/rdp-extension-controller'
import {
  type AdbRun,
  type AdbRunNow,
  type AndroidDevice,
  createAdbRun,
  createAdbRunNow,
  DEBUGGER_SOCKET_SUFFIX,
  FIREFOX_ANDROID_PACKAGES,
  parseDebuggerSockets,
  parseDevices,
  parseForwardedPort,
  parsePackages,
  parseVersionName,
  pickDevice,
  pickFirefoxPackage,
  resolveAdbPath
} from './adb'
import {writeXpi} from './xpi'

export interface AndroidLaunchOptions {
  browser: BrowserType
  outputPath: string
  mode?: 'development' | 'production'
  // True for the only device attached, or the serial of the one to use.
  androidDevice?: string | true
  androidPackage?: string
  startingUrl?: string
  noOpen?: boolean
  instanceId?: string
  port?: number | string
  logLevel?: string
  logContexts?: string[]
  logFormat?: 'pretty' | 'json' | 'ndjson'
  logTimestamps?: boolean
  logColor?: boolean
  logUrl?: string
  logTab?: number | string
  logSink?: BrowserLogSink
}

export interface AndroidLaunchDependencies {
  resolveAdb: () => string | null
  createRun: (adbPath: string) => AdbRun
  createRunNow: (adbPath: string) => AdbRunNow
  setupRdp: typeof setupRdpAfterLaunch
  waitForStableOutput: (outputPath: string) => Promise<boolean>
  sleep: (ms: number) => Promise<void>
  // How long Firefox gets to open its debugger socket once it is started.
  socketWaitMs: number
  // How often the build folder is looked at for a change to send.
  syncPollMs: number
  // How long Firefox gets to answer a reload before the add-on is installed
  // again, so one unanswered request never holds every later change.
  reloadWaitMs: number
  onProcessEnd: (handlers: {exit: () => void; signal: () => void}) => () => void
}

const PROCESS_END_SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK'] as const

export const androidLaunchDefaults: AndroidLaunchDependencies = {
  resolveAdb: () => resolveAdbPath(),
  createRun: createAdbRun,
  createRunNow: createAdbRunNow,
  setupRdp: setupRdpAfterLaunch,
  waitForStableOutput: (outputPath) =>
    waitForStableExtensionOutput(outputPath, {
      timeoutMs: 10000,
      pollIntervalMs: 150,
      stableReadsRequired: 2,
      engine: 'gecko'
    }),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  socketWaitMs: 15000,
  syncPollMs: 400,
  reloadWaitMs: 8000,
  onProcessEnd: ({exit, signal}) => {
    process.on('exit', exit)
    for (const name of PROCESS_END_SIGNALS) process.on(name, signal)

    return () => {
      process.off('exit', exit)
      for (const name of PROCESS_END_SIGNALS) process.off(name, signal)
    }
  }
}

export interface AndroidController {
  enableUnifiedLogging: FirefoxRDPController['enableUnifiedLogging']
  wakeBackground(timeoutMs: number): Promise<boolean>
  // Sends the build as it is now and reloads the add-on. Resolves to what
  // happened, for a caller that wants to wait for a change to land.
  syncNow(): Promise<'reloaded' | 'unchanged' | 'failed'>
  // Ends the session's hold on the device. Safe to call more than once.
  release(): Promise<void>
}

function coded(message: string, code: string): Error {
  return Object.assign(new Error(message), {code})
}

function deviceLabel(device: AndroidDevice): string {
  return device.model ? `${device.model} (${device.serial})` : device.serial
}

// One folder per project on the device, so a session that was killed is
// overwritten by the next one instead of piling up beside it.
export function deviceFolderFor(outputPath: string): string {
  const id = createHash('sha256')
    .update(path.resolve(outputPath))
    .digest('hex')
    .slice(0, 12)

  return `/data/local/tmp/extension-js/${id}`
}

// A cheap fingerprint of the build folder: every file's size and write time.
export function buildSignature(outputPath: string): string {
  const hash = createHash('sha256')

  const walk = (dir: string) => {
    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(dir, {withFileTypes: true})
    } catch {
      return
    }

    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const file = path.join(dir, entry.name)

      if (entry.isDirectory()) {
        walk(file)
        continue
      }

      try {
        const stat = fs.statSync(file)
        hash.update(`${file}\n${stat.size}\n${stat.mtimeMs}\n`)
      } catch {
        // A file removed between the listing and the read is the next change.
      }
    }
  }

  walk(outputPath)

  return hash.digest('hex')
}

async function chooseDevice(
  run: AdbRun,
  wanted: string | undefined
): Promise<AndroidDevice> {
  const listing = await run(['devices', '-l'])
  const pick = pickDevice(parseDevices(listing.stdout), wanted)

  switch (pick.kind) {
    case 'device':
      return pick.device
    case 'none':
      throw coded(messages.androidNoDevice(), CODES.E_ANDROID_NO_DEVICE)
    case 'not-attached':
      throw coded(
        messages.androidDeviceNotAttached(pick.wanted, pick.attached),
        CODES.E_ANDROID_NO_DEVICE
      )
    case 'ambiguous':
      throw coded(
        messages.androidDeviceAmbiguous(pick.attached),
        CODES.E_ANDROID_NO_DEVICE
      )
    case 'unauthorized':
      throw coded(
        messages.androidDeviceUnauthorized(pick.device.serial),
        CODES.E_ANDROID_DEVICE_UNAUTHORIZED
      )
    default:
      throw coded(
        messages.androidDeviceOffline(pick.device.serial, pick.device.state),
        CODES.E_ANDROID_NO_DEVICE
      )
  }
}

async function startFirefox(adb: AdbRun, appPackage: string): Promise<void> {
  const resolved = await adb([
    'shell',
    'cmd',
    'package',
    'resolve-activity',
    '--brief',
    '-c',
    'android.intent.category.LAUNCHER',
    appPackage
  ])
  const component = resolved.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith(`${appPackage}/`))

  if (component) {
    const started = await adb(['shell', 'am', 'start', '-n', component])

    if (started.code === 0) return
  }

  // An Android too old to resolve the activity still starts the app this way.
  await adb([
    'shell',
    'monkey',
    '-p',
    appPackage,
    '-c',
    'android.intent.category.LAUNCHER',
    '1'
  ])
}

async function readSockets(adb: AdbRun): Promise<string[]> {
  return parseDebuggerSockets(
    (await adb(['shell', 'cat', '/proc/net/unix'])).stdout
  )
}

export async function launchFirefoxOnAndroid(
  opts: AndroidLaunchOptions,
  compilation: CompilationLike,
  deps: AndroidLaunchDependencies = androidLaunchDefaults
): Promise<AndroidController> {
  const outputPath = opts.outputPath
  const runId = readReadyRunId(outputPath)
  const undo: Array<() => void> = []

  let stopPolling = () => {}

  let controller: FirefoxRDPController | undefined

  const releaseNow = () => {
    stopPolling()

    for (const step of undo.splice(0).reverse()) {
      try {
        step()
      } catch {
        // One step that fails must not keep the rest on the device.
      }
    }
  }

  try {
    const adbPath = deps.resolveAdb()

    if (!adbPath) throw coded(messages.adbNotFound(), CODES.E_ADB_NOT_FOUND)

    const run = deps.createRun(adbPath)
    const runNow = deps.createRunNow(adbPath)
    const device = await chooseDevice(
      run,
      typeof opts.androidDevice === 'string' ? opts.androidDevice : undefined
    )
    const label = deviceLabel(device)
    const adb: AdbRun = (args, timeoutMs) =>
      run(['-s', device.serial, ...args], timeoutMs)
    const adbNow: AdbRunNow = (args) => runNow(['-s', device.serial, ...args])

    const installed = parsePackages(
      (await adb(['shell', 'pm', 'list', 'packages'])).stdout
    )
    let sockets = await readSockets(adb)
    const appPackage = pickFirefoxPackage({
      installed,
      sockets,
      wanted: opts.androidPackage
    })

    if (!appPackage) {
      throw coded(
        messages.androidFirefoxNotFound(
          label,
          FIREFOX_ANDROID_PACKAGES,
          opts.androidPackage
        ),
        CODES.E_ANDROID_FIREFOX_NOT_FOUND
      )
    }

    const socket = `${appPackage}${DEBUGGER_SOCKET_SUFFIX}`

    if (!sockets.includes(socket)) {
      await startFirefox(adb, appPackage)

      const deadline = Date.now() + deps.socketWaitMs

      while (!sockets.includes(socket) && Date.now() < deadline) {
        await deps.sleep(500)
        sockets = await readSockets(adb)
      }

      if (!sockets.includes(socket)) {
        throw coded(
          messages.androidDebuggingOff(appPackage, label),
          CODES.E_ANDROID_DEBUGGING_OFF
        )
      }
    }

    const version = parseVersionName(
      (await adb(['shell', 'dumpsys', 'package', appPackage])).stdout
    )

    const localXpi = path.join(
      sessionRootFor(outputPath),
      'android',
      `${opts.browser}.xpi`
    )
    const deviceFolder = deviceFolderFor(outputPath)
    const deviceXpi = `${deviceFolder}/addon.xpi`
    let sentSignature = ''

    const send = async () => {
      await deps.waitForStableOutput(outputPath)

      const signature = buildSignature(outputPath)

      writeXpi(outputPath, localXpi)

      const made = await adb(['shell', 'mkdir', '-p', deviceFolder])
      const pushed =
        made.code === 0 ? await adb(['push', localXpi, deviceXpi]) : made

      if (pushed.code !== 0) {
        throw coded(
          messages.androidTransferFailed(
            made.code === 0 ? 'adb push' : 'adb shell mkdir',
            pushed.stderr || pushed.stdout
          ),
          CODES.E_ADDON_INSTALL
        )
      }

      sentSignature = signature
    }

    undo.push(() => adbNow(['shell', 'rm', '-rf', deviceFolder]))
    undo.push(() => fs.rmSync(localXpi, {force: true}))
    await send()

    const forwarded = await adb(['forward', 'tcp:0', `localabstract:${socket}`])
    const rdpPort = parseForwardedPort(forwarded.stdout)

    if (forwarded.code !== 0 || !rdpPort) {
      throw coded(
        messages.androidTransferFailed(
          'adb forward',
          forwarded.stderr || forwarded.stdout
        ),
        CODES.E_BROWSER_CONNECT
      )
    }

    undo.push(() => adbNow(['forward', '--remove', `tcp:${rdpPort}`]))

    // The built add-on dials the dev server and the control bridge on its own
    // loopback, which on a device is the device, so both are brought to it.
    if (opts.mode === 'development') {
      for (const port of readReadySessionPorts(outputPath)) {
        const reversed = await adb(['reverse', `tcp:${port}`, `tcp:${port}`])

        if (reversed.code === 0) {
          undo.push(() => adbNow(['reverse', '--remove', `tcp:${port}`]))
        } else {
          humanWarn(
            `[browser] adb could not bring port ${port} to ${label}, so the add-on there cannot reach this session: ${(reversed.stderr || reversed.stdout).trim()}`
          )
        }
      }
    }

    const plugin: FirefoxPluginRuntime & {
      addonPathForBrowser: (localPath: string) => string
      [key: string]: unknown
    } = {
      extension: [outputPath],
      browser: opts.browser,
      // The starting page is opened by Android below, and no manager add-on
      // is installed here to open one.
      noOpen: true,
      instanceId: opts.instanceId,
      port: opts.port,
      logLevel: opts.logLevel as PluginInterface['logLevel'],
      logContexts: opts.logContexts as PluginInterface['logContexts'],
      logFormat: opts.logFormat,
      logTimestamps: opts.logTimestamps,
      logColor: opts.logColor,
      logUrl: opts.logUrl,
      logTab: opts.logTab,
      logSink: opts.logSink,
      browserVersionLine: messages.androidVersionLine({
        version,
        appPackage,
        device: label
      }),
      addonPathForBrowser: () => deviceXpi
    }

    try {
      controller = await deps.setupRdp(plugin, compilation, rdpPort)
    } catch (error) {
      const reason = (error as {extensionLoadRefusedReason?: string})
        ?.extensionLoadRefusedReason

      if (!reason) throw error

      // Gecko's own verdict on the build. The next compile launches again,
      // so the contract says refused until a build it accepts arrives.
      stampReadyExtensionLoadRefused(
        outputPath,
        reason,
        runId,
        readGeckoRefusalCause(outputPath)
      )

      throw coded(
        messages.browserRefusesTheExtension(
          String(opts.browser),
          outputPath,
          reason,
          readGeckoRefusalCause(outputPath)
        ),
        CODES.E_EXTENSION_LOAD_REFUSED
      )
    }

    const live = controller

    undo.push(() => live.disconnect())
    stampReadyRdpPort(outputPath, rdpPort, runId)
    stampReadyExtensionId(outputPath, live.getExtensionId(), runId)
    stampReadyExtensionBaseUrl(outputPath, live.getExtensionBaseUrl(), runId)
    stampReadyAndroidTarget(
      outputPath,
      {device: device.serial, appPackage},
      runId
    )

    if (opts.startingUrl && !opts.noOpen) {
      const opened = await adb([
        'shell',
        'am',
        'start',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        opts.startingUrl,
        '-p',
        appPackage
      ])

      stampReadyStartingUrl(
        outputPath,
        {
          url: opts.startingUrl,
          opened: opened.code === 0,
          reason: (opened.stderr || opened.stdout).trim()
        },
        runId
      )
    }

    // One send at a time: a build that lands while another is on its way is
    // sent right after it, never beside it.
    let syncing: Promise<'reloaded' | 'unchanged' | 'failed'> | null = null

    // A failure is said once, and again only after a change did get through.
    let saidFailure = false

    const syncNow = (): Promise<'reloaded' | 'unchanged' | 'failed'> => {
      if (syncing) return syncing

      syncing = (async () => {
        try {
          if (buildSignature(outputPath) === sentSignature) return 'unchanged'

          await send()

          const reloaded = await Promise.race([
            live.reloadAddon(),
            deps.sleep(deps.reloadWaitMs).then(() => false)
          ])

          // The add-on is gone from the browser, as after Firefox restarted,
          // or the reload went unanswered, so it is installed again.
          if (!reloaded) await live.ensureLoaded(compilation)

          saidFailure = false

          if (isDebug()) {
            humanLine(
              `[browser] Sent the build to ${label} (${reloaded ? 'reloaded' : 'installed again'}).`
            )
          }

          return 'reloaded'
        } catch (error) {
          // The file on the device may be the old one, so the next look sends.
          sentSignature = ''

          if (!saidFailure) {
            saidFailure = true
            humanWarn(
              messages.androidChangeNotSent(label, describeLaunchFailure(error))
            )
          }

          return 'failed'
        }
      })()

      // Cleared after the assignment: a look that finds nothing new ends
      // before it, and a clear inside it would be overwritten for good.
      const settled = syncing

      void settled.finally(() => {
        if (syncing === settled) syncing = null
      })

      return settled
    }

    if (opts.mode === 'development') {
      const timer = setInterval(() => void syncNow(), deps.syncPollMs)

      timer.unref?.()
      stopPolling = () => clearInterval(timer)
    }

    let released = false
    const stopListening = deps.onProcessEnd({
      exit: releaseNow,
      // Asked first while the wire is still up: a signal ends the process
      // soon after, and the exit handler above does what is left.
      signal: () => void live.uninstallAddon().catch(() => false)
    })

    if (opts.mode === 'development') {
      humanLine(devServerReady('development', String(opts.browser)))
    }

    return {
      enableUnifiedLogging: (logOpts) => live.enableUnifiedLogging(logOpts),
      wakeBackground: (timeoutMs) => live.wakeBackground(timeoutMs),
      syncNow,
      async release() {
        if (released) return

        released = true
        stopListening()
        await live.uninstallAddon().catch(() => false)
        releaseNow()
      }
    }
  } catch (error) {
    releaseNow()
    stampReadyBrowserLaunchFailed(
      outputPath,
      describeLaunchFailure(error),
      runId,
      launchFailureCode(error)
    )

    throw error
  }
}
