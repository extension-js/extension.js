import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterAll, describe, expect, it} from 'vitest'
import {
  fitChromiumFlagsToSnap,
  fitSessionToSnap,
  type SnapProbes,
  snapCanRead,
  snapConfinementWith,
  snapIsShutOutOf,
  snapNameOf,
  stageCompanionsForSnap
} from '../../browsers-lib/snap-confinement'

const stripAnsi = (text: string) => text.replace(/\u001b\[[0-9;]*m/g, '')

// A Linux machine whose links are what a spec says they are, so the rules
// read the same on macOS and Windows.
const linux = (links: Record<string, string> = {}): SnapProbes => ({
  platform: 'linux',
  home: () => '/home/dev',
  // Windows spells an absolute path with its drive, so both sides resolve.
  resolveLinks: (target) => {
    const link = Object.keys(links).find(
      (from) => path.resolve(from) === target
    )

    return link ? path.resolve(links[link]) : target
  }
})

describe('telling a Snap browser from its path', () => {
  it.each([
    ['/snap/bin/firefox', 'firefox'],
    ['/snap/bin/chromium', 'chromium'],
    ['/snap/chromium/3301/usr/lib/chromium-browser/chrome', 'chromium'],
    ['/snap/firefox/current/usr/lib/firefox/firefox', 'firefox']
  ])('reads %s as the %s Snap', (binary, name) => {
    expect(snapNameOf(binary, linux())).toBe(name)
  })

  it.each([
    '/usr/bin/firefox',
    '/opt/google/chrome/chrome',
    '/home/dev/snap/bin/firefox',
    '/snap/bin',
    '',
    null
  ])('reads %s as no Snap', (binary) => {
    expect(snapNameOf(binary, linux())).toBeNull()
  })

  it('reads no Snap on a system that has none', () => {
    expect(
      snapNameOf('/snap/bin/firefox', {...linux(), platform: 'darwin'})
    ).toBeNull()
  })
})

describe('what a Snap browser reads', () => {
  it.each([
    ['/home/dev/project/dist/firefox', true, false],
    ['/home/dev', true, false],
    ['/home/dev/.npm/_npx/abc/node_modules/extension-develop', false, true],
    ['/home/dev/.cache/x/dist/extension-js/profiles/p', false, true],
    ['/tmp/x/dist/chromium', false, true],
    // Not judged: neither known to be read nor known to be shut.
    ['/opt/work/project/dist/chromium', false, false],
    ['/home/other/project', false, false]
  ])('%s: read %s, shut out %s', (target, read, shut) => {
    expect(snapCanRead(target, linux())).toBe(read)
    expect(snapIsShutOutOf(target, linux())).toBe(shut)
  })

  it('judges the folder a link leads to, not the link', () => {
    const probes = linux({'/home/dev/work': '/home/dev/.hidden/work'})

    expect(snapCanRead('/home/dev/work', probes)).toBe(false)
    expect(snapIsShutOutOf('/home/dev/work', probes)).toBe(true)
  })
})

describe('fitting a session to a Snap browser', () => {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-snap-'))
  )
  const home = path.join(root, 'home')
  const snap = snapConfinementWith({
    platform: 'linux',
    home: () => home,
    resolveLinks: (target) => target
  })

  afterAll(() => fs.rmSync(root, {recursive: true, force: true}))

  const plant = (folder: string) => {
    fs.mkdirSync(folder, {recursive: true})
    fs.writeFileSync(path.join(folder, 'manifest.json'), '{"name":"planted"}')

    return folder
  }

  const profile = path.join(home, 'project', 'dist', 'extension-js', 'p')
  const out = plant(path.join(home, 'project', 'dist', 'firefox'))
  const npx = path.join(home, '.npm', '_npx', 'a1', 'node_modules')
  const devtools = plant(
    path.join(
      npx,
      'extension-develop',
      'dist',
      'extension-js-devtools',
      'firefox'
    )
  )
  const theme = plant(
    path.join(npx, 'extension-develop', 'dist', 'extension-js-theme', 'firefox')
  )

  it('copies the bundled companions a Snap is shut out of into the profile', () => {
    const fitted = fitSessionToSnap({
      browser: 'firefox',
      snapName: 'firefox',
      session: {profilePath: profile, extensionPaths: [devtools, theme, out]},
      snap
    })

    expect(fitted).toEqual([
      path.join(profile, 'extension-js-devtools', 'firefox'),
      path.join(profile, 'extension-js-theme', 'firefox'),
      out
    ])

    for (const staged of fitted.slice(0, 2)) {
      expect(fs.readFileSync(path.join(staged, 'manifest.json'), 'utf8')).toBe(
        '{"name":"planted"}'
      )
    }
  })

  it('leaves companions a Snap reads, and a copy already in the profile, alone', () => {
    const local = plant(
      path.join(
        home,
        'project',
        'node_modules',
        'extension-js-devtools',
        'firefox'
      )
    )
    const staged = plant(path.join(profile, 'extension-js-devtools', 'firefox'))
    const session = {profilePath: profile, extensionPaths: [local, staged, out]}

    expect(stageCompanionsForSnap(session, snap)).toEqual([local, staged, out])
    expect(fs.existsSync(path.join(staged, 'manifest.json'))).toBe(true)
  })

  it('names the copy and writes nothing for a dry run', () => {
    const dryProfile = path.join(home, 'project', 'dist', 'extension-js', 'dry')

    expect(
      stageCompanionsForSnap(
        {profilePath: dryProfile, extensionPaths: [devtools]},
        snap,
        false
      )
    ).toEqual([path.join(dryProfile, 'extension-js-devtools', 'firefox')])

    expect(fs.existsSync(dryProfile)).toBe(false)
  })

  it('refuses a profile and a build the Snap is shut out of, in one message', () => {
    const hiddenProfile = path.join(home, '.cache', 'x', 'dist', 'profile')
    const hiddenOut = path.join(home, '.cache', 'x', 'dist', 'chromium')

    const refused = (() => {
      try {
        fitSessionToSnap({
          browser: 'chromium',
          snapName: 'chromium',
          session: {
            profilePath: hiddenProfile,
            // Shut out as well, and left out: the project is what to move.
            extensionPaths: [devtools, hiddenOut]
          },
          snap
        })

        return null
      } catch (error) {
        return error as Error & {code?: string}
      }
    })()

    expect(refused?.code).toBe('E_BROWSER_LAUNCH')

    const lines = stripAnsi(refused?.message ?? '').split('\n')

    expect(lines[0]).toContain(
      "Chromium here is the chromium Snap, and it can't read a path this session needs."
    )

    expect(lines.slice(1)).toEqual([
      `NOT READABLE ${hiddenProfile}`,
      `NOT READABLE ${hiddenOut}`,
      "A Snap can't read /tmp or a dot folder of your home folder, it reads the regular folders there.",
      'Keep the project and the profile in a regular folder of your home folder.',
      'Or run npx extension install chrome to use a browser that is not a Snap.'
    ])
  })

  it('does not judge a place the rules say nothing about', () => {
    // The temp root is under /tmp on Linux, which the rules do speak about.
    const elsewhere = '/srv/project/dist/firefox'

    expect(
      fitSessionToSnap({
        browser: 'firefox',
        snapName: 'firefox',
        session: {
          profilePath: '/srv/project/profile',
          extensionPaths: [elsewhere]
        },
        snap,
        provision: false
      })
    ).toEqual([elsewhere])
  })

  it('rewrites the load list of a Chromium argv and keeps every other flag', () => {
    const flags = fitChromiumFlagsToSnap({
      browser: 'chromium',
      snapName: 'chromium',
      flags: [
        `--user-data-dir=${profile}`,
        '--no-first-run',
        `--load-extension=${devtools},${out}`
      ],
      snap
    })

    expect(flags).toEqual([
      `--user-data-dir=${profile}`,
      '--no-first-run',
      `--load-extension=${path.join(profile, 'extension-js-devtools', 'firefox')},${out}`
    ])
  })
})
