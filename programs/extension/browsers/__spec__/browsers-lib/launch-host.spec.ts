import {describe, expect, it} from 'vitest'
import {
  isWindowsBinaryUnderWsl,
  type LaunchMachine,
  readLaunchMachine,
  refuseLaunchWithoutDisplay,
  windowsBinaryRefusal
} from '../../browsers-lib/launch-host'

const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')
const WSL2_KERNEL = '6.18.58.1-microsoft-standard-WSL2'
const WSL1_KERNEL = '4.4.0-26100-Microsoft'
const CHROME_EXE = '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'

const machine = (over: Partial<LaunchMachine> = {}): LaunchMachine => ({
  platform: 'linux',
  wsl: false,
  display: true,
  ...over
})

describe('what a launch reads off the machine', () => {
  it('reads WSL2 with its display from the kernel and the environment', () => {
    expect(
      readLaunchMachine(
        {WSL_DISTRO_NAME: 'Ubuntu-24.04', WSL_INTEROP: '/run/WSL/8_interop'},
        'linux',
        WSL2_KERNEL
      )
    ).toEqual({platform: 'linux', wsl: true, wsl1: false, display: false})

    expect(
      readLaunchMachine(
        {WSL_DISTRO_NAME: 'Ubuntu', WAYLAND_DISPLAY: 'wayland-0'},
        'linux',
        WSL2_KERNEL
      )
    ).toEqual({platform: 'linux', wsl: true, wsl1: false, display: true})
  })

  it('reads WSL1 from its kernel alone, where no interop socket is set', () => {
    expect(
      readLaunchMachine({WSL_DISTRO_NAME: 'Ubuntu'}, 'linux', WSL1_KERNEL)
    ).toEqual({platform: 'linux', wsl: true, wsl1: true, display: false})

    expect(readLaunchMachine({DISPLAY: ':0'}, 'linux', WSL1_KERNEL)).toEqual({
      platform: 'linux',
      wsl: true,
      wsl1: true,
      display: true
    })
  })

  it('reads plain Linux, and never WSL on Windows or macOS', () => {
    expect(
      readLaunchMachine({DISPLAY: ':99'}, 'linux', '6.8.0-generic')
    ).toEqual({platform: 'linux', wsl: false, wsl1: false, display: true})

    expect(
      readLaunchMachine({WSLENV: 'FOO/p'}, 'win32', '10.0.26100').wsl
    ).toBe(false)

    expect(readLaunchMachine({}, 'darwin', '25.5.0').wsl).toBe(false)
  })
})

describe('a Windows browser named inside WSL', () => {
  it('is one only under WSL', () => {
    expect(isWindowsBinaryUnderWsl(machine({wsl: true}), CHROME_EXE)).toBe(true)
    expect(isWindowsBinaryUnderWsl(machine(), CHROME_EXE)).toBe(false)
    expect(
      isWindowsBinaryUnderWsl(machine({wsl: true}), '/opt/google/chrome/chrome')
    ).toBe(false)

    expect(
      isWindowsBinaryUnderWsl(machine({platform: 'win32'}), 'C:\\chrome.exe')
    ).toBe(false)
  })

  it('is refused as a bad pin, with what works instead', () => {
    const error = windowsBinaryRefusal(
      CHROME_EXE,
      '--chromium-binary',
      'chrome'
    ) as Error & {code?: string}
    const lines = stripAnsi(error.message).split('\n')

    expect(error.code).toBe('E_BROWSER_BINARY_INVALID')
    expect(lines[0]).toContain(
      "The browser binary at the given path is a Windows program, and a session inside WSL can't control it."
    )

    expect(lines.slice(1)).toEqual([
      `WINDOWS BINARY ${CHROME_EXE}`,
      'A Windows browser started from WSL gets no control channel this session can reach.',
      'Pass --chromium-binary <abs-path> with a working Linux binary.',
      'Or run with --no-browser and load dist/chrome in a browser by hand.'
    ])
  })
})

describe('a launch with no display', () => {
  const refusal = (input: {machine: LaunchMachine; headless?: boolean}) => {
    try {
      refuseLaunchWithoutDisplay({
        machine: input.machine,
        browser: 'chrome',
        headless: input.headless ?? false
      })

      return null
    } catch (error) {
      return error as Error & {code?: string}
    }
  }

  it('is refused under WSL with every way to go on', () => {
    const error = refusal({machine: machine({wsl: true, display: false})})
    const lines = stripAnsi(error?.message ?? '').split('\n')

    expect(error?.code).toBe('E_NO_DISPLAY')
    expect(lines[0]).toContain(
      'Chrome was not started, this session has no display to draw its window on.'
    )

    expect(lines.slice(1)).toEqual([
      'NOT SET DISPLAY, WAYLAND_DISPLAY',
      'Enable WSLg (run wsl --update in Windows, then wsl --shutdown), or set DISPLAY to an X server.',
      'Or set EXTENSION_HEADLESS=1 to run the browser headless.',
      'Or run with --no-browser and load dist/chrome in a browser by hand.'
    ])
  })

  it('is refused on plain Linux in the same words, without the WSL remedy', () => {
    const error = refusal({machine: machine({display: false})})
    const lines = stripAnsi(error?.message ?? '').split('\n')

    expect(error?.code).toBe('E_NO_DISPLAY')
    expect(lines[2]).toBe(
      'Set DISPLAY or WAYLAND_DISPLAY to a running display server.'
    )

    expect(lines).toHaveLength(5)
  })

  it.each([
    ['a display is set', {machine: machine({wsl: true})}],
    [
      'the launch is headless',
      {machine: machine({wsl: true, display: false}), headless: true}
    ],
    [
      'the machine is macOS',
      {machine: machine({platform: 'darwin', display: false})}
    ],
    [
      'the machine is Windows',
      {machine: machine({platform: 'win32', display: false})}
    ]
  ])('goes ahead when %s', (_name, input) => {
    expect(refusal(input)).toBeNull()
  })
})
