import * as fs from 'node:fs'
import net from 'node:net'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {readyPathFor} from '../../browsers-lib/ready-stamp'
import type {CompilationLike} from '../../browsers-types'
import {
  type AndroidLaunchDependencies,
  androidLaunchDefaults,
  buildSignature,
  deviceFolderFor,
  launchFirefoxOnAndroid
} from '../../run-firefox/firefox-android'
import type {AdbResult} from '../../run-firefox/firefox-android/adb'
import {
  buildRdpFrame,
  parseRdpFrame
} from '../../run-firefox/rdp/remote-firefox/rdp-wire'

type Packet = Record<string, unknown> & {type?: string; to?: string}

const ADDON_ID = 'android-probe@example.org'
const RELOAD_WAIT_MS = 250

// A Firefox that answers the requests a device session makes, and keeps what
// it was asked so a test reads the wire instead of the launcher's word.
function createDeviceFirefox(options: {refuse?: string} = {}): Promise<{
  port: number
  requests: Packet[]
  // silentReload is a Firefox that takes the reload and never answers it.
  state: {installed: boolean; silentReload: boolean}
  close: () => Promise<void>
}> {
  return new Promise((resolve) => {
    const sockets: net.Socket[] = []
    const requests: Packet[] = []
    const state = {installed: false, silentReload: false}
    const server = net.createServer((socket) => {
      sockets.push(socket)
      socket.on('error', () => {})

      const send = (packet: Packet) => socket.write(buildRdpFrame(packet))
      let incoming: Buffer = Buffer.alloc(0)

      send({from: 'root', applicationType: 'browser'})
      socket.on('data', (chunk: Buffer) => {
        incoming = Buffer.concat([incoming, chunk])

        for (;;) {
          const {remainingData, parsedMessage} = parseRdpFrame<Packet>(incoming)

          incoming = remainingData
          if (!parsedMessage) return

          requests.push(parsedMessage)

          const from = String(parsedMessage.to)

          if (parsedMessage.type === 'getRoot') {
            send({from, addonsActor: 'addons1'})
          } else if (parsedMessage.type === 'installTemporaryAddon') {
            if (options.refuse) {
              send({
                from,
                error: 'addonInstallFailed',
                message: options.refuse
              })
            } else {
              state.installed = true
              send({from, addon: {id: ADDON_ID, actor: false}})
            }
          } else if (parsedMessage.type === 'listAddons') {
            send({
              from,
              addons: state.installed
                ? [
                    {
                      id: ADDON_ID,
                      actor: 'descriptor7',
                      manifestURL:
                        'moz-extension://11111111-2222-3333-4444-555555555555/manifest.json'
                    }
                  ]
                : []
            })
          } else if (parsedMessage.type === 'uninstallAddon') {
            state.installed = false
            send({from})
          } else if (parsedMessage.type === 'reload') {
            if (!state.silentReload) send({from, addon: {}})
          } else {
            send({from, error: 'unknownMethod', message: 'not in this fake'})
          }
        }
      })
    })

    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: (server.address() as net.AddressInfo).port,
        requests,
        state,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done())
            for (const socket of sockets) socket.destroy()
          })
      })
    })
  })
}

interface DeviceScript {
  adbPath?: string | null
  devices?: string
  packages?: string[]
  // What /proc/net/unix answers, one entry per read. The last one repeats.
  sockets?: string[][]
  forwardPort?: number
  fail?: Record<string, AdbResult>
}

const ok = (stdout = ''): AdbResult => ({code: 0, stdout, stderr: ''})

describe('a dev session on Firefox for Android', () => {
  let project: string
  let outputPath: string
  let readyPath: string
  let calls: string[]
  let endHandlers: {exit: () => void; signal: () => void} | undefined
  let stoppedListening: number
  let firefox: Awaited<ReturnType<typeof createDeviceFirefox>> | undefined
  let release: (() => Promise<void>) | undefined

  const compilation = (): CompilationLike => ({
    options: {
      mode: 'development',
      context: project,
      output: {path: outputPath}
    },
    outputOptions: {path: outputPath}
  })

  function depsFor(script: DeviceScript): AndroidLaunchDependencies {
    let socketReads = 0

    const answer = (args: string[]): AdbResult => {
      const line = args.join(' ')

      calls.push(line)

      for (const [prefix, result] of Object.entries(script.fail ?? {})) {
        if (line.includes(prefix)) return result
      }

      if (line === 'devices -l') {
        return ok(
          script.devices ??
            'List of devices attached\nemulator-5554 device product:sdk model:Pixel_7 transport_id:1\n'
        )
      }

      if (line.includes('pm list packages')) {
        return ok(
          (script.packages ?? ['org.mozilla.firefox'])
            .map((name) => `package:${name}`)
            .join('\n')
        )
      }

      if (line.includes('cat /proc/net/unix')) {
        const reads = script.sockets ?? [['org.mozilla.firefox']]
        const names = reads[Math.min(socketReads++, reads.length - 1)]

        return ok(
          names
            .map((name) => `0000: 00000002 0 @${name}/firefox-debugger-socket`)
            .join('\n')
        )
      }

      if (line.includes('resolve-activity')) {
        return ok('priority=0 preferredOrder=0\norg.mozilla.firefox/.App\n')
      }

      if (line.includes('dumpsys package')) {
        return ok('  versionName=161.0.1\n')
      }

      if (line.includes('forward tcp:0')) {
        return ok(`${script.forwardPort ?? firefox?.port ?? 1}\n`)
      }

      return ok()
    }

    return {
      ...androidLaunchDefaults,
      resolveAdb: () =>
        script.adbPath === undefined
          ? '/sdk/platform-tools/adb'
          : script.adbPath,
      createRun: () => async (args) => answer(args),
      createRunNow: () => (args) => {
        answer(args)
      },
      waitForStableOutput: async () => true,
      // Only the reload wait is real: the rest of the waiting is skipped.
      sleep: (ms) =>
        ms === RELOAD_WAIT_MS
          ? new Promise((done) => setTimeout(done, ms))
          : Promise.resolve(),
      socketWaitMs: 40,
      syncPollMs: 60_000,
      reloadWaitMs: RELOAD_WAIT_MS,
      onProcessEnd: (handlers) => {
        endHandlers = handlers

        return () => {
          stoppedListening += 1
        }
      }
    }
  }

  const readReady = () => JSON.parse(fs.readFileSync(readyPath, 'utf8'))
  const adbCalls = (part: string) => calls.filter((line) => line.includes(part))

  async function launch(
    script: DeviceScript = {},
    extra: Partial<Parameters<typeof launchFirefoxOnAndroid>[0]> = {}
  ) {
    const controller = await launchFirefoxOnAndroid(
      {
        browser: 'firefox',
        outputPath,
        mode: 'development',
        androidDevice: true,
        ...extra
      },
      compilation(),
      depsFor(script)
    )

    release = controller.release

    return controller
  }

  async function refusal(
    script: DeviceScript,
    extra: Partial<Parameters<typeof launchFirefoxOnAndroid>[0]> = {}
  ): Promise<{code?: string; message: string}> {
    try {
      await launch(script, extra)
    } catch (error) {
      return error as {code?: string; message: string}
    }

    throw new Error('the launch did not refuse')
  }

  beforeEach(() => {
    project = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-android-'))
    outputPath = path.join(project, 'dist', 'firefox')
    fs.mkdirSync(outputPath, {recursive: true})
    fs.writeFileSync(
      path.join(outputPath, 'manifest.json'),
      JSON.stringify({
        manifest_version: 3,
        name: 'Android Probe',
        version: '1.0.0'
      })
    )

    fs.writeFileSync(path.join(outputPath, 'background.js'), 'one()')
    readyPath = readyPathFor(outputPath)
    fs.mkdirSync(path.dirname(readyPath), {recursive: true})
    fs.writeFileSync(
      readyPath,
      JSON.stringify({
        status: 'ready',
        command: 'dev',
        browser: 'firefox',
        runId: 'run-1',
        pid: process.pid,
        port: 8080,
        controlPort: 8081
      })
    )

    calls = []
    endHandlers = undefined
    stoppedListening = 0
    firefox = undefined
    release = undefined
    vi.spyOn(console, 'log').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(async () => {
    await release?.()
    await firefox?.close()
    vi.restoreAllMocks()
    fs.rmSync(project, {recursive: true, force: true})
  })

  describe('a launch that cannot reach the browser', () => {
    it('says adb is missing, and writes that on the ready contract', async () => {
      const error = await refusal({adbPath: null})

      expect(error.code).toBe('E_ADB_NOT_FOUND')
      expect(error.message).toContain('adb was not found')
      expect(error.message).toContain('ANDROID_HOME')
      expect(calls).toEqual([])
      expect(readReady()).toMatchObject({
        status: 'error',
        code: 'browser_launch_failed',
        browserLaunchFailedCode: 'E_ADB_NOT_FOUND'
      })
    })

    it('says no device is attached', async () => {
      const error = await refusal({devices: 'List of devices attached\n\n'})

      expect(error.code).toBe('E_ANDROID_NO_DEVICE')
      expect(error.message).toContain('No Android device is attached.')
      expect(readReady().browserLaunchFailedCode).toBe('E_ANDROID_NO_DEVICE')
    })

    it('lists the attached devices when the named one is not among them', async () => {
      const error = await refusal({}, {androidDevice: 'R58M12'})

      expect(error.code).toBe('E_ANDROID_NO_DEVICE')
      expect(error.message).toContain('R58M12')
      expect(error.message).toContain('emulator-5554 (Pixel 7)')
    })

    it('asks for a name when two devices are attached', async () => {
      const error = await refusal({
        devices:
          'List of devices attached\nemulator-5554 device\nR58M12 device\n'
      })

      expect(error.code).toBe('E_ANDROID_NO_DEVICE')
      expect(error.message).toContain('More than one Android device')
      expect(error.message).toContain('emulator-5554, R58M12')
      expect(error.message).toContain('--android-device')
    })

    it('says the device has not allowed this computer', async () => {
      const error = await refusal({
        devices: 'List of devices attached\nR58M12 unauthorized usb:1-1\n'
      })

      expect(error.code).toBe('E_ANDROID_DEVICE_UNAUTHORIZED')
      expect(error.message).toContain('Allow USB debugging?')
      expect(readReady().browserLaunchFailedCode).toBe(
        'E_ANDROID_DEVICE_UNAUTHORIZED'
      )
    })

    it('says a device is offline under the no device code', async () => {
      const error = await refusal({
        devices: 'List of devices attached\nR58M12 offline\n'
      })

      expect(error.code).toBe('E_ANDROID_NO_DEVICE')
      expect(error.message).toContain('R58M12 is offline')
    })

    it('says Firefox is not installed, and names the builds it looked for', async () => {
      const error = await refusal({
        packages: ['com.android.chrome'],
        sockets: [[]]
      })

      expect(error.code).toBe('E_ANDROID_FIREFOX_NOT_FOUND')
      expect(error.message).toContain('org.mozilla.firefox, ')
      expect(error.message).toContain('Pixel 7 (emulator-5554)')
      expect(error.message).toContain('--android-package')
    })

    it('says the package asked for is not installed', async () => {
      const error = await refusal({}, {androidPackage: 'org.mozilla.fenix'})

      expect(error.code).toBe('E_ANDROID_FIREFOX_NOT_FOUND')
      expect(error.message).toContain(
        'org.mozilla.fenix is not installed on the Android device'
      )
    })

    it('starts Firefox, waits for its debugger and names the setting when none opens', async () => {
      const error = await refusal({sockets: [[]]})

      expect(error.code).toBe('E_ANDROID_DEBUGGING_OFF')
      expect(error.message).toContain('Remote debugging via USB')
      expect(error.message).toContain('org.mozilla.firefox')
      expect(adbCalls('am start -n org.mozilla.firefox/.App')).toHaveLength(1)
      expect(adbCalls('push')).toEqual([])
      expect(readReady().browserLaunchFailedCode).toBe(
        'E_ANDROID_DEBUGGING_OFF'
      )
    })

    it('takes back what it put on the device when the push fails', async () => {
      const error = await refusal({
        fail: {push: {code: 1, stdout: '', stderr: 'adb: error: no space left'}}
      })

      expect(error.code).toBe('E_ADDON_INSTALL')
      expect(error.message).toContain('no space left')
      expect(adbCalls(`rm -rf ${deviceFolderFor(outputPath)}`)).toHaveLength(1)
      expect(adbCalls('forward')).toEqual([])
    })

    it('reports the reason Firefox gave for refusing the add-on', async () => {
      firefox = await createDeviceFirefox({
        refuse: 'Could not install add-on: manifest.json is not valid here'
      })

      const error = await refusal({})

      expect(error.code).toBe('E_EXTENSION_LOAD_REFUSED')
      expect(error.message).toContain('manifest.json is not valid here')
      expect(readReady()).toMatchObject({
        status: 'error',
        code: 'extension_load_refused',
        extensionLoadRefusedReason:
          'Could not install add-on: manifest.json is not valid here'
      })

      expect(adbCalls(`forward --remove tcp:${firefox.port}`)).toHaveLength(1)
    })
  })

  describe('a launch that reaches the browser', () => {
    beforeEach(async () => {
      firefox = await createDeviceFirefox()
    })

    it('sends the build, opens both roads and installs from the device path', async () => {
      await launch()

      const folder = deviceFolderFor(outputPath)
      const serial = '-s emulator-5554 '

      expect(folder).toMatch(/^\/data\/local\/tmp\/extension-js\/[0-9a-f]{12}$/)
      expect(calls.filter((line) => !line.includes('dumpsys'))).toEqual([
        'devices -l',
        `${serial}shell pm list packages`,
        `${serial}shell cat /proc/net/unix`,
        `${serial}shell mkdir -p ${folder}`,
        `${serial}push ${path.join(project, 'dist', 'extension-js', 'android', 'firefox.xpi')} ${folder}/addon.xpi`,
        `${serial}forward tcp:0 localabstract:org.mozilla.firefox/firefox-debugger-socket`,
        `${serial}reverse tcp:8080 tcp:8080`,
        `${serial}reverse tcp:8081 tcp:8081`
      ])

      const install = firefox?.requests.find(
        (packet) => packet.type === 'installTemporaryAddon'
      )

      expect(install?.addonPath).toBe(`${folder}/addon.xpi`)
      expect(
        firefox?.requests.filter(
          (packet) => packet.type === 'installTemporaryAddon'
        )
      ).toHaveLength(1)
    })

    it('names the device, the build and the debugger port on the ready contract', async () => {
      await launch()

      expect(readReady()).toMatchObject({
        status: 'ready',
        rdpPort: firefox?.port,
        androidDevice: 'emulator-5554',
        androidPackage: 'org.mozilla.firefox',
        extensionId: ADDON_ID,
        extensionIdSource: 'browser',
        extensionBaseUrl:
          'moz-extension://11111111-2222-3333-4444-555555555555/'
      })
    })

    it('does not start Firefox when its debugger is already open', async () => {
      await launch()

      expect(adbCalls('am start')).toEqual([])
      expect(adbCalls('monkey')).toEqual([])
    })

    it('starts Firefox and goes on once the debugger opens', async () => {
      await launch({sockets: [[], [], ['org.mozilla.firefox']]})

      expect(adbCalls('am start -n org.mozilla.firefox/.App')).toHaveLength(1)
      expect(firefox?.state.installed).toBe(true)
    })

    it('drives the build that is accepting a debugger over the release', async () => {
      await launch({
        packages: ['org.mozilla.firefox', 'org.mozilla.fenix'],
        sockets: [['org.mozilla.fenix']]
      })

      expect(readReady().androidPackage).toBe('org.mozilla.fenix')
      expect(
        adbCalls('forward tcp:0 localabstract:org.mozilla.fenix/')
      ).toHaveLength(1)
    })

    it('opens the starting page through Android, and not under --no-open', async () => {
      await launch({}, {startingUrl: 'https://example.com/'})

      expect(
        adbCalls(
          'shell am start -a android.intent.action.VIEW -d https://example.com/ -p org.mozilla.firefox'
        )
      ).toHaveLength(1)

      expect(readReady()).toMatchObject({
        startingUrl: 'https://example.com/',
        startingUrlOpened: true
      })

      await release?.()
      calls = []
      await launch({}, {startingUrl: 'https://example.com/', noOpen: true})

      expect(adbCalls('android.intent.action.VIEW')).toEqual([])
    })

    it('brings no port to the device outside a dev session', async () => {
      await launch({}, {mode: 'production'})

      expect(adbCalls('reverse')).toEqual([])
    })

    it('sends nothing when the build did not change', async () => {
      const controller = await launch()

      calls = []

      expect(await controller.syncNow()).toBe('unchanged')
      expect(calls).toEqual([])
    })

    it('sends a change that comes after a look that found none', async () => {
      const controller = await launch()

      expect(await controller.syncNow()).toBe('unchanged')
      expect(await controller.syncNow()).toBe('unchanged')

      fs.writeFileSync(path.join(outputPath, 'background.js'), 'late() // abc')

      expect(await controller.syncNow()).toBe('reloaded')
    })

    it('sends a changed build and asks Firefox to reload it', async () => {
      const controller = await launch()
      const before = buildSignature(outputPath)

      fs.writeFileSync(path.join(outputPath, 'background.js'), 'two() // more')
      expect(buildSignature(outputPath)).not.toBe(before)
      calls = []

      expect(await controller.syncNow()).toBe('reloaded')
      expect(adbCalls('push')).toHaveLength(1)
      expect(
        firefox?.requests.filter((packet) => packet.type === 'reload')
      ).toEqual([{to: 'descriptor7', type: 'reload'}])

      expect(
        firefox?.requests.filter(
          (packet) => packet.type === 'installTemporaryAddon'
        )
      ).toHaveLength(1)

      expect(await controller.syncNow()).toBe('unchanged')
    })

    it('installs again when Firefox no longer holds the add-on', async () => {
      const controller = await launch()

      if (firefox) firefox.state.installed = false

      fs.writeFileSync(path.join(outputPath, 'background.js'), 'three() // x')

      expect(await controller.syncNow()).toBe('reloaded')
      expect(
        firefox?.requests.filter(
          (packet) => packet.type === 'installTemporaryAddon'
        )
      ).toHaveLength(2)

      expect(firefox?.state.installed).toBe(true)
    })

    it('reports a change it could not send, and sends it the next time', async () => {
      const script: DeviceScript = {}
      const controller = await launch(script)

      // The script is read on every adb call, so the push starts failing here.
      script.fail = {push: {code: 1, stdout: '', stderr: 'device offline'}}
      fs.writeFileSync(path.join(outputPath, 'background.js'), 'four() // xy')

      expect(await controller.syncNow()).toBe('failed')
      expect(
        firefox?.requests.filter((packet) => packet.type === 'reload')
      ).toEqual([])

      script.fail = undefined

      expect(await controller.syncNow()).toBe('reloaded')
      expect(
        firefox?.requests.filter((packet) => packet.type === 'reload')
      ).toHaveLength(1)
    })

    it('says a change that did not arrive once, until one arrives again', async () => {
      const warn = vi.mocked(console.warn)
      const script: DeviceScript = {}
      const controller = await launch(script)
      const said = () =>
        warn.mock.calls.filter(([line]) =>
          String(line).includes('The last change did not reach')
        )

      script.fail = {push: {code: 1, stdout: '', stderr: 'device offline'}}
      fs.writeFileSync(path.join(outputPath, 'background.js'), 'six() // abc')
      await controller.syncNow()
      await controller.syncNow()

      expect(said()).toHaveLength(1)
      expect(String(said()[0][0])).toContain('device offline')
      expect(String(said()[0][0])).toContain('Pixel 7 (emulator-5554)')

      script.fail = undefined
      await controller.syncNow()
      script.fail = {push: {code: 1, stdout: '', stderr: 'device offline'}}
      fs.writeFileSync(path.join(outputPath, 'background.js'), 'seven() // ab')
      await controller.syncNow()

      expect(said()).toHaveLength(2)
    })

    it('installs again when Firefox leaves a reload unanswered', async () => {
      const controller = await launch()

      if (firefox) firefox.state.silentReload = true

      fs.writeFileSync(path.join(outputPath, 'background.js'), 'eight() // a')

      expect(await controller.syncNow()).toBe('reloaded')
      expect(
        firefox?.requests.filter(
          (packet) => packet.type === 'installTemporaryAddon'
        )
      ).toHaveLength(2)
    })

    it('takes the add-on, both roads and the file off the device on release', async () => {
      const controller = await launch()
      const folder = deviceFolderFor(outputPath)
      const localXpi = path.join(
        project,
        'dist',
        'extension-js',
        'android',
        'firefox.xpi'
      )

      expect(fs.existsSync(localXpi)).toBe(true)
      calls = []
      await controller.release()
      await controller.release()

      expect(
        firefox?.requests.filter((packet) => packet.type === 'uninstallAddon')
      ).toEqual([{to: 'addons1', type: 'uninstallAddon', addonId: ADDON_ID}])

      expect(calls.sort()).toEqual(
        [
          `-s emulator-5554 forward --remove tcp:${firefox?.port}`,
          '-s emulator-5554 reverse --remove tcp:8080',
          '-s emulator-5554 reverse --remove tcp:8081',
          `-s emulator-5554 shell rm -rf ${folder}`
        ].sort()
      )

      expect(fs.existsSync(localXpi)).toBe(false)
      expect(stoppedListening).toBe(1)
    })

    it('cleans the device as the process ends, with nothing left to wait for', async () => {
      await launch()
      calls = []

      endHandlers?.signal()
      endHandlers?.exit()

      expect(adbCalls('forward --remove')).toHaveLength(1)
      expect(adbCalls('reverse --remove')).toHaveLength(2)
      expect(adbCalls('rm -rf')).toHaveLength(1)

      // A second exit pass finds nothing to undo.
      calls = []
      endHandlers?.exit()
      expect(calls).toEqual([])
    })
  })
})
