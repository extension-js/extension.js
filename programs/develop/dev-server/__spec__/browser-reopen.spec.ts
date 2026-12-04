import {EventEmitter} from 'node:events'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createBrowserReopen, type ReopenOutcome} from '../browser-reopen'

class FakeTerminalInput extends EventEmitter {
  calls: string[] = []

  resume() {
    this.calls.push('resume')
  }

  pause() {
    this.calls.push('pause')
  }

  unref() {
    this.calls.push('unref')
  }

  type(text: string) {
    this.emit('data', Buffer.from(text))
  }
}

function session(
  outcomes: ReopenOutcome[] = ['reopened'],
  foreground: () => boolean = () => true
) {
  const input = new FakeTerminalInput()
  const said: string[] = []
  const reopen = vi.fn(async () => outcomes.shift() ?? 'reopened')
  const offer = createBrowserReopen({
    terminal: {input, inForeground: foreground},
    reopen,
    onReopening: () => said.push('reopening'),
    onReopened: () => said.push('reopened'),
    onNotReopened: (outcome) => said.push(outcome)
  })

  return {input, said, reopen, offer}
}

describe('reopening a closed browser from the terminal', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('never touches the terminal until a browser has left', () => {
    const s = session()

    s.input.type('\n')

    expect(s.input.calls).toEqual([])
    expect(s.input.listenerCount('data')).toBe(0)
    expect(s.reopen).not.toHaveBeenCalled()
  })

  it('reopens on the next line typed, then lets go of the terminal', async () => {
    const s = session()

    s.offer.offer()
    expect(s.input.calls).toEqual(['resume', 'unref'])

    await vi.advanceTimersByTimeAsync(300)
    s.input.type('\n')
    expect(s.offer.isReopening()).toBe(true)
    await vi.advanceTimersByTimeAsync(0)

    expect(s.reopen).toHaveBeenCalledTimes(1)
    expect(s.said).toEqual(['reopening', 'reopened'])
    expect(s.offer.isReopening()).toBe(false)
    expect(s.input.listenerCount('data')).toBe(0)
    expect(s.input.calls.at(-1)).toBe('pause')
  })

  it('takes a line that ends in a carriage return as well', async () => {
    const s = session()

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    s.input.type('o\r')
    await vi.advanceTimersByTimeAsync(0)

    expect(s.reopen).toHaveBeenCalledTimes(1)
  })

  it('does not take the lines typed before the browser left as an answer', async () => {
    const s = session()

    s.offer.offer()
    s.input.type('\n\n\n')
    await vi.advanceTimersByTimeAsync(300)

    expect(s.reopen).not.toHaveBeenCalled()

    s.input.type('\n')
    await vi.advanceTimersByTimeAsync(0)

    expect(s.reopen).toHaveBeenCalledTimes(1)
  })

  it('waits for a whole line, not a single character', async () => {
    const s = session()

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    s.input.type('o')

    expect(s.reopen).not.toHaveBeenCalled()
  })

  it('asks once however many lines arrive while the browser starts', async () => {
    let finish: (outcome: ReopenOutcome) => void = () => {}

    const input = new FakeTerminalInput()
    const reopen = vi.fn(
      () =>
        new Promise<ReopenOutcome>((resolve) => {
          finish = resolve
        })
    )
    const offer = createBrowserReopen({
      terminal: {input, inForeground: () => true},
      reopen,
      onReopening: () => {},
      onReopened: () => {},
      onNotReopened: () => {}
    })

    offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    input.type('\n')
    input.type('\n')
    offer.offer()
    input.type('\n')

    expect(reopen).toHaveBeenCalledTimes(1)

    finish('reopened')
    await vi.advanceTimersByTimeAsync(0)
  })

  it('offers again after a launch that failed', async () => {
    const s = session(['failed', 'reopened'])

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    s.input.type('\n')
    await vi.advanceTimersByTimeAsync(300)

    expect(s.said).toEqual(['reopening', 'failed'])
    expect(s.input.listenerCount('data')).toBe(1)

    s.input.type('\n')
    await vi.advanceTimersByTimeAsync(0)

    expect(s.said).toEqual(['reopening', 'failed', 'reopening', 'reopened'])
  })

  it('treats a launch that throws as one that failed', async () => {
    const input = new FakeTerminalInput()
    const said: string[] = []
    const offer = createBrowserReopen({
      terminal: {input, inForeground: () => true},
      reopen: async () => {
        throw new Error('no browser')
      },
      onReopening: () => {},
      onReopened: () => said.push('reopened'),
      onNotReopened: (outcome) => said.push(outcome)
    })

    offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    input.type('\n')
    await vi.advanceTimersByTimeAsync(0)

    expect(said).toEqual(['failed'])
  })

  it('stops listening for good when the terminal closes', async () => {
    const s = session()

    s.offer.offer()
    s.input.emit('end')

    expect(s.input.listenerCount('data')).toBe(0)

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(2000)

    expect(s.input.listenerCount('data')).toBe(0)
    expect(s.reopen).not.toHaveBeenCalled()
  })

  it('survives a terminal that errors on read', () => {
    const s = session()

    s.offer.offer()

    expect(() => s.input.emit('error', new Error('EIO'))).not.toThrow()
    expect(s.input.listenerCount('data')).toBe(0)
  })

  it('reads nothing while the session is a background job, and starts once it is not', async () => {
    let foreground = false
    const s = session(['reopened'], () => foreground)

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(3000)

    expect(s.input.calls).toEqual([])
    expect(s.input.listenerCount('data')).toBe(0)

    foreground = true
    await vi.advanceTimersByTimeAsync(1000)

    expect(s.input.calls).toEqual(['resume', 'unref'])
  })

  it('lets go of the terminal when the session ends', async () => {
    const s = session()

    s.offer.offer()
    s.offer.dispose()

    expect(s.input.listenerCount('data')).toBe(0)
    expect(s.input.listenerCount('end')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)

    s.offer.offer()

    expect(s.input.listenerCount('data')).toBe(0)
  })

  it('reports nothing for a launch that answers after the session ended', async () => {
    const s = session()

    s.offer.offer()
    await vi.advanceTimersByTimeAsync(300)
    s.input.type('\n')
    s.offer.dispose()
    await vi.advanceTimersByTimeAsync(0)

    expect(s.said).toEqual(['reopening'])
  })
})
