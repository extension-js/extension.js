import {EventEmitter} from 'node:events'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

vi.mock('child_process', () => ({spawn: vi.fn()}))
vi.mock('fs', () => ({existsSync: vi.fn()}))

const prevEnv = {...process.env}
const prevPlatform = process.platform

const setPlatform = (value: NodeJS.Platform) => {
  Object.defineProperty(process, 'platform', {
    value,
    configurable: true
  })
}

const loadModule = async () =>
  await import('../../run-chromium/chromium-launch/wsl-support')

const getSpawnMock = async () => {
  const mod = await import('node:child_process')

  return mod.spawn as unknown as ReturnType<typeof vi.fn>
}

const createChild = () => {
  return Object.assign(new EventEmitter(), {stdout: null, stderr: null})
}

describe('chromium wsl-support', () => {
  beforeEach(() => {
    process.env = {...prevEnv}
    setPlatform('linux')
    vi.restoreAllMocks()
  })

  afterEach(() => {
    process.env = {...prevEnv}
    setPlatform(prevPlatform)
  })

  it('detects WSL environment', async () => {
    const mod = await loadModule()
    delete process.env.WSL_DISTRO_NAME
    delete process.env.WSL_INTEROP
    delete process.env.WSLENV
    expect(mod.isWslEnv()).toBe(false)
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    expect(mod.isWslEnv()).toBe(true)
  })

  it('does not treat native Windows as WSL when only WSLENV exists', async () => {
    const mod = await loadModule()
    setPlatform('win32')
    process.env.WSLENV = 'FOO/p'
    delete process.env.WSL_DISTRO_NAME
    delete process.env.WSL_INTEROP
    expect(mod.isWslEnv()).toBe(false)
  })

  it('normalizes Windows paths when running on WSL', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    const input = '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"'
    expect(mod.normalizeBinaryPathForWsl(input)).toBe(
      '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'
    )
  })

  // A Windows browser would start and never see the debugging pipe, so a
  // failed spawn is the answer and nothing else is tried.
  it('does not retry a failed spawn with a Windows browser on WSL', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation(
      (p) => p === '/mnt/c/Program Files/Google/Chrome/Application/chrome.exe'
    )

    const spawnMock = await getSpawnMock()
    const child = createChild()
    spawnMock.mockReturnValueOnce(child)

    const promise = mod.spawnChromiumProcess({
      binary: '/usr/bin/google-chrome',
      launchArgs: [],
      stdio: 'ignore'
    })

    setImmediate(() => child.emit('error', new Error('spawn failed')))

    await expect(promise).rejects.toThrow('spawn failed')
    expect(spawnMock).toHaveBeenCalledTimes(1)
    expect(mod).not.toHaveProperty('resolveWslWindowsBinary')
  })

  // Node has no `group` spawn option, so passing one only reads as a setting.
  it('passes spawn only options Node knows on Linux', async () => {
    const mod = await loadModule()
    const spawnMock = await getSpawnMock()
    const child = createChild()
    spawnMock.mockReturnValueOnce(child)

    const promise = mod.spawnChromiumProcess({
      binary: '/usr/bin/google-chrome',
      launchArgs: [],
      stdio: 'ignore'
    })

    setImmediate(() => child.emit('spawn'))
    await promise

    expect(Object.keys(spawnMock.mock.calls[0]?.[2] ?? {}).sort()).toEqual([
      'detached',
      'stdio'
    ])
  })

  it('spawns without shell mode on native Windows', async () => {
    const mod = await loadModule()
    setPlatform('win32')
    const spawnMock = await getSpawnMock()
    const child = createChild()
    spawnMock.mockReturnValueOnce(child)

    const promise = mod.spawnChromiumProcess({
      binary: 'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
      launchArgs: ['--remote-debugging-port=9222'],
      stdio: 'ignore'
    })

    setImmediate(() => child.emit('spawn'))
    await promise

    const spawnOptions = spawnMock.mock.calls[0]?.[2]
    expect(spawnOptions).toMatchObject({
      detached: false
    })

    expect(spawnOptions).not.toHaveProperty('shell')
  })

  it('hasGuiDisplay reads DISPLAY / WAYLAND_DISPLAY', async () => {
    const mod = await loadModule()
    delete process.env.DISPLAY
    delete process.env.WAYLAND_DISPLAY
    expect(mod.hasGuiDisplay()).toBe(false)
    process.env.DISPLAY = ':0'
    expect(mod.hasGuiDisplay()).toBe(true)
    delete process.env.DISPLAY
    process.env.WAYLAND_DISPLAY = 'wayland-0'
    expect(mod.hasGuiDisplay()).toBe(true)
  })

  it('resolveWslLinuxBinary returns the real Chrome binary on WSL+GUI', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    process.env.DISPLAY = ':0'
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation((p) => p === '/opt/google/chrome/chrome')
    expect(mod.resolveWslLinuxBinary('chrome')).toBe(
      '/opt/google/chrome/chrome'
    )
  })

  // A headless launch needs no display, and without this answer the launch
  // went to a Windows browser it could not control.
  it('resolveWslLinuxBinary finds the Linux browser with no display', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    delete process.env.DISPLAY
    delete process.env.WAYLAND_DISPLAY
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation((p) => p === '/opt/microsoft/msedge/msedge')
    expect(mod.resolveWslLinuxBinary('edge')).toBe(
      '/opt/microsoft/msedge/msedge'
    )
  })

  it('resolveWslLinuxBinary is null outside WSL', async () => {
    const mod = await loadModule()
    delete process.env.WSL_DISTRO_NAME
    delete process.env.WSL_INTEROP
    delete process.env.WSLENV
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation(() => true)
    expect(mod.resolveWslLinuxBinary('chrome')).toBeNull()
  })

  it('preferRealChromeBinary swaps wrapper for real binary on WSL+GUI', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    process.env.DISPLAY = ':0'
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation((p) => p === '/opt/google/chrome/chrome')
    expect(mod.preferRealChromeBinary('/usr/bin/google-chrome')).toBe(
      '/opt/google/chrome/chrome'
    )
  })

  it('preferRealChromeBinary is a no-op without WSL+GUI', async () => {
    const mod = await loadModule()
    delete process.env.WSL_DISTRO_NAME
    delete process.env.WSL_INTEROP
    delete process.env.WSLENV
    delete process.env.DISPLAY
    delete process.env.WAYLAND_DISPLAY
    expect(mod.preferRealChromeBinary('/usr/bin/google-chrome')).toBe(
      '/usr/bin/google-chrome'
    )
  })

  it('spawns without shell mode on non-Windows', async () => {
    const mod = await loadModule()
    setPlatform('linux')
    const spawnMock = await getSpawnMock()
    const child = createChild()
    spawnMock.mockReturnValueOnce(child)

    const promise = mod.spawnChromiumProcess({
      binary: '/usr/bin/google-chrome',
      launchArgs: ['--remote-debugging-port=9222'],
      stdio: 'ignore'
    })

    setImmediate(() => child.emit('spawn'))
    await promise

    const spawnOptions = spawnMock.mock.calls[0]?.[2]
    expect(spawnOptions).toMatchObject({
      detached: false
    })

    expect(spawnOptions).not.toHaveProperty('shell')
  })
})
