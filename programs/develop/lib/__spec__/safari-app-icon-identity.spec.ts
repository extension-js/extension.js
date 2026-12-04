import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {resolveSafariIdentity} from '../safari-identity'

let project: string

beforeEach(() => {
  project = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-safari-identity-'))
  fs.mkdirSync(path.join(project, 'store'), {recursive: true})
  fs.writeFileSync(path.join(project, 'store', 'app-icon.png'), 'png')
})

afterEach(() => {
  fs.rmSync(project, {recursive: true, force: true})
})

describe('the Safari appIcon option', () => {
  it('reads a relative path from the project, not the working directory', () => {
    const identity = resolveSafariIdentity(
      {appIcon: 'store/app-icon.png'},
      project
    )

    expect(identity.appIcon).toBe(path.join(project, 'store', 'app-icon.png'))
  })

  it('refuses a path that names no file before anything builds', () => {
    expect(() =>
      resolveSafariIdentity({appIcon: 'store/missing.png'}, project)
    ).toThrow(path.join(project, 'store', 'missing.png'))
  })

  it('codes both refusals as an option the caller got wrong', () => {
    for (const merged of [
      {appIcon: 'store/missing.png'},
      {bundleId: 'com..example'}
    ]) {
      let thrown: {code?: string} | undefined

      try {
        resolveSafariIdentity(merged, project)
      } catch (error) {
        thrown = error as {code?: string}
      }

      expect(thrown?.code).toBe('E_INVALID_OPTION')
    }
  })

  it('stays unset when the option is not given', () => {
    expect(resolveSafariIdentity({}, project).appIcon).toBeUndefined()
  })
})

describe('the Safari store fields', () => {
  it('passes a category, a compliance answer and a build number through', () => {
    const identity = resolveSafariIdentity(
      {
        appCategory: ' public.app-category.productivity ',
        usesNonExemptEncryption: false,
        buildNumber: 42
      },
      project
    )

    expect(identity.appCategory).toBe('public.app-category.productivity')
    expect(identity.usesNonExemptEncryption).toBe(false)
    expect(identity.buildNumber).toBe('42')
  })

  it('stays unset when the options are not given', () => {
    const identity = resolveSafariIdentity({}, project)

    expect(identity.appCategory).toBeUndefined()
    expect(identity.usesNonExemptEncryption).toBeUndefined()
    expect(identity.buildNumber).toBeUndefined()
  })

  it('refuses a category Apple would not read and a build number that is not numeric', () => {
    for (const [merged, said] of [
      [{appCategory: 'productivity'}, 'public.app-category.productivity'],
      [{appCategory: 'public.app-category.My Tools'}, 'app category'],
      [{appCategory: 'public.app-category.'}, 'app category'],
      [{buildNumber: 'seven'}, 'build number'],
      [{buildNumber: '1.0-beta'}, 'build number'],
      [{buildNumber: '1.2.3.4'}, 'build number']
    ] as const) {
      let thrown: {code?: string; message?: string} | undefined

      try {
        resolveSafariIdentity(merged, project)
      } catch (error) {
        thrown = error as {code?: string; message?: string}
      }

      expect(thrown?.code, JSON.stringify(merged)).toBe('E_INVALID_OPTION')
      expect(thrown?.message).toContain(said)
    }
  })
})
