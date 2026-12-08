import {describe, expect, it} from 'vitest'
import {BridgeBroker, type BridgeConnection} from '../broker'
import type {LogEvent, ServerFrame} from '../contracts'
import {LogRingBuffer} from '../ring-buffer'

// One console call is one record, and two backgrounds of one extension
// that stay connected are two service workers at one URL.

class FakeConn implements BridgeConnection {
  sent: ServerFrame[] = []
  constructor(
    readonly id: string,
    readonly origin?: string
  ) {}
  send(frame: ServerFrame) {
    this.sent.push(frame)

    return true
  }
  close() {}
}

function line(id: string, message: string): LogEvent {
  return {
    v: 1,
    id,
    timestamp: 0,
    level: 'log',
    context: 'popup',
    messageParts: [message],
    runId: 'run-A',
    seq: 0
  }
}

function makeBroker(extra: Record<string, unknown> = {}) {
  const timers: Array<{fn: () => void; ms: number}> = []
  const ring = new LogRingBuffer(100)
  const broker = new BridgeBroker({
    instanceId: 'inst-1',
    runId: 'run-A',
    engine: 'chromium',
    ring,
    setTimer: (fn, ms) => {
      timers.push({fn, ms})

      return 0 as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: () => {},
    ...extra
  })

  return {broker, ring, timers}
}

function producer(
  broker: BridgeBroker,
  id: string,
  hello: Record<string, unknown> = {}
) {
  const conn = new FakeConn(id, 'chrome-extension://abc')

  broker.onFrame(conn, {
    type: 'hello',
    v: 1,
    role: 'producer',
    instanceId: 'inst-1',
    ...hello
  })

  return conn
}

const reloads = (conn: FakeConn) =>
  conn.sent.filter((frame) => frame.type === 'reload')

describe('BridgeBroker, a line that arrives twice', () => {
  it('keeps one record of a line two producers both ship', () => {
    const {broker, ring} = makeBroker()
    const first = producer(broker, 'p1')
    const second = producer(broker, 'p2')

    broker.onFrame(first, {
      type: 'log',
      event: line('rdoc1-1', 'popup says hi')
    })

    broker.onFrame(second, {
      type: 'log',
      event: line('rdoc1-1', 'popup says hi')
    })

    broker.onFrame(first, {
      type: 'log',
      event: line('rdoc1-2', 'popup says hi')
    })

    expect(ring.snapshot().map((event) => event.id)).toEqual([
      'rdoc1-1',
      'rdoc1-2'
    ])
  })
})

describe('BridgeBroker, two backgrounds of one extension', () => {
  it('restarts the extension once and says so when both stay connected', () => {
    const said: boolean[] = []
    const {broker, timers} = makeBroker({
      onDuplicateBackground: (restarted: boolean) => said.push(restarted)
    })
    const first = producer(broker, 'p1')
    const second = producer(broker, 'p2')

    expect(timers).toHaveLength(1)
    expect(reloads(second)).toEqual([])

    timers[0].fn()

    expect(reloads(first)).toEqual([])
    expect(reloads(second)).toMatchObject([
      {type: 'reload', reloadType: 'full'}
    ])

    expect(said).toEqual([true])

    // The restarted extension brings one worker back. A later pair in the
    // same session is left alone, so the session can never loop on restarts.
    const third = producer(broker, 'p3')
    for (const timer of timers.slice(1)) timer.fn()

    expect(reloads(third)).toEqual([])
    expect(said).toEqual([true])
  })

  it('leaves a handover alone, where the old worker is gone within the wait', () => {
    const said: boolean[] = []
    const {broker, timers} = makeBroker({
      onDuplicateBackground: (restarted: boolean) => said.push(restarted)
    })
    const old = producer(broker, 'p1')
    const next = producer(broker, 'p2')

    broker.onClose(old)
    timers[0].fn()

    expect(reloads(next)).toEqual([])
    expect(said).toEqual([])
  })

  it('leaves the incognito half of a split extension alone', () => {
    const {broker, timers} = makeBroker()

    producer(broker, 'p1')
    producer(broker, 'p2', {incognito: true})

    expect(timers).toEqual([])
  })

  it('leaves a single background alone', () => {
    const {broker, timers} = makeBroker()

    producer(broker, 'p1')

    expect(timers).toEqual([])
  })
})
