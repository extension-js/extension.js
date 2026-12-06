import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, describe, expect, it, vi} from 'vitest'
import {expectedChromiumExtensionId} from '../../browsers-lib/banner'
import {claimReadyPath} from '../../browsers-lib/ready-stamp'
import type {CDPClient} from '../../run-chromium/cdp/cdp-client'
import {uninstallStaleUnpackedLoads} from '../../run-chromium/cdp/cdp-extension-controller/ensure'
import {
  classifyExtensionOwnership,
  findStaleUnpackedExtensionIds,
  rememberDevOutput
} from '../../run-chromium/cdp/cdp-extension-controller/ownership'

const tempDirs: string[] = []

function makeProfile(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-ownership-profile-'))
  tempDirs.push(dir)

  return dir
}

function makeOutPath(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-ownership-out-'))
  tempDirs.push(dir)

  return dir
}

function writePreferences(
  profileDir: string,
  settings: Record<string, {path?: string; location?: number}>,
  {subdir}: {subdir?: string} = {}
): void {
  const target = subdir ? path.join(profileDir, subdir) : profileDir
  fs.mkdirSync(target, {recursive: true})
  fs.writeFileSync(
    path.join(target, 'Preferences'),
    JSON.stringify({extensions: {settings}}),
    'utf-8'
  )
}

// macOS and Windows write the records here, beside a Preferences file.
function writeSecurePreferences(
  profile: string,
  settings: Record<string, {path: string; location: number}>
) {
  const dir = path.join(profile, 'Default')
  fs.mkdirSync(dir, {recursive: true})
  fs.writeFileSync(path.join(dir, 'Preferences'), '{}')
  fs.writeFileSync(
    path.join(dir, 'Secure Preferences'),
    JSON.stringify({extensions: {settings}})
  )
}

afterEach(() => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, {recursive: true, force: true})
  }
})

describe('classifyExtensionOwnership, the one ownership decision', () => {
  it("returns 'mine' when Preferences maps the id to our outPath", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    writePreferences(profile, {'my-ext-id': {path: out}})

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe('mine')
  })

  it("returns 'mine' when Preferences lives under the Default subprofile", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    writePreferences(profile, {'my-ext-id': {path: out}}, {subdir: 'Default'})

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe('mine')
  })

  it("returns 'not_mine' when the id is recorded at a different path", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    const foreign = makeOutPath()
    writePreferences(profile, {'foreign-id': {path: foreign}})

    expect(classifyExtensionOwnership(profile, out, 'foreign-id')).toBe(
      'not_mine'
    )
  })

  it("returns 'unknown' when the profile has not written Preferences yet", () => {
    const profile = makeProfile()
    const out = makeOutPath()

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe(
      'unknown'
    )
  })

  it("returns 'unknown' when the id is absent from an existing Preferences", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    const foreign = makeOutPath()
    writePreferences(profile, {'some-other-id': {path: foreign}})

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe(
      'unknown'
    )
  })

  it("returns 'unknown' when Preferences cannot be read (malformed JSON)", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    fs.writeFileSync(
      path.join(profile, 'Preferences'),
      '{not valid json',
      'utf-8'
    )

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe(
      'unknown'
    )
  })

  it("returns 'unknown' when there is no profile path at all", () => {
    const out = makeOutPath()
    expect(classifyExtensionOwnership(undefined, out, 'my-ext-id')).toBe(
      'unknown'
    )
  })

  it("returns 'unknown' for an empty extension id", () => {
    const profile = makeProfile()
    const out = makeOutPath()
    writePreferences(profile, {'my-ext-id': {path: out}})

    expect(classifyExtensionOwnership(profile, out, '')).toBe('unknown')
  })

  it('normalizes stored vs out paths before comparing (trailing separator)', () => {
    const profile = makeProfile()
    const out = makeOutPath()
    writePreferences(profile, {'my-ext-id': {path: out + path.sep}})

    expect(classifyExtensionOwnership(profile, out, 'my-ext-id')).toBe('mine')
  })

  it('reads the records macOS and Windows keep in Secure Preferences', () => {
    const profile = makeProfile()
    const out = makeOutPath()
    writeSecurePreferences(profile, {
      mine: {path: out, location: 4},
      companion: {path: makeOutPath(), location: 8}
    })

    expect(classifyExtensionOwnership(profile, out, 'mine')).toBe('mine')
    expect(classifyExtensionOwnership(profile, out, 'companion')).toBe(
      'not_mine'
    )
  })

  it('knows the id the folder gives before the profile is written', () => {
    const out = makeOutPath()

    expect(
      classifyExtensionOwnership(
        makeProfile(),
        out,
        expectedChromiumExtensionId(out)
      )
    ).toBe('mine')
  })

  it('keeps a manifest key id the profile still records at an earlier folder', () => {
    const profile = makeProfile()
    const out = makeOutPath()
    fs.writeFileSync(
      path.join(out, 'manifest.json'),
      JSON.stringify({key: Buffer.from('one key').toString('base64')})
    )

    const sharedId = expectedChromiumExtensionId(out)
    writeSecurePreferences(profile, {
      [sharedId]: {path: makeOutPath(), location: 4}
    })

    expect(classifyExtensionOwnership(profile, out, sharedId)).toBe('mine')
  })
})

describe('findStaleUnpackedExtensionIds, other copies of the project', () => {
  const UNPACKED = 4
  const COMMAND_LINE = 8

  function makeProject() {
    const root = fs.realpathSync(
      fs.mkdtempSync(path.join(os.tmpdir(), 'ext-stale-proj-'))
    )
    tempDirs.push(root)

    const folder = (...parts: string[]) => {
      const dir = path.join(root, ...parts)
      fs.mkdirSync(dir, {recursive: true})

      return dir
    }

    const sessionRoot = folder('dist', 'extension-js')

    return {
      root,
      folder,
      readyPath: path.join(sessionRoot, 'chrome', 'ready.json'),
      dist: folder('dist', 'chrome'),
      controlled: folder('dist', 'extension-js', 'chrome', 'controlled'),
      profile: folder(
        'dist',
        'extension-js',
        'profiles',
        'chrome-profile',
        'dev'
      )
    }
  }

  it('names the dist copy when the run drives the controlled one', () => {
    const {dist, controlled, profile, readyPath} = makeProject()
    claimReadyPath(controlled, readyPath)
    writeSecurePreferences(profile, {
      driven: {path: controlled, location: UNPACKED},
      earlier: {path: dist, location: UNPACKED}
    })

    expect(
      findStaleUnpackedExtensionIds(profile, controlled, 'chrome')
    ).toEqual(['earlier'])
  })

  it('reads the records Linux keeps in Preferences', () => {
    const {dist, controlled, profile} = makeProject()
    writePreferences(
      profile,
      {earlier: {path: controlled, location: UNPACKED}},
      {subdir: 'Default'}
    )

    expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([
      'earlier'
    ])
  })

  it('leaves a command line record, which the browser does not start', () => {
    const {dist, controlled, profile} = makeProject()
    writeSecurePreferences(profile, {
      earlier: {path: controlled, location: COMMAND_LINE}
    })

    expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([])
  })

  it('leaves everything the user added, inside dist and the project too', () => {
    const {dist, folder, profile} = makeProject()
    const other = makeProject()
    writeSecurePreferences(profile, {
      byHand: {path: folder('tools', 'helper'), location: UNPACKED},
      byHandInDist: {path: folder('dist', 'helper'), location: UNPACKED},
      otherProject: {path: other.dist, location: UNPACKED},
      store: {path: 'store/1.0_0', location: 1},
      storeAbsolute: {
        path: path.join(profile, 'Default', 'Extensions', 'store', '1.0_0'),
        location: 1
      }
    })

    expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([])
  })

  it('leaves a profile the CLI does not manage', () => {
    const {dist, controlled, folder} = makeProject()
    const settings = {earlier: {path: controlled, location: UNPACKED}}

    for (const profile of [
      makeProfile(),
      folder('my-profile'),
      folder('dist', 'extension-js', 'profiles', 'chrome-profile', 'mine')
    ]) {
      writeSecurePreferences(profile, settings)
      expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([])
    }

    expect(findStaleUnpackedExtensionIds(undefined, dist, 'chrome')).toEqual([])
  })

  it('keeps the id a manifest key gives both copies', () => {
    const {dist, controlled, profile, readyPath} = makeProject()
    claimReadyPath(controlled, readyPath)
    fs.writeFileSync(
      path.join(controlled, 'manifest.json'),
      JSON.stringify({key: Buffer.from('one key').toString('base64')})
    )

    const sharedId = expectedChromiumExtensionId(controlled) as string
    expect(sharedId).toMatch(/^[a-p]{32}$/)
    writeSecurePreferences(profile, {
      [sharedId]: {path: dist, location: UNPACKED}
    })

    expect(
      findStaleUnpackedExtensionIds(profile, controlled, 'chrome')
    ).toEqual([])
  })

  it('names a dev --out-dir copy only once a dev run recorded it', () => {
    const {dist, folder, profile, readyPath} = makeProject()
    const out = folder('out', 'chrome')
    claimReadyPath(out, readyPath)
    writeSecurePreferences(profile, {
      earlier: {path: out, location: UNPACKED}
    })

    expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([])

    rememberDevOutput(profile, out, 'chrome')
    rememberDevOutput(profile, out, 'chrome')

    expect(findStaleUnpackedExtensionIds(profile, dist, 'chrome')).toEqual([
      'earlier'
    ])

    expect(findStaleUnpackedExtensionIds(profile, out, 'chrome')).toEqual([])
  })

  it('records a dev output relative to the project, and none for dist', () => {
    const {dist, folder, profile, readyPath} = makeProject()
    const record = path.resolve(profile, '..', '..', 'outputs.json')
    rememberDevOutput(profile, dist, 'chrome')
    expect(fs.existsSync(record)).toBe(false)

    const out = folder('out', 'chrome')
    claimReadyPath(out, readyPath)
    rememberDevOutput(makeProfile(), out, 'chrome')
    expect(fs.existsSync(record)).toBe(false)

    rememberDevOutput(profile, out, 'chrome')
    expect(JSON.parse(fs.readFileSync(record, 'utf-8'))).toEqual([
      path.join('out', 'chrome')
    ])
  })

  it('names a chrome build an earlier run previewed in edge', () => {
    const {root, dist, folder, readyPath} = makeProject()
    const profiles = path.join(root, 'dist', 'extension-js', 'profiles')
    const edgeDist = folder('dist', 'edge')
    const edgeProfile = path.join(profiles, 'edge-profile', 'dev')
    const out = folder('out', 'chrome')
    claimReadyPath(out, readyPath)
    rememberDevOutput(
      path.join(profiles, 'chrome-profile', 'dev'),
      out,
      'chrome'
    )

    writeSecurePreferences(edgeProfile, {
      outDir: {path: out, location: UNPACKED},
      standard: {path: dist, location: UNPACKED},
      firefox: {path: folder('dist', 'firefox'), location: UNPACKED},
      driven: {path: edgeDist, location: UNPACKED}
    })

    expect(
      findStaleUnpackedExtensionIds(edgeProfile, edgeDist, 'edge')
    ).toEqual(['outDir', 'standard'])
  })

  it('uninstalls the earlier copy and nothing else', async () => {
    const {dist, controlled, folder, profile} = makeProject()
    writeSecurePreferences(profile, {
      driven: {path: dist, location: UNPACKED},
      earlier: {path: controlled, location: UNPACKED},
      byHand: {path: folder('helper'), location: UNPACKED}
    })

    const sendCommand = vi.fn(async () => ({}))

    await uninstallStaleUnpackedLoads(
      {sendCommand} as unknown as CDPClient,
      profile,
      dist,
      'chrome'
    )

    expect(sendCommand.mock.calls).toEqual([
      ['Extensions.uninstall', {id: 'earlier'}]
    ])
  })
})
