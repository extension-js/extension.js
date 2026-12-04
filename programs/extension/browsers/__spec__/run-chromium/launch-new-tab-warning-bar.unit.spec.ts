import {describe, expect, it} from 'vitest'
import {CDPExtensionController} from '../../run-chromium/cdp/cdp-extension-controller'
import {controllerInternals} from '../cdp-controller-fakes'

function controllerWithTargets(
  targets: unknown[],
  freshTab: {targetId?: string} = {targetId: 'fresh'}
) {
  const calls: string[] = []
  const controller = new CDPExtensionController({
    outPath: '/project/dist/chrome',
    browser: 'chrome',
    cdpPort: 9222
  })

  controllerInternals(controller).cdp = {
    getTargets: async () => targets,
    sendCommand: async (
      method: string,
      params: {targetId?: string; url?: string}
    ) => {
      if (method === 'Target.createTarget') {
        calls.push(`create ${params.url}`)

        return freshTab
      }

      if (method === 'Target.closeTarget') {
        calls.push(`close ${params.targetId}`)
      }

      if (method === 'Target.activateTarget') {
        calls.push(`activate ${params.targetId}`)
      }

      return {}
    }
  }

  return {controller, calls}
}

describe('the new tab a browser launched with', () => {
  it('gives way to a fresh new tab, opened before the launch tab closes', async () => {
    const {controller, calls} = controllerWithTargets([
      {type: 'page', targetId: 'launch', url: 'chrome://newtab/'},
      {type: 'service_worker', targetId: 'sw', url: 'chrome-extension://a/'}
    ])

    expect(await controller.replaceLaunchNewTab()).toBe('replaced')
    expect(calls).toEqual([
      'create chrome://newtab/',
      'close launch',
      'activate fresh'
    ])
  })

  it('also names the new tab page by its own address', async () => {
    const {controller, calls} = controllerWithTargets([
      {type: 'page', targetId: 'launch', url: 'chrome://new-tab-page/'}
    ])

    expect(await controller.replaceLaunchNewTab()).toBe('replaced')
    expect(calls).toContain('close launch')
  })

  it('leaves every other page where it is', async () => {
    const {controller, calls} = controllerWithTargets([
      {type: 'page', targetId: 'site', url: 'https://example.com/'},
      {type: 'page', targetId: 'blank', url: 'about:blank'},
      {type: 'page', targetId: 'list', url: 'chrome://extensions/'}
    ])

    expect(await controller.replaceLaunchNewTab()).toBe('kept')
    expect(calls).toEqual([])
  })

  it('keeps the launch tab when the browser opens no replacement', async () => {
    const {controller, calls} = controllerWithTargets(
      [{type: 'page', targetId: 'launch', url: 'chrome://newtab/'}],
      {}
    )

    expect(await controller.replaceLaunchNewTab()).toBe('kept')
    expect(calls).toEqual(['create chrome://newtab/'])
  })

  it('answers unavailable before the debugger is connected', async () => {
    const controller = new CDPExtensionController({
      outPath: '/project/dist/chrome',
      browser: 'chrome',
      cdpPort: 9222
    })

    expect(await controller.replaceLaunchNewTab()).toBe('unavailable')
  })
})
