import {PassThrough} from 'node:stream'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {CDP_HEARTBEAT_INTERVAL_MS} from '../../browsers-lib/constants'
import {CDPClient} from '../../run-chromium/cdp/cdp-client'
import {
  __resetChromiumStopAskedForTest,
  markChromiumStopAsked
} from '../../run-chromium/chromium-launch/stop-asked'

const STALL = 'not answering CDP commands'

describe('a heartbeat that gets no answer', () => {
  let client: CDPClient
  let pipeIn: PassThrough
  let pipeOut: PassThrough
  let said: string[]

  beforeEach(async () => {
    __resetChromiumStopAskedForTest()
    said = []

    const keep = (...parts: unknown[]) => {
      said.push(parts.map(String).join(' '))

      return true
    }

    vi.spyOn(console, 'warn').mockImplementation(keep)
    vi.spyOn(console, 'error').mockImplementation(keep)
    vi.spyOn(console, 'log').mockImplementation(keep)
    vi.spyOn(process.stderr, 'write').mockImplementation(keep)
    vi.spyOn(process.stdout, 'write').mockImplementation(keep)

    client = new CDPClient(0, '127.0.0.1')
    pipeIn = new PassThrough()
    pipeOut = new PassThrough()
    vi.useFakeTimers()
    await client.connectViaPipe(pipeIn, pipeOut)
    vi.spyOn(client, 'getBrowserVersion').mockRejectedValue(new Error('late'))
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    client.disconnect()
    pipeIn.destroy()
    pipeOut.destroy()
    __resetChromiumStopAskedForTest()
  })

  const stalls = () => said.filter((line) => line.includes(STALL))

  it('is said once while the session wants the browser running', async () => {
    await vi.advanceTimersByTimeAsync(CDP_HEARTBEAT_INTERVAL_MS * 2 + 10)

    expect(stalls()).toHaveLength(1)
  })

  it('is not said once the session asked the browser to close', async () => {
    markChromiumStopAsked()
    await vi.advanceTimersByTimeAsync(CDP_HEARTBEAT_INTERVAL_MS * 2 + 10)

    expect(stalls()).toEqual([])
    // The heartbeat is over, so no later tick asks the closing browser again.
    expect(client.getBrowserVersion).toHaveBeenCalledTimes(1)
  })
})
