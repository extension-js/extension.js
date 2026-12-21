import * as path from 'node:path'
import {describe, expect, it, vi} from 'vitest'
import {manifestNotFoundMessageOnly} from '../messages'

const HOME = path.resolve(path.sep, 'Users', 'someone')
const PROJECT = path.join(HOME, 'browser-extensions', 'locale-probe')

vi.mock('node:os', async () => {
  const actual = await vi.importActual<typeof import('node:os')>('node:os')

  return {...actual, homedir: () => HOME}
})

const toPosix = (value: string) => value.split(path.sep).join('/')

describe('missing manifest error', () => {
  it('names the manifest relative to the project', () => {
    const message = manifestNotFoundMessageOnly(
      path.join(PROJECT, 'src', 'manifest.json'),
      PROJECT
    )

    expect(toPosix(message).split('\n')).toContain(
      'NOT FOUND src/manifest.json'
    )

    expect(message).not.toContain(HOME)
  })
})
