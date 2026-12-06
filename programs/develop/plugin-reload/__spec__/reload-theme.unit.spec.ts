import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import type {Compilation} from '@rspack/core'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {quietBroker} from '../../__spec__/helpers/quiet-broker'
import type {ReloadInstruction} from '../classify-reload'
import {createReloadSession} from '../reload-session'
import type {LoadThemeAgain} from '../reload-theme'

const THEME = {
  manifest_version: 3,
  name: 'Theme',
  version: '1.0.0',
  theme: {colors: {frame: [1, 2, 3]}}
}
const EDIT: ReloadInstruction = {
  type: 'full',
  label: 'extension (manifest.json)',
  changedAssets: ['manifest.json']
}

let output: string
let printed: string[]

beforeEach(() => {
  output = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-theme-reload-'))
  printed = []

  for (const method of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation((...parts: unknown[]) => {
      printed.push(parts.join(' '))
    })
  }
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  fs.rmSync(output, {recursive: true, force: true})
})

async function save(manifest: object, loadThemeAgain?: LoadThemeAgain) {
  fs.writeFileSync(path.join(output, 'manifest.json'), JSON.stringify(manifest))

  const broker = quietBroker({
    broadcastReload: vi.fn(() => 0),
    noteReloadApplied: vi.fn(),
    undeliveredReloadWarning: () => 'SW not attached'
  })
  const session = createReloadSession({browser: 'chrome', loadThemeAgain})
  session.connect(broker)

  const delivered = await session.deliver(EDIT, {
    options: {output: {path: output}}
  } as unknown as Compilation)

  return {broker, delivered, text: printed.join('\n')}
}

// A theme has no service worker, so a reload sent over the bridge reached
// nobody and the browser kept the old colors.
describe('a saved theme edit', () => {
  it('has the browser load the theme again and says it applied', async () => {
    const load = vi.fn(async () => ({status: 'loaded' as const}))
    const {broker, delivered, text} = await save(THEME, load)

    expect(delivered).toBe(true)
    expect(load).toHaveBeenCalledTimes(1)
    expect(broker.broadcastReload).not.toHaveBeenCalled()
    expect(broker.noteReloadApplied).toHaveBeenCalledWith('full', EDIT.label)
    expect(text).toContain('Applied the theme with the new manifest.json.')
    expect(text).not.toContain('SW not attached')
  })

  it('gives the reason of a browser that refuses it', async () => {
    const {broker, delivered, text} = await save(THEME, async () => ({
      status: 'refused',
      reason: 'requires version 999'
    }))

    expect(delivered).toBe(false)
    expect(broker.noteReloadApplied).not.toHaveBeenCalled()
    expect(text).toContain('refused the theme')
    expect(text).toContain('requires version 999')
  })

  it('never claims an edit a closed browser did not take', async () => {
    const {broker, delivered, text} = await save(THEME, async () => {
      throw new Error('pipe closed')
    })

    expect(delivered).toBe(false)
    expect(broker.noteReloadApplied).not.toHaveBeenCalled()
    expect(text).toContain('did not load the theme again')
  })

  it('says what to do when the session opened no browser', async () => {
    const {text} = await save(THEME)

    expect(text).toContain('Reload the theme from the extensions page')
    expect(text).not.toContain('SW not attached')
  })

  it('loads nothing with reload off', async () => {
    vi.stubEnv('EXTENSION_NO_RELOAD', 'true')
    const load = vi.fn(async () => ({status: 'loaded' as const}))
    const {text} = await save(THEME, load)

    expect(load).not.toHaveBeenCalled()
    expect(text).toBe('')
  })

  it('leaves an extension on the bridge', async () => {
    const load = vi.fn(async () => ({status: 'loaded' as const}))
    const {broker} = await save(
      {manifest_version: 3, name: 'Extension', version: '1.0.0'},
      load
    )

    expect(load).not.toHaveBeenCalled()
    expect(broker.broadcastReload).toHaveBeenCalledTimes(1)
  })
})
