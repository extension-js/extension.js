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
  await import('../../run-firefox/firefox-launch/wsl-support')

const getSpawnMock = async () => {
  const mod = await import('node:child_process')

  return mod.spawn as unknown as ReturnType<typeof vi.fn>
}

const createChild = () => {
  return Object.assign(new EventEmitter(), {stdout: null, stderr: null})
}

describe('firefox wsl-support', () => {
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
    const input = '"C:\\Program Files\\Mozilla Firefox\\firefox.exe"'
    expect(mod.normalizeBinaryPathForWsl(input)).toBe(
      '/mnt/c/Program Files/Mozilla Firefox/firefox.exe'
    )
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

  it('resolveWslLinuxBinary returns Linux Firefox on WSL+GUI', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    process.env.DISPLAY = ':0'
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation((p) => p === '/usr/bin/firefox')
    expect(mod.resolveWslLinuxBinary()).toBe('/usr/bin/firefox')
  })

  it('resolveWslLinuxBinary finds Linux Firefox with no display', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    delete process.env.DISPLAY
    delete process.env.WAYLAND_DISPLAY
    const fs = await import('node:fs')
    const existsSync = fs.existsSync as unknown as ReturnType<typeof vi.fn>
    existsSync.mockImplementation((p) => p === '/usr/bin/firefox')
    expect(mod.resolveWslLinuxBinary()).toBe('/usr/bin/firefox')
  })

  it('does not retry a failed spawn with another binary on WSL', async () => {
    const mod = await loadModule()
    process.env.WSL_DISTRO_NAME = 'Ubuntu'
    const spawnMock = await getSpawnMock()
    const child = createChild()
    spawnMock.mockReturnValueOnce(child)

    const promise = mod.spawnFirefoxProcess({
      binary: '/usr/bin/firefox',
      args: [],
      stdio: 'ignore'
    })

    setImmediate(() => child.emit('error', new Error('spawn failed')))

    await expect(promise).rejects.toThrow('spawn failed')
    expect(spawnMock).toHaveBeenCalledTimes(1)
  })
})
