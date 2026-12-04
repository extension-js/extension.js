// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {execFile, spawnSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

export interface AdbResult {
  code: number
  stdout: string
  stderr: string
}

export type AdbRun = (args: string[], timeoutMs?: number) => Promise<AdbResult>

// The same call, blocking, for the moment a process ends and nothing waits.
export type AdbRunNow = (args: string[]) => void

export interface AndroidDevice {
  serial: string
  state: string
  model?: string
}

export const DEBUGGER_SOCKET_SUFFIX = '/firefox-debugger-socket'

// Firefox builds a person is likely to hold, the release first.
export const FIREFOX_ANDROID_PACKAGES = [
  'org.mozilla.firefox',
  'org.mozilla.firefox_beta',
  'org.mozilla.fenix',
  'org.mozilla.fenix.debug',
  'org.mozilla.fennec_fdroid',
  'org.mozilla.reference.browser'
]

const ADB_TIMEOUT_MS = 30_000

function adbFileName(platform: NodeJS.Platform): string {
  return platform === 'win32' ? 'adb.exe' : 'adb'
}

// The places adb is looked for, in order: the shell's own PATH, the SDK the
// environment names, then where Android Studio puts one.
export function adbCandidates(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = os.homedir()
): string[] {
  const name = adbFileName(platform)
  const join = platform === 'win32' ? path.win32.join : path.posix.join
  const delimiter = platform === 'win32' ? ';' : ':'
  const onPath = String(env.PATH || env.Path || '')
    .split(delimiter)
    .filter(Boolean)
    .map((dir) => join(dir, name))
  const sdkHomes = [env.ANDROID_HOME, env.ANDROID_SDK_ROOT].filter(
    (dir): dir is string => Boolean(dir)
  )
  const studioHomes =
    platform === 'darwin'
      ? [join(home, 'Library', 'Android', 'sdk')]
      : platform === 'win32'
        ? env.LOCALAPPDATA
          ? [join(env.LOCALAPPDATA, 'Android', 'Sdk')]
          : []
        : [join(home, 'Android', 'Sdk')]

  return [
    ...onPath,
    ...[...sdkHomes, ...studioHomes].map((dir) =>
      join(dir, 'platform-tools', name)
    )
  ]
}

export function resolveAdbPath(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  isFile: (file: string) => boolean = (file) => {
    try {
      return fs.statSync(file).isFile()
    } catch {
      return false
    }
  }
): string | null {
  return adbCandidates(env, platform).find((file) => isFile(file)) ?? null
}

export function createAdbRun(adbPath: string): AdbRun {
  return (args, timeoutMs = ADB_TIMEOUT_MS) =>
    new Promise((resolve) => {
      execFile(
        adbPath,
        args,
        {timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024, windowsHide: true},
        (error, stdout, stderr) => {
          const exit = (error as {code?: unknown} | null)?.code

          resolve({
            code: error ? (typeof exit === 'number' ? exit : 1) : 0,
            stdout: String(stdout || ''),
            stderr: String(stderr || '')
          })
        }
      )
    })
}

export function createAdbRunNow(adbPath: string): AdbRunNow {
  return (args) => {
    try {
      spawnSync(adbPath, args, {
        timeout: 5000,
        stdio: 'ignore',
        windowsHide: true
      })
    } catch {
      // Nothing can be done about a cleanup the process could not start.
    }
  }
}

// `adb devices -l` prints a title line, then one device per line.
export function parseDevices(stdout: string): AndroidDevice[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !/^List of devices/i.test(line))
    .filter((line) => !line.startsWith('*'))
    .map((line) => {
      const [serial, state, ...facts] = line.split(/\s+/)
      const model = facts
        .find((fact) => fact.startsWith('model:'))
        ?.slice('model:'.length)
        .replace(/_/g, ' ')

      return {serial, state: state || 'unknown', ...(model ? {model} : {})}
    })
    .filter((device) => Boolean(device.serial))
}

export type DevicePick =
  | {kind: 'device'; device: AndroidDevice}
  | {kind: 'none'}
  | {kind: 'not-attached'; wanted: string; attached: AndroidDevice[]}
  | {kind: 'ambiguous'; attached: AndroidDevice[]}
  | {kind: 'unauthorized'; device: AndroidDevice}
  | {kind: 'offline'; device: AndroidDevice}

// One named device, or the only one attached. A device adb cannot talk to
// is reported as what it is, never skipped for the next one.
export function pickDevice(
  devices: AndroidDevice[],
  wanted: string | undefined
): DevicePick {
  if (devices.length === 0) return {kind: 'none'}

  let device: AndroidDevice | undefined

  if (wanted) {
    device = devices.find((candidate) => candidate.serial === wanted)

    if (!device) return {kind: 'not-attached', wanted, attached: devices}
  } else {
    const usable = devices.filter((candidate) => candidate.state === 'device')

    if (usable.length > 1) return {kind: 'ambiguous', attached: devices}

    device = usable[0] ?? devices[0]
  }

  if (device.state === 'unauthorized') return {kind: 'unauthorized', device}
  if (device.state !== 'device') return {kind: 'offline', device}

  return {kind: 'device', device}
}

export function parsePackages(stdout: string): string[] {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith('package:'))
    .map((line) => line.slice('package:'.length))
}

// Abstract sockets are listed as `@<package>/firefox-debugger-socket`.
export function parseDebuggerSockets(stdout: string): string[] {
  const found = new Set<string>()

  for (const match of stdout.matchAll(/@(\S+\/firefox-debugger-socket)/g)) {
    found.add(match[1])
  }

  return [...found]
}

export function packageOfSocket(socket: string): string {
  return socket.slice(0, -DEBUGGER_SOCKET_SUFFIX.length)
}

// The build to drive: the one asked for, else the one already accepting a
// debugger, else the first known build that is installed.
export function pickFirefoxPackage(input: {
  installed: string[]
  sockets: string[]
  wanted?: string
}): string | null {
  if (input.wanted) {
    return input.installed.includes(input.wanted) ? input.wanted : null
  }

  const listening = input.sockets
    .map(packageOfSocket)
    .filter((name) => input.installed.includes(name))

  if (listening.length === 1) return listening[0]

  const known = FIREFOX_ANDROID_PACKAGES.filter((name) =>
    input.installed.includes(name)
  )

  return (
    known.find((name) => listening.includes(name)) ??
    known[0] ??
    listening[0] ??
    null
  )
}

export function parseVersionName(stdout: string): string | undefined {
  return stdout.match(/versionName=(\S+)/)?.[1]
}

// `adb forward tcp:0 ...` answers with the port it picked.
export function parseForwardedPort(stdout: string): number | null {
  const port = Number.parseInt(stdout.trim().split(/\s+/).pop() || '', 10)

  return Number.isInteger(port) && port > 0 ? port : null
}
