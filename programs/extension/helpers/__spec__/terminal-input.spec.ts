import {describe, expect, it} from 'vitest'
import {interactiveTerminal, terminalInForeground} from '../terminal-input'

const tty = {isTTY: true}

describe('the terminal a dev session may read', () => {
  it('is the input of a session whose input and output are both a terminal', () => {
    const terminal = interactiveTerminal({
      machineOutput: false,
      input: () => tty,
      output: tty
    })

    expect(terminal?.input).toBe(tty)
  })

  it('is absent when the input is a pipe, a file or /dev/null', () => {
    expect(
      interactiveTerminal({
        machineOutput: false,
        input: () => ({isTTY: false}),
        output: tty
      })
    ).toBeUndefined()

    expect(
      interactiveTerminal({
        machineOutput: false,
        input: () => ({}),
        output: tty
      })
    ).toBeUndefined()
  })

  it('is absent when the output is piped to a file or another program', () => {
    expect(
      interactiveTerminal({machineOutput: false, input: () => tty, output: {}})
    ).toBeUndefined()
  })

  it('is absent under --output json, and the input is never opened', () => {
    let opened = false
    const terminal = interactiveTerminal({
      machineOutput: true,
      input: () => {
        opened = true

        return tty
      },
      output: tty
    })

    expect(terminal).toBeUndefined()
    expect(opened).toBe(false)
  })

  it('is absent when the input is closed and opening it throws', () => {
    expect(
      interactiveTerminal({
        machineOutput: false,
        input: () => {
          throw new Error('EBADF: bad file descriptor')
        },
        output: tty
      })
    ).toBeUndefined()
  })
})

describe('whether the session is the job its terminal serves', () => {
  const probes = (over: Record<string, unknown>) => ({
    platform: 'darwin' as NodeJS.Platform,
    pid: 4242,
    readFile: () => '',
    run: () => '',
    ...over
  })

  it('reads the two process groups from ps on macOS', () => {
    const asked: string[][] = []

    const run = (file: string, args: string[]) => {
      asked.push([file, ...args])

      return ' 4242  4242\n'
    }

    expect(terminalInForeground(probes({run}))).toBe(true)
    expect(asked).toEqual([['ps', '-o', 'pgid=,tpgid=', '-p', '4242']])
    expect(terminalInForeground(probes({run: () => ' 4242  977\n'}))).toBe(
      false
    )
  })

  it('reads them from /proc on Linux, past a command name with spaces', () => {
    const stat = (foregroundGroup: number) =>
      `4242 (node (dev) x) S 100 4242 100 34816 ${foregroundGroup} 4194304 0`

    expect(
      terminalInForeground(
        probes({platform: 'linux', readFile: () => stat(4242)})
      )
    ).toBe(true)

    expect(
      terminalInForeground(
        probes({platform: 'linux', readFile: () => stat(977)})
      )
    ).toBe(false)
  })

  it('answers no when the groups cannot be read', () => {
    expect(
      terminalInForeground(
        probes({
          run: () => {
            throw new Error('ps: command not found')
          }
        })
      )
    ).toBe(false)

    expect(terminalInForeground(probes({run: () => ''}))).toBe(false)
  })

  it('has no background jobs to mind on Windows', () => {
    expect(terminalInForeground(probes({platform: 'win32'}))).toBe(true)
  })
})
