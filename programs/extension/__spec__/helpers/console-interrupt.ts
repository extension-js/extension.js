import {type ChildProcess, spawn} from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {compileWindowsProgram} from './browser-stand-in'

const SOURCE = path.join(__dirname, 'console-interrupt.cs')

// Ctrl+C for a CLI the spec started, as a terminal sends it. Windows needs
// a program on the CLI's own console, built into the folder the spec made.

// Built before the CLI is timed: the compiler takes seconds on a busy
// machine and holds this process, so every run beside it reads slow too.
export function prepareInterrupt(dir: string): void {
  if (process.platform !== 'win32') return

  const sender = path.join(dir, 'console-interrupt.exe')

  if (!fs.existsSync(sender)) compileWindowsProgram(SOURCE, sender)
}

// Never waited for in one slice, so a run beside this one sees its own CLI
// leave when it leaves.
export function interruptCli(
  child: ChildProcess,
  dir: string
): Promise<string> {
  if (!child.pid) return Promise.resolve('no pid')

  if (process.platform !== 'win32') {
    child.kill('SIGINT')

    return Promise.resolve('SIGINT')
  }

  prepareInterrupt(dir)

  // This worker and its parent are named so they are never interrupted.
  const sent = spawn(
    path.join(dir, 'console-interrupt.exe'),
    [String(child.pid), String(process.pid), String(process.ppid)],
    {windowsHide: true, timeout: 15_000, stdio: ['ignore', 'pipe', 'ignore']}
  )
  let stdout = ''

  sent.stdout?.on('data', (chunk) => {
    stdout += String(chunk)
  })

  return new Promise((resolve) => {
    sent.on('error', (error) => resolve(`exit null ${error.message}`))
    sent.on('close', (status) =>
      resolve(`exit ${status} ${stdout.trim()}`.trim())
    )
  })
}
