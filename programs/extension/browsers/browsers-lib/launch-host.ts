// ██████╗ ██████╗  ██████╗ ██╗    ██╗███████╗███████╗██████╗ ███████╗
// ██╔══██╗██╔══██╗██╔═══██╗██║    ██║██╔════╝██╔════╝██╔══██╗██╔════╝
// ██████╔╝██████╔╝██║   ██║██║ █╗ ██║███████╗█████╗  ██████╔╝███████╗
// ██╔══██╗██╔══██╗██║   ██║██║███╗██║╚════██║██╔══╝  ██╔══██╗╚════██║
// ██████╔╝██║  ██║╚██████╔╝╚███╔███╔╝███████║███████╗██║  ██║███████║
// ╚═════╝ ╚═╝  ╚═╝ ╚═════╝  ╚══╝╚══╝ ╚══════╝╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import * as os from 'node:os'
import {CODES} from '../../helpers/messaging'
import * as messages from './messages'

// What a launch reads off the machine before it starts a browser.
export interface LaunchMachine {
  platform: NodeJS.Platform
  wsl: boolean
  // The first WSL, which translates system calls and has no Linux kernel.
  wsl1?: boolean
  display: boolean
}

// WSL1 reports a release such as 4.4.0-26100-Microsoft. WSL2 runs a real
// kernel whose release ends in microsoft-standard-WSL2.
const WSL1_RELEASE = /-Microsoft$/

export function readLaunchMachine(
  env: Record<string, string | undefined> = process.env,
  platform: NodeJS.Platform = process.platform,
  release: string = os.release()
): LaunchMachine {
  const linux = platform === 'linux'
  const underWsl =
    linux &&
    Boolean(
      env.WSL_DISTRO_NAME ||
        env.WSL_INTEROP ||
        env.WSLENV ||
        /microsoft/i.test(release)
    )

  return {
    platform,
    wsl: underWsl,
    wsl1: underWsl && WSL1_RELEASE.test(release.trim()),
    display: Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
  }
}

export function isWindowsBinary(binary: string | null | undefined): boolean {
  return /\.exe$/i.test(String(binary || '').trim())
}

// A Windows program started from WSL gets no debugging pipe, and the session
// can neither see it exit nor end it, so a browser there is out of control.
export function isWindowsBinaryUnderWsl(
  machine: LaunchMachine,
  binary: string | null | undefined
): boolean {
  return machine.wsl && isWindowsBinary(binary)
}

// A headless browser draws nowhere, so only a headed one needs a display.
export function refuseLaunchWithoutDisplay(input: {
  machine: LaunchMachine
  browser: string
  headless: boolean
}): void {
  const {machine} = input

  if (machine.platform !== 'linux' || machine.display || input.headless) return

  throw Object.assign(
    new Error(messages.noDisplayForBrowser(input.browser, machine.wsl)),
    {code: CODES.E_NO_DISPLAY}
  )
}

// A value the person set, so it is refused as a bad pin and never launched.
export function windowsBinaryRefusal(
  binary: string,
  pinnedBy: string,
  browser: string
): Error {
  return Object.assign(
    new Error(messages.windowsBrowserUnderWsl(binary, pinnedBy, browser)),
    {code: CODES.E_BROWSER_BINARY_INVALID}
  )
}
