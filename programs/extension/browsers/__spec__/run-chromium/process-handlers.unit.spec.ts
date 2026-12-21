import type {ChildProcess} from 'node:child_process'
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi
} from 'vitest'

type Handler = (...args: unknown[]) => void

// A child with only the two members the teardown reads.
function fakeChild(killed: boolean) {
  return {killed, kill: vi.fn()} as unknown as ChildProcess & {kill: Mock}
}

// Windows asks taskkill to close the tree instead of signaling the child.
function expectAskedToStop(child: {kill: unknown}) {
  if (process.platform === 'win32') {
    expect(child.kill).not.toHaveBeenCalledWith('SIGTERM')
  } else {
    expect(child.kill).toHaveBeenCalledWith('SIGTERM')
  }
}

// The fakes carry no pid: on Windows the teardown hands it to taskkill,
// and a made-up number can name a real process.
describe('Chromium setupProcessSignalHandlers', () => {
  let originalProcessOn: typeof process.on
  let registeredHandlers: Map<string, Handler[]>

  beforeEach(async () => {
    registeredHandlers = new Map()
    originalProcessOn = process.on

    ;(process as {on: unknown}).on = vi.fn(
      (event: string, handler: Handler) => {
        const existing = registeredHandlers.get(event) || []
        existing.push(handler)
        registeredHandlers.set(event, existing)

        return process
      }
    )

    const mod = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )
    mod.__resetChromiumProcessHandlersForTest()
  })

  afterEach(() => {
    process.on = originalProcessOn
    vi.restoreAllMocks()
  })

  it('registers handlers for SIGINT, SIGTERM, SIGHUP, and exit', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn()

    setupProcessSignalHandlers('chrome', child, cleanupInstance)

    expect(registeredHandlers.has('SIGINT')).toBe(true)
    expect(registeredHandlers.has('SIGTERM')).toBe(true)
    expect(registeredHandlers.has('SIGHUP')).toBe(true)
    expect(registeredHandlers.has('exit')).toBe(true)
    expect(registeredHandlers.has('uncaughtException')).toBe(true)
    expect(registeredHandlers.has('unhandledRejection')).toBe(true)
  })

  it('kills the child process and calls cleanupInstance on signal', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn()

    setupProcessSignalHandlers('chrome', child, cleanupInstance)

    const sigintHandlers = registeredHandlers.get('SIGINT') || []
    for (const h of sigintHandlers) h()

    expectAskedToStop(child)
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
  })

  it('asks the child to stop the same way with no signal, through its own stop', async () => {
    const {setupProcessSignalHandlers, stopChromiumInstances} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn()

    setupProcessSignalHandlers('chrome', child, cleanupInstance)
    stopChromiumInstances()

    expectAskedToStop(child)
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
  })

  it('skips kill when child is already killed', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(true)
    const cleanupInstance = vi.fn()

    setupProcessSignalHandlers('chrome', child, cleanupInstance)

    const sigintHandlers = registeredHandlers.get('SIGINT') || []
    for (const h of sigintHandlers) h()

    expect(child.kill).not.toHaveBeenCalled()
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
  })

  // The process ends before the browser's close event runs, so the exit
  // slice is the only place a throwaway profile can still be reclaimed.
  it('force kills the browser and runs the exit cleanup when the process ends', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn()
    const cleanupOnExit = vi.fn()

    setupProcessSignalHandlers('chrome', child, cleanupInstance, cleanupOnExit)

    for (const h of registeredHandlers.get('SIGINT') || []) h()
    expect(cleanupOnExit).not.toHaveBeenCalled()

    for (const h of registeredHandlers.get('exit') || []) h()

    expect(child.kill).toHaveBeenCalledWith('SIGKILL')
    expect(cleanupOnExit).toHaveBeenCalledTimes(1)
  })

  it('skips the exit cleanup of an instance that was already disposed', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupOnExit = vi.fn()

    setupProcessSignalHandlers('chrome', child, vi.fn(), cleanupOnExit)()

    for (const h of registeredHandlers.get('exit') || []) h()

    expect(child.kill).not.toHaveBeenCalled()
    expect(cleanupOnExit).not.toHaveBeenCalled()
  })

  it('ignores ECONNRESET / EPIPE thrown during browser teardown', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn()
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    setupProcessSignalHandlers('chrome', child, cleanupInstance)

    const handlers = registeredHandlers.get('uncaughtException') || []
    expect(handlers).toHaveLength(1)

    for (const code of ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']) {
      const err: NodeJS.ErrnoException = new Error(`read ${code}`)
      err.code = code
      handlers[0](err)
    }

    expect(exitSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(cleanupInstance).not.toHaveBeenCalled()

    handlers[0](new Error('real failure'))
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('installs only one SIGINT listener even when setup is called twice', async () => {
    const {setupProcessSignalHandlers} = await import(
      '../../run-chromium/chromium-launch/process-handlers'
    )

    const child = fakeChild(false)

    const dispose1 = setupProcessSignalHandlers('chrome', child, vi.fn())
    const dispose2 = setupProcessSignalHandlers('chrome', child, vi.fn())

    const sigintHandlers = registeredHandlers.get('SIGINT') || []
    expect(sigintHandlers).toHaveLength(1)

    for (const h of sigintHandlers) h()

    dispose1()
    const survivorCleanup = vi.fn()
    setupProcessSignalHandlers('chrome', child, survivorCleanup)
    expect((registeredHandlers.get('SIGINT') || []).length).toBe(1)

    dispose2()
  })

  it('unregisters an instance via the returned disposer', async () => {
    const {setupProcessSignalHandlers, __activeChromiumInstanceCount} =
      await import('../../run-chromium/chromium-launch/process-handlers')

    const child = fakeChild(false)
    const base = __activeChromiumInstanceCount()

    const dispose = setupProcessSignalHandlers('chrome', child, vi.fn())
    expect(__activeChromiumInstanceCount()).toBe(base + 1)

    dispose()
    expect(__activeChromiumInstanceCount()).toBe(base)
  })
})

describe('Firefox setupFirefoxProcessHandlers', () => {
  let originalProcessOn: typeof process.on
  let registeredHandlers: Map<string, Handler[]>

  beforeEach(async () => {
    registeredHandlers = new Map()
    originalProcessOn = process.on
    ;(process as {on: unknown}).on = vi.fn(
      (event: string, handler: Handler) => {
        const existing = registeredHandlers.get(event) || []
        existing.push(handler)
        registeredHandlers.set(event, existing)

        return process
      }
    )

    const mod = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )
    mod.__resetFirefoxProcessHandlersForTest()
  })

  afterEach(() => {
    process.on = originalProcessOn
    vi.restoreAllMocks()
  })

  it('has isCleaningUp guard that prevents double cleanup', async () => {
    const {setupFirefoxProcessHandlers} = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn(async () => {})

    setupFirefoxProcessHandlers('firefox', () => child, cleanupInstance)

    const sigintHandlers = registeredHandlers.get('SIGINT') || []
    expect(sigintHandlers).toHaveLength(1)

    const handler = sigintHandlers[0]
    handler()
    handler()

    await new Promise((r) => setTimeout(r, 50))

    expect(cleanupInstance).toHaveBeenCalledTimes(1)
  })

  it('registers handlers for Firefox-specific signals including SIGBREAK and beforeExit', async () => {
    const {setupFirefoxProcessHandlers} = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn(async () => {})

    setupFirefoxProcessHandlers('firefox', () => child, cleanupInstance)

    expect(registeredHandlers.has('SIGINT')).toBe(true)
    expect(registeredHandlers.has('SIGTERM')).toBe(true)
    expect(registeredHandlers.has('SIGHUP')).toBe(true)
    expect(registeredHandlers.has('SIGBREAK')).toBe(true)
    expect(registeredHandlers.has('beforeExit')).toBe(true)
    expect(registeredHandlers.has('exit')).toBe(true)
  })

  it('uses childRef function to get current child process', async () => {
    const {setupFirefoxProcessHandlers} = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )

    const child = fakeChild(false)
    const childRef = vi.fn(() => child)
    const cleanupInstance = vi.fn(async () => {})

    setupFirefoxProcessHandlers('firefox', childRef, cleanupInstance)

    const sigintHandlers = registeredHandlers.get('SIGINT') || []
    sigintHandlers[0]()

    await new Promise((r) => setTimeout(r, 50))

    expect(childRef).toHaveBeenCalled()
    expectAskedToStop(child)
  })

  it('ignores ECONNRESET / EPIPE thrown during Firefox teardown', async () => {
    const {setupFirefoxProcessHandlers} = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )

    const child = fakeChild(false)
    const cleanupInstance = vi.fn(async () => {})
    const exitSpy = vi
      .spyOn(process, 'exit')
      .mockImplementation(() => undefined as never)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

    setupFirefoxProcessHandlers('firefox', () => child, cleanupInstance)

    const handlers = registeredHandlers.get('uncaughtException') || []
    expect(handlers).toHaveLength(1)

    for (const code of ['ECONNRESET', 'EPIPE', 'ECONNABORTED', 'ENOTCONN']) {
      const err: NodeJS.ErrnoException = new Error(`read ${code}`)
      err.code = code
      await handlers[0](err)
    }

    expect(exitSpy).not.toHaveBeenCalled()
    expect(errorSpy).not.toHaveBeenCalled()
    expect(cleanupInstance).not.toHaveBeenCalled()

    await handlers[0](new Error('real failure'))
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
    expect(exitSpy).toHaveBeenCalledWith(1)
  })

  it('handles null child ref gracefully', async () => {
    const {setupFirefoxProcessHandlers} = await import(
      '../../run-firefox/firefox-launch/process-handlers'
    )

    const cleanupInstance = vi.fn(async () => {})

    setupFirefoxProcessHandlers('firefox', () => null, cleanupInstance)

    const sigintHandlers = registeredHandlers.get('SIGINT') || []

    expect(() => sigintHandlers[0]()).not.toThrow()

    await new Promise((r) => setTimeout(r, 50))
    expect(cleanupInstance).toHaveBeenCalledTimes(1)
  })
})
