// ██████╗ ██╗   ██╗███╗   ██╗      ███████╗██╗██████╗ ███████╗███████╗ ██████╗ ██╗  ██╗
// ██╔══██╗██║   ██║████╗  ██║      ██╔════╝██║██╔══██╗██╔════╝██╔════╝██╔═══██╗╚██╗██╔╝
// ██████╔╝██║   ██║██╔██╗ ██║█████╗█████╗  ██║██████╔╝█████╗  █████╗  ██║   ██║ ╚███╔╝
// ██╔══██╗██║   ██║██║╚██╗██║╚════╝██╔══╝  ██║██╔══██╗██╔══╝  ██╔══╝  ██║   ██║ ██╔██╗
// ██║  ██║╚██████╔╝██║ ╚████║      ██║     ██║██║  ██║███████╗██║     ╚██████╔╝██╔╝ ██╗
// ╚═╝  ╚═╝ ╚═════╝ ╚═╝  ╚═══╝      ╚═╝     ╚═╝╚═╝  ╚═╝╚══════╝╚═╝      ╚═════╝ ╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {type ChildProcess, spawn} from 'node:child_process'
import * as fs from 'node:fs'
import {
  hasGuiDisplay,
  isWslEnv,
  normalizeBinaryPathForWsl
} from '../../browsers-lib/wsl-support'

export {hasGuiDisplay, isWslEnv, normalizeBinaryPathForWsl}

const LINUX_FIREFOX_PATHS = [
  '/usr/bin/firefox',
  '/snap/bin/firefox',
  '/opt/firefox/firefox'
]

// Native Linux Firefox under WSL. A headless launch needs no display, so the
// display is not asked about here.
export function resolveWslLinuxBinary() {
  if (!isWslEnv()) return null

  for (const candidate of LINUX_FIREFOX_PATHS) {
    if (fs.existsSync(candidate)) return candidate
  }

  return null
}

export async function spawnFirefoxProcess(opts: {
  binary: string
  args: string[]
  stdio: import('node:child_process').StdioOptions
}): Promise<ChildProcess> {
  const {binary, args, stdio} = opts
  const child = spawn(binary, args, {
    stdio,
    detached: false,
    env: {
      ...process.env,
      MOZ_DISABLE_AUTO_SAFE_MODE: '1',
      MOZ_CRASHREPORTER_DISABLE: '1',
      MOZ_CRASHREPORTER: '0'
    },
    ...(process.platform === 'win32' ? {windowsHide: true} : {})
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
