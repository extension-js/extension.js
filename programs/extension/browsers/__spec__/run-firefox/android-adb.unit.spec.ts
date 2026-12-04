import {describe, expect, it} from 'vitest'
import {
  adbCandidates,
  parseDebuggerSockets,
  parseDevices,
  parseForwardedPort,
  parsePackages,
  parseVersionName,
  pickDevice,
  pickFirefoxPackage,
  resolveAdbPath
} from '../../run-firefox/firefox-android/adb'

describe('where adb is looked for', () => {
  it('reads PATH first, then the SDK the environment names, then the usual one', () => {
    expect(
      adbCandidates(
        {
          PATH: '/usr/bin:/opt/tools',
          ANDROID_HOME: '/sdk/home',
          ANDROID_SDK_ROOT: '/sdk/root'
        },
        'linux',
        '/home/dev'
      )
    ).toEqual([
      '/usr/bin/adb',
      '/opt/tools/adb',
      '/sdk/home/platform-tools/adb',
      '/sdk/root/platform-tools/adb',
      '/home/dev/Android/Sdk/platform-tools/adb'
    ])
  })

  it('looks for adb.exe on Windows, in the folder Android Studio installs to', () => {
    expect(
      adbCandidates(
        {Path: 'C:\\tools', LOCALAPPDATA: 'C:\\Users\\dev\\AppData\\Local'},
        'win32',
        'C:\\Users\\dev'
      )
    ).toEqual([
      'C:\\tools\\adb.exe',
      'C:\\Users\\dev\\AppData\\Local\\Android\\Sdk\\platform-tools\\adb.exe'
    ])
  })

  it('looks in the macOS Android Studio folder', () => {
    expect(adbCandidates({PATH: ''}, 'darwin', '/Users/dev')).toEqual([
      '/Users/dev/Library/Android/sdk/platform-tools/adb'
    ])
  })

  it('answers with the first candidate that is a file, or nothing', () => {
    const env = {PATH: '/usr/bin', ANDROID_HOME: '/sdk'}

    expect(
      resolveAdbPath(env, 'linux', (file) => file === '/sdk/platform-tools/adb')
    ).toBe('/sdk/platform-tools/adb')

    expect(resolveAdbPath(env, 'linux', () => false)).toBeNull()
  })
})

describe('what adb says about devices', () => {
  const listing = [
    '* daemon not running; starting now at tcp:5037',
    '* daemon started successfully',
    'List of devices attached',
    'emulator-5554          device product:sdk_gphone64 model:sdk_gphone64_x86_64 device:emu64xa transport_id:1',
    'R58M12ABCDE            unauthorized usb:1-1 transport_id:2',
    '192.168.1.20:5555      offline',
    ''
  ].join('\n')

  it('reads the serial, the state and the model of each device', () => {
    expect(parseDevices(listing)).toEqual([
      {serial: 'emulator-5554', state: 'device', model: 'sdk gphone64 x86 64'},
      {serial: 'R58M12ABCDE', state: 'unauthorized'},
      {serial: '192.168.1.20:5555', state: 'offline'}
    ])

    expect(parseDevices('List of devices attached\n\n')).toEqual([])
  })

  it('takes the only usable device when none is named', () => {
    expect(pickDevice(parseDevices(listing), undefined)).toEqual({
      kind: 'device',
      device: {
        serial: 'emulator-5554',
        state: 'device',
        model: 'sdk gphone64 x86 64'
      }
    })
  })

  it('reports nothing attached, a wrong name and two usable devices apart', () => {
    const two = [
      {serial: 'a', state: 'device'},
      {serial: 'b', state: 'device'}
    ]

    expect(pickDevice([], undefined)).toEqual({kind: 'none'})
    expect(pickDevice(two, 'c')).toEqual({
      kind: 'not-attached',
      wanted: 'c',
      attached: two
    })

    expect(pickDevice(two, undefined)).toEqual({
      kind: 'ambiguous',
      attached: two
    })

    expect(pickDevice(two, 'b')).toEqual({kind: 'device', device: two[1]})
  })

  it('names a device adb cannot use instead of skipping it', () => {
    const devices = parseDevices(listing)

    expect(pickDevice(devices, 'R58M12ABCDE').kind).toBe('unauthorized')
    expect(pickDevice(devices, '192.168.1.20:5555').kind).toBe('offline')
    expect(pickDevice([devices[1]], undefined).kind).toBe('unauthorized')
  })
})

describe('which Firefox on the device is driven', () => {
  const installed = parsePackages(
    [
      'package:com.android.chrome',
      'package:org.mozilla.fenix',
      'package:org.mozilla.firefox',
      ''
    ].join('\r\n')
  )

  it('reads the package list and the open debugger sockets', () => {
    expect(installed).toEqual([
      'com.android.chrome',
      'org.mozilla.fenix',
      'org.mozilla.firefox'
    ])

    expect(
      parseDebuggerSockets(
        [
          'Num RefCount Protocol Flags Type St Inode Path',
          '0000: 00000002 00000000 00010000 0001 01 66236 @org.mozilla.fenix/firefox-debugger-socket',
          '0000: 00000003 00000000 00000000 0001 03 66300 @org.mozilla.fenix/firefox-debugger-socket',
          '0000: 00000002 00000000 00010000 0001 01 1234 @chrome_devtools_remote'
        ].join('\n')
      )
    ).toEqual(['org.mozilla.fenix/firefox-debugger-socket'])
  })

  it('takes the build asked for, and nothing when it is not installed', () => {
    expect(
      pickFirefoxPackage({installed, sockets: [], wanted: 'org.mozilla.fenix'})
    ).toBe('org.mozilla.fenix')

    expect(
      pickFirefoxPackage({
        installed,
        sockets: [],
        wanted: 'org.mozilla.firefox_beta'
      })
    ).toBeNull()
  })

  it('prefers the build already accepting a debugger, then the release', () => {
    expect(
      pickFirefoxPackage({
        installed,
        sockets: ['org.mozilla.fenix/firefox-debugger-socket']
      })
    ).toBe('org.mozilla.fenix')

    expect(pickFirefoxPackage({installed, sockets: []})).toBe(
      'org.mozilla.firefox'
    )

    expect(
      pickFirefoxPackage({installed: ['com.android.chrome'], sockets: []})
    ).toBeNull()
  })

  it('takes an unlisted build that is accepting a debugger', () => {
    expect(
      pickFirefoxPackage({
        installed: ['io.example.fork'],
        sockets: ['io.example.fork/firefox-debugger-socket']
      })
    ).toBe('io.example.fork')
  })

  it('reads the version and the port adb picked', () => {
    expect(
      parseVersionName(
        '    versionCode=2016 minSdk=21\n    versionName=161.0.1\n'
      )
    ).toBe('161.0.1')

    expect(parseVersionName('')).toBeUndefined()
    expect(parseForwardedPort('41873\n')).toBe(41873)
    expect(parseForwardedPort('')).toBeNull()
    expect(parseForwardedPort('error: cannot bind')).toBeNull()
  })
})
