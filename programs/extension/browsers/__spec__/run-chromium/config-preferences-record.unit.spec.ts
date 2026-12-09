import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {ConfigPreferencesRecord} from '../../browsers-lib/config-preferences'
import {browserConfig} from '../../run-chromium/chromium-launch/browser-config'

describe('what a Chromium launch says about the config preferences', () => {
  let scratch: string
  let lines: string[]

  beforeEach(() => {
    scratch = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-config-prefs-'))
    )

    lines = []

    vi.spyOn(console, 'log').mockImplementation((line) => {
      lines.push(String(line))
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    fs.rmSync(scratch, {recursive: true, force: true})
  })

  function launch(profile: string, preferences?: Record<string, unknown>) {
    const project = path.join(scratch, 'project')
    const records: ConfigPreferencesRecord[] = []
    fs.mkdirSync(project, {recursive: true})

    browserConfig(
      {
        options: {
          context: project,
          output: {path: path.join(project, 'dist', 'chrome')}
        }
      } as never,
      {browser: 'chrome', extension: [], profile, preferences} as never,
      {onConfigPreferences: (record) => records.push(record)}
    )

    return records
  }

  const PREFERENCES = {
    intl: {accept_languages: 'pt-BR'},
    session: {restore_on_startup: 1}
  }
  const NAMES = ['intl.accept_languages', 'session.restore_on_startup']
  const FILE = 'Default/Preferences'

  it('reports them written to a new profile', () => {
    const profile = path.join(scratch, 'new')

    expect(launch(profile, PREFERENCES)).toEqual([
      {names: NAMES, result: 'written', file: FILE}
    ])

    const written = JSON.parse(
      fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')
    )
    expect(written.intl.accept_languages).toBe('pt-BR')
    expect(lines.join('\n')).not.toContain('extension.config.js')
  })

  it('reports them already set on a second launch of the same profile, with no warning', () => {
    const profile = path.join(scratch, 'kept')
    launch(profile, PREFERENCES)

    expect(launch(profile, PREFERENCES)).toEqual([
      {names: NAMES, result: 'already-set', file: FILE}
    ])

    expect(lines.join('\n')).not.toContain('extension.config.js')
  })

  it('reports them skipped, with one warning, on a profile that holds other values', () => {
    const profile = path.join(scratch, 'own')
    fs.mkdirSync(path.join(profile, 'Default'), {recursive: true})
    fs.writeFileSync(
      path.join(profile, 'Default', 'Preferences'),
      JSON.stringify({intl: {accept_languages: 'en-US'}})
    )

    expect(launch(profile, PREFERENCES)).toEqual([
      {names: NAMES, result: 'skipped-existing-profile', file: FILE}
    ])

    const warnings = lines.filter((line) => line.includes('were not applied'))

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain(NAMES.join(', '))
    expect(
      JSON.parse(
        fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8')
      )
    ).toEqual({intl: {accept_languages: 'en-US'}})
  })

  it('reports a failed write with its error', () => {
    const profile = path.join(scratch, 'blocked')
    fs.mkdirSync(profile, {recursive: true})
    // A file where the Default folder goes makes the write fail.
    fs.writeFileSync(path.join(profile, 'Default'), '')

    const [record] = launch(profile, PREFERENCES)

    expect(record).toMatchObject({
      names: NAMES,
      result: 'write-failed',
      file: FILE
    })

    expect(String(record.error)).not.toBe('')
    expect(lines.join('\n')).toContain('did not reach the browser profile')
  })

  it('reports nothing when the config sets no preference', () => {
    expect(launch(path.join(scratch, 'plain'))).toEqual([])
    expect(launch(path.join(scratch, 'plain'))).toEqual([])
  })
})
