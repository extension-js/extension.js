// ██████╗ ██╗   ██╗███╗   ██╗       ██████╗██╗  ██╗██████╗  ██████╗ ███╗   ███╗██╗██╗   ██╗███╗   ███╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║  ██║██╔══██╗██╔═══██╗████╗ ████║██║██║   ██║████╗ ████║
// ██████╔╝██║   ██║██╔██╗ ██║█████╗██║     ███████║██████╔╝██║   ██║██╔████╔██║██║██║   ██║██╔████╔██║
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██║     ██╔══██║██╔══██╗██║   ██║██║╚██╔╝██║██║██║   ██║██║╚██╔╝██║
// ██║  ██║╚██████╔╝██║ ╚████║      ╚██████╗██║  ██║██║  ██║╚██████╔╝██║ ╚═╝ ██║██║╚██████╔╝██║ ╚═╝ ██║
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝       ╚═════╝╚═╝  ╚═╝╚═╝  ╚═╝ ╚═════╝ ╚═╝     ╚═╝╚═╝ ╚═════╝ ╚═╝     ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {type ChildProcess, type StdioOptions, spawn} from 'node:child_process'
import * as fs from 'node:fs'
import {
  hasGuiDisplay,
  isWslEnv,
  normalizeBinaryPathForWsl
} from '../../browsers-lib/wsl-support'

export {hasGuiDisplay, isWslEnv, normalizeBinaryPathForWsl}

// Known Linux install locations, in preference order. Real binaries come before
// bash wrappers so `--remote-debugging-pipe` keeps its FDs open.
const LINUX_BROWSER_PATHS: Record<string, string[]> = {
  chrome: [
    '/opt/google/chrome/chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable'
  ],
  'chromium-based': [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium'
  ],
  chromium: [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium'
  ],
  edge: ['/opt/microsoft/msedge/msedge', '/usr/bin/microsoft-edge']
}

// Native Linux browser binary under WSL, real binaries before wrapper scripts.
// A headless launch needs no display, so the display is not asked about here.
export function resolveWslLinuxBinary(browser: string): string | null {
  if (!isWslEnv()) return null

  const candidates = LINUX_BROWSER_PATHS[browser] || LINUX_BROWSER_PATHS.chrome

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }

  return null
}

const CHROME_WRAPPER_BASENAMES = new Set([
  'google-chrome',
  'google-chrome-stable',
  'google-chrome-beta',
  'google-chrome-dev',
  'google-chrome-unstable'
])

function basename(filePath: string): string {
  const idx = filePath.lastIndexOf('/')

  return idx === -1 ? filePath : filePath.slice(idx + 1)
}

function looksLikeChromeWrapperScript(filePath: string): boolean {
  if (!filePath) return false

  return CHROME_WRAPPER_BASENAMES.has(basename(filePath))
}

// Under WSL+GUI, swap a Chrome wrapper script for the real binary: the wrapper
// closes extra FDs on exec, which breaks `--remote-debugging-pipe`.
export function preferRealChromeBinary(
  binary: string | null | undefined
): string | null {
  if (!binary) return binary || null
  if (!isWslEnv() || !hasGuiDisplay()) return binary
  if (!looksLikeChromeWrapperScript(binary)) return binary

  const realBinary = '/opt/google/chrome/chrome'
  if (fs.existsSync(realBinary)) return realBinary

  return binary
}

export async function spawnChromiumProcess(opts: {
  binary: string
  launchArgs: string[]
  stdio: StdioOptions
}): Promise<ChildProcess> {
  const {binary, launchArgs, stdio} = opts
  const isWin = process.platform === 'win32'

  const spawnOnce = async (bin: string) => {
    const child = spawn(bin, launchArgs, {
      stdio,
      detached: false,
      ...(isWin ? {windowsHide: true} : {})
    })
    await new Promise<void>((resolve, reject) => {
      const handleError = (error: unknown) => {
        child.removeListener('spawn', handleSpawn)
        reject(error)
      }

      const handleSpawn = () => {
        child.removeListener('error', handleError)
        resolve()
      }

      child.once('error', handleError)
      child.once('spawn', handleSpawn)
    })

    return child
  }

  // One try: a Windows browser would start and never see the debugging pipe.
  return await spawnOnce(binary)
}
