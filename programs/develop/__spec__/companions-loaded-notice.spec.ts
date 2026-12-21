import * as fs from 'node:fs'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {extensionPreview} from '../command-preview'
import {resolveCompanionExtensionDirs} from '../lib/companion-extensions/resolve-dirs'
import {companionsLoadedNotice} from '../lib/extensions-to-load'
import {BuildEmitter, type RunnerPlugin} from '../plugin-browsers'
import webpackConfig from '../rspack-config'
import {writeProjectFiles} from './helpers/extension-project'
import {trackTempFolders} from './helpers/temp-folders'

// Nothing in a manifest names the extensions/ folder, so a session that
// loads an extension from it says so, and a project can turn the folder off.
const tempFolder = trackTempFolders()
const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

const MANIFEST = {manifest_version: 3, name: 'own', version: '1.0.0'}
const OFF_HINT = 'Set extensions: [] in extension.config.js to load none.'

afterEach(() => {
  vi.restoreAllMocks()
})

function project(layout: Record<string, unknown> = {}) {
  const root = fs.realpathSync(tempFolder('extjs-companion-notice-'))

  writeProjectFiles(root, {
    'package.json': {private: true, name: 'own', version: '0.0.0'},
    'manifest.json': MANIFEST,
    'dist/chromium/manifest.json': MANIFEST,
    ...layout
  } as never)

  return root
}

const companion = (name: string) => ({
  [`extensions/${name}/manifest.json`]: {
    manifest_version: 3,
    name,
    version: '1.0.0'
  }
})

function noticesIn(calls: unknown[][]): string[] {
  return calls
    .map((call) => stripAnsi(String(call[0])))
    .filter((text) => /companion extensions? beside yours/.test(text))
}

describe('the line a session says about the companions it loads', () => {
  const notice = (root: string, config?: unknown, browser = 'chrome') =>
    companionsLoadedNotice({
      projectRoot: root,
      browser,
      companionDirs: resolveCompanionExtensionDirs({
        projectRoot: root,
        config: (config ?? {dir: './extensions'}) as never
      }),
      userExtensionOutputPath: path.join(root, 'dist', 'chromium'),
      config: config ?? {dir: './extensions'}
    })

  it('names the folder and the setting that loads none, in one line', () => {
    const root = project(companion('organize'))
    const line = stripAnsi(notice(root) ?? '')

    expect(line.split('\n')).toHaveLength(1)
    expect(line).toMatch(
      /Loading 1 companion extension beside yours: extensions\/organize\. Set extensions: \[\] in extension\.config\.js to load none\.$/
    )
  })

  it('names every folder when there are several', () => {
    const root = project({...companion('organize'), ...companion('second')})

    expect(stripAnsi(notice(root) ?? '')).toMatch(
      /Loading 2 companion extensions beside yours: extensions\/organize, extensions\/second\. /
    )
  })

  it('says nothing for a project with no companion', () => {
    expect(notice(project())).toBeUndefined()
  })

  it.each([
    'chrome',
    'edge',
    'firefox'
  ])('says the same line on %s', (browser) => {
    const root = project(companion('organize'))

    expect(stripAnsi(notice(root, undefined, browser) ?? '')).toContain(
      `extensions/organize. ${OFF_HINT}`
    )
  })

  // Safari is handed the packaged project and nothing beside it.
  it('says nothing on Safari, which loads no companion', () => {
    const root = project(companion('organize'))

    expect(notice(root, undefined, 'safari')).toBeUndefined()
  })

  it('says nothing for an extensions folder that holds no extension', () => {
    expect(notice(project({'extensions/notes.txt': 'none'}))).toBeUndefined()
  })

  it('says nothing about the built-in companions', () => {
    const root = project()

    expect(
      companionsLoadedNotice({
        projectRoot: root,
        browser: 'chrome',
        companionDirs: [
          path.join(root, 'extensions', 'extension-js-devtools', 'chrome'),
          path.join(root, 'extensions', 'extension-js-theme', 'chrome')
        ],
        userExtensionOutputPath: path.join(root, 'dist', 'chromium')
      })
    ).toBeUndefined()
  })

  it('says nothing about the project output listed as a companion', () => {
    const root = project()
    const output = path.join(root, 'dist', 'chromium')

    expect(
      companionsLoadedNotice({
        projectRoot: root,
        browser: 'chrome',
        companionDirs: [output],
        userExtensionOutputPath: output
      })
    ).toBeUndefined()
  })

  it('points at the extensions option for a companion a layer names', () => {
    const root = project(companion('organize'))
    const line = stripAnsi(notice(root, ['./extensions/organize']) ?? '')

    expect(line).toMatch(
      /Loading 1 companion extension beside yours: extensions\/organize\. Remove an entry from the extensions option to stop loading it\.$/
    )

    expect(line).not.toContain(OFF_HINT)
  })
})

describe('extensions: [] turns the special folder off', () => {
  it('scans nothing, so no companion is found', () => {
    const root = project(companion('organize'))

    expect(
      resolveCompanionExtensionDirs({projectRoot: root, config: []})
    ).toEqual([])
  })
})

describe('a dev session that opens a browser', () => {
  const idleBrowsersPlugin = (): RunnerPlugin => ({
    apply() {},
    extensionsToLoad: [],
    emitter: new BuildEmitter()
  })

  const session = (root: string, options: Record<string, unknown>) =>
    webpackConfig(
      {
        manifestPath: path.join(root, 'manifest.json'),
        packageJsonPath: path.join(root, 'package.json')
      },
      {
        browser: 'chrome',
        mode: 'development',
        output: {clean: false, path: path.join(root, 'dist', 'chrome')},
        ...options
      } as never
    )

  it('says the line once, however often the session restarts', () => {
    const root = project(companion('organize'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const browsersPlugin = idleBrowsersPlugin()

    session(root, {extensions: {dir: './extensions'}, browsersPlugin})
    session(root, {extensions: {dir: './extensions'}, browsersPlugin})

    expect(browsersPlugin.extensionsToLoad).toContain(
      path.join(root, 'extensions', 'organize')
    )

    expect(noticesIn(log.mock.calls)).toHaveLength(1)
    expect(noticesIn(log.mock.calls)[0]).toContain(
      `extensions/organize. ${OFF_HINT}`
    )
  })

  it('says nothing when no browser opens', () => {
    const root = project(companion('organize'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    session(root, {extensions: {dir: './extensions'}, noBrowser: true})

    expect(noticesIn(log.mock.calls)).toEqual([])
  })

  it('says nothing for a project with no companion', () => {
    const root = project()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})

    session(root, {
      extensions: {dir: './extensions'},
      browsersPlugin: idleBrowsersPlugin()
    })

    expect(noticesIn(log.mock.calls)).toEqual([])
  })

  it('loads no companion and says nothing under extensions: []', () => {
    const root = project(companion('organize'))
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const browsersPlugin = idleBrowsersPlugin()

    session(root, {extensions: [], browsersPlugin})

    expect(
      browsersPlugin.extensionsToLoad.filter((dir) =>
        dir.startsWith(path.join(root, 'extensions'))
      )
    ).toEqual([])

    expect(noticesIn(log.mock.calls)).toEqual([])
  })
})

describe('a preview that opens a browser', () => {
  const launched = async (root: string) => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    const launcher = vi.fn(async (_options: {extensionsToLoad: string[]}) => {})

    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)

    await extensionPreview(root, {browser: 'chromium'}, launcher as never)

    return {
      loaded: launcher.mock.calls[0][0].extensionsToLoad,
      notices: noticesIn(log.mock.calls)
    }
  }

  it('says which folder it loads beside the build', async () => {
    const root = project(companion('organize'))
    const {loaded, notices} = await launched(root)

    expect(loaded).toContain(path.join(root, 'extensions', 'organize'))
    expect(notices).toHaveLength(1)
    expect(notices[0]).toContain(`extensions/organize. ${OFF_HINT}`)
  })

  it('says nothing for a project with no companion', async () => {
    const {notices} = await launched(project())

    expect(notices).toEqual([])
  })

  it('leaves the folder alone when extension.config.js sets extensions: []', async () => {
    const root = project({
      ...companion('organize'),
      'extension.config.js': 'module.exports = {extensions: []}\n'
    })
    const {loaded, notices} = await launched(root)

    expect(
      loaded.filter((dir: string) =>
        dir.startsWith(path.join(root, 'extensions'))
      )
    ).toEqual([])

    expect(loaded[loaded.length - 1]).toBe(path.join(root, 'dist', 'chromium'))
    expect(notices).toEqual([])
  })
})
