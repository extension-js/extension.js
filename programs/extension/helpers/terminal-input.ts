//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {execFileSync} from 'node:child_process'
import * as fs from 'node:fs'

interface TerminalStream {
  isTTY?: boolean
}

interface TerminalProbes {
  platform: NodeJS.Platform
  pid: number
  readFile: (file: string) => string
  run: (file: string, args: string[]) => string
}

const liveProbes: TerminalProbes = {
  platform: process.platform,
  pid: process.pid,
  readFile: (file) => fs.readFileSync(file, 'utf8'),
  run: (file, args) =>
    execFileSync(file, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 2000
    })
}

// A background job that reads its terminal is stopped by the system, so the
// session reads only while its process group is the one the terminal serves.
export function terminalInForeground(
  probes: TerminalProbes = liveProbes
): boolean {
  if (probes.platform === 'win32') return true

  try {
    if (probes.platform === 'linux') {
      // The command name can hold spaces and brackets, so read past its end.
      const stat = probes.readFile('/proc/self/stat')
      const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ')
      const group = Number(fields[2])
      const foregroundGroup = Number(fields[5])

      return Number.isInteger(group) && group === foregroundGroup
    }

    const [group, foregroundGroup] = probes
      .run('ps', ['-o', 'pgid=,tpgid=', '-p', String(probes.pid)])
      .trim()
      .split(/\s+/)
      .map(Number)

    return Number.isInteger(group) && group === foregroundGroup
  } catch {
    return false
  }
}

// The terminal of a session a person is watching, or undefined for every
// other run: a pipe, a closed input, a file, CI or a machine reading frames.
export function interactiveTerminal<Input extends TerminalStream>(args: {
  machineOutput: boolean
  input: () => Input
  output: TerminalStream
}): {input: Input; inForeground: () => boolean} | undefined {
  if (args.machineOutput) return undefined
  if (args.output.isTTY !== true) return undefined

  try {
    // Reading the property opens the stream, which throws on a closed input.
    const input = args.input()

    if (input?.isTTY !== true) return undefined

    return {input, inForeground: () => terminalInForeground()}
  } catch {
    return undefined
  }
}
