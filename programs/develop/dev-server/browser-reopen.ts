// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

export interface ReopenTerminal {
  input: {
    on(event: string, listener: (...args: unknown[]) => void): unknown
    removeListener(
      event: string,
      listener: (...args: unknown[]) => void
    ): unknown
    resume?(): unknown
    pause?(): unknown
    unref?(): unknown
  }
  // False while the session runs as a background job, where a read of the
  // terminal would stop the whole process.
  inForeground(): boolean
}

export type ReopenOutcome = 'reopened' | 'failed' | 'unavailable'

interface BrowserReopenOptions {
  terminal: ReopenTerminal
  reopen: () => Promise<ReopenOutcome>
  onReopening: () => void
  onReopened: () => void
  onNotReopened: (outcome: 'failed' | 'unavailable') => void
  // Lines typed before the offer are still queued in the terminal and arrive
  // at once, so input this soon after it is not an answer.
  settleMs?: number
  foregroundPollMs?: number
}

interface BrowserReopen {
  // The browser left: the next line typed brings it back.
  offer(): void
  // True from the keypress until the launch answers.
  isReopening(): boolean
  dispose(): void
}

const SETTLE_MS = 250
const FOREGROUND_POLL_MS = 1000

// Reads the terminal only between a browser exit and the line that answers it,
// in its own line mode, so Ctrl+C and every exit path have nothing to restore.
export function createBrowserReopen(
  options: BrowserReopenOptions
): BrowserReopen {
  const {input} = options.terminal
  const settleMs = options.settleMs ?? SETTLE_MS
  const foregroundPollMs = options.foregroundPollMs ?? FOREGROUND_POLL_MS

  let disposed = false
  let inputEnded = false
  let listening = false
  let reopening = false
  let offered = false
  let listenFrom = 0
  let foregroundPoll: NodeJS.Timeout | undefined

  const stopForegroundPoll = () => {
    if (foregroundPoll) clearTimeout(foregroundPoll)

    foregroundPoll = undefined
  }

  const stopListening = () => {
    stopForegroundPoll()

    if (!listening) return

    listening = false

    try {
      input.removeListener('data', onData)
      input.removeListener('end', onInputEnded)
      input.removeListener('close', onInputEnded)
      input.removeListener('error', onInputEnded)
      input.pause?.()
    } catch {
      // A stream that is already gone has nothing left to release.
    }
  }

  // The terminal closed or the pipe ran dry: nobody is left to answer.
  function onInputEnded() {
    inputEnded = true
    offered = false
    stopListening()
  }

  const settle = (outcome: ReopenOutcome) => {
    reopening = false

    if (disposed) return

    if (outcome === 'reopened') {
      options.onReopened()

      return
    }

    options.onNotReopened(outcome)
    offer()
  }

  function onData(chunk: unknown) {
    if (Date.now() < listenFrom) return
    if (!/[\r\n]/.test(String(chunk))) return

    offered = false
    stopListening()
    reopening = true
    options.onReopening()

    options.reopen().then(settle, () => settle('failed'))
  }

  const listen = () => {
    foregroundPoll = undefined

    if (disposed || inputEnded || listening || !offered) return

    let foreground = false

    try {
      foreground = options.terminal.inForeground()
    } catch {
      // A terminal that cannot be asked is treated as not ours to read.
    }

    if (!foreground) {
      foregroundPoll = setTimeout(listen, foregroundPollMs)
      foregroundPoll.unref?.()

      return
    }

    listening = true
    listenFrom = Date.now() + settleMs

    try {
      input.on('data', onData)
      input.on('end', onInputEnded)
      input.on('close', onInputEnded)
      input.on('error', onInputEnded)
      input.resume?.()
      // The session ends when its server does, never held open by the terminal.
      input.unref?.()
    } catch {
      onInputEnded()
    }
  }

  function offer() {
    if (disposed || inputEnded || reopening || offered) return

    offered = true
    listen()
  }

  return {
    offer,
    isReopening: () => reopening,
    dispose() {
      disposed = true
      offered = false
      stopListening()
    }
  }
}
