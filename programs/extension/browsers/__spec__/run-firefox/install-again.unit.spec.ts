import {describe, expect, it, vi} from 'vitest'
import {RemoteFirefox} from '../../run-firefox/rdp/remote-firefox'

// The session after its first install: a live client and the folder it took.
function installedSession(request: (payload: unknown) => Promise<unknown>) {
  const remote = new RemoteFirefox({
    extension: '/dist/firefox',
    browser: 'firefox'
  } as ConstructorParameters<typeof RemoteFirefox>[0])

  Object.assign(remote, {
    client: {request},
    cachedAddonsActor: 'addons1',
    lastInstalledAddonPath: '/dist/firefox'
  })

  return remote
}

describe('installing a theme again in Firefox', () => {
  it('installs only the folder of the project', async () => {
    const request = vi.fn(async () => ({addon: {id: 'theme@temporary-addon'}}))

    expect(await installedSession(request).installAgain()).toEqual({
      status: 'loaded'
    })

    expect(request).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'addons1',
        type: 'installTemporaryAddon',
        addonPath: '/dist/firefox'
      })
    )
  })

  it("carries Gecko's reason when it refuses the theme", async () => {
    const remote = installedSession(() =>
      Promise.reject({error: 'Error', message: 'Extension is invalid'})
    )

    expect(await remote.installAgain()).toEqual({
      status: 'refused',
      reason: 'Extension is invalid'
    })
  })

  it('is unknown before anything was installed', async () => {
    const remote = new RemoteFirefox({
      extension: '/dist/firefox',
      browser: 'firefox'
    } as ConstructorParameters<typeof RemoteFirefox>[0])

    expect(await remote.installAgain()).toEqual({status: 'unknown'})
  })
})
