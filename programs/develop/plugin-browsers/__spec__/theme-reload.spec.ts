import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, expect, it, vi} from 'vitest'
import {
  fakeCompilation,
  fakeCompiler
} from '../../__spec__/helpers/fake-compiler'
import {quietBroker} from '../../__spec__/helpers/quiet-broker'
import {BrowsersPlugin} from '../index'

let project = ''

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(project, {recursive: true, force: true})
})

// The launch loads the first build, so only a save after it asks again.
it('asks the launched browser for the theme once per save', async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {})
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-theme-session-'))
  const output = path.join(project, 'dist', 'chrome')
  const manifest = {
    manifest_version: 3,
    name: 'Theme',
    version: '1.0.0',
    theme: {colors: {frame: [1, 2, 3]}}
  }
  fs.mkdirSync(output, {recursive: true})
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest))

  const loadThemeAgain = vi.fn(async () => ({status: 'loaded' as const}))
  const noteReloadApplied = vi.fn()
  const plugin = new BrowsersPlugin({
    launcher: async () => ({
      enableUnifiedLogging: async () => {},
      loadThemeAgain
    }),
    browserOptions: {browser: 'chrome'}
  })
  plugin.setReloadBroker(quietBroker({noteReloadApplied}))

  const fake = fakeCompiler({owner: BrowsersPlugin.name, context: project})
  plugin.apply(fake.compiler)

  const compile = async (files: string[]) => {
    fake.watchRun(files)
    await fake.done(fakeCompilation({context: project, output, manifest}))
  }

  await compile([])
  expect(loadThemeAgain).not.toHaveBeenCalled()

  await compile([path.join(project, 'manifest.json')])
  expect(loadThemeAgain).toHaveBeenCalledTimes(1)
  expect(noteReloadApplied).toHaveBeenCalledTimes(1)
})
