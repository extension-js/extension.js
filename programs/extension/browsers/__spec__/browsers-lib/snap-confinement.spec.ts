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
  snapMountPlugIsOff,
  snapNameOf,
  snapPathIsOnMount,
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

  // The scripts Ubuntu ships since 22.04 in place of the browsers' packages.
  const wrapper = (snap: string) =>
    [
      '#!/bin/sh',
      `if ! [ -x /snap/bin/${snap} ]; then`,
      `    echo "Command '$0' requires the ${snap} snap to be installed."`,
      '    exit 1',
      'fi',
      `exec /snap/bin/${snap} "$@"`,
      ''
    ].join('\n')

  it.each([
    ['/usr/bin/firefox', 'firefox'],
    ['/usr/bin/chromium-browser', 'chromium']
  ])('reads the script at %s as the %s Snap it hands over to', (binary, name) => {
    const probes = {...linux(), readScript: () => wrapper(name)}

    expect(snapNameOf(binary, probes)).toBe(name)
  })

  it.each([
    ['a program', () => '\u007fELF\u0002\u0001 /snap/bin/firefox'],
    [
      'a script that runs a packaged browser',
      () => '#!/bin/sh\nexec /usr/lib/firefox/firefox "$@"\n'
    ],
    [
      'a file that cannot be read',
      () => {
        throw new Error('EACCES')
      }
    ]
  ])('reads /usr/bin/firefox as no Snap when it is %s', (_what, readScript) => {
    expect(snapNameOf('/usr/bin/firefox', {...linux(), readScript})).toBeNull()
  })

  it('reads a script outside /usr/bin as no Snap', () => {
    const probes = {...linux(), readScript: () => wrapper('firefox')}

    expect(snapNameOf('/home/dev/bin/firefox', probes)).toBeNull()
  })

  it('reads a classic Snap as no Snap, since nothing confines it', () => {
    const described = (confinement: string): SnapProbes => ({
      ...linux(),
      describeSnap: () => `name: firefox\nconfinement: ${confinement}\n`
    })

    expect(snapNameOf('/snap/bin/firefox', described('classic'))).toBeNull()
    expect(snapNameOf('/snap/bin/firefox', described('strict'))).toBe('firefox')
    expect(
      snapNameOf('/snap/bin/firefox', {
        ...linux(),
        describeSnap: () => {
          throw new Error('ENOENT')
        }
      })
    ).toBe('firefox')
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
    // The Snap has a root of its own, so the machine's folders are not there.
    ['/opt/work/project/dist/chromium', false, true],
    ['/srv/work/project/dist/firefox', false, true],
    ['/home/other/project', false, true],
    // Not judged: a mount is read once the Snap's plug is connected.
    ['/mnt/c/work/project/dist/chromium', false, false],
    ['/media/dev/disk/project', false, false],
    ['/run/media/dev/disk/project', false, false]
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
      "A Snap reads the regular folders of your home folder, and can't read a dot folder there, /tmp or a folder outside it.",
      'Keep the project and the profile in a regular folder of your home folder.',
      'Or run npx extension install chrome to use a browser that is not a Snap.'
    ])
  })

  it('refuses a project outside the home folder before the browser starts', () => {
    // Literal paths: the temp root is under /tmp on Linux, a rule of its own.
    const session = {
      profilePath: '/srv/project/dist/extension-js/profile',
      extensionPaths: ['/srv/project/dist/firefox']
    }

    expect(() =>
      fitSessionToSnap({
        browser: 'firefox',
        snapName: 'firefox',
        session,
        snap,
        provision: false
      })
    ).toThrowError(
      expect.objectContaining({
        code: 'E_BROWSER_LAUNCH',
        message: expect.stringMatching(
          /NOT READABLE .*\/srv\/project\/dist\/extension-js\/profile[\s\S]*NOT READABLE .*\/srv\/project\/dist\/firefox/
        )
      })
    )
  })

  // The table `snap connections firefox` prints, with the plug on or off.
  const connections = (slot: string) =>
    [
      'Interface        Plug                     Slot               Notes',
      'home             firefox:home             :home              -',
      `removable-media  firefox:removable-media  ${slot}  -`
    ].join('\n')
  const onMount = {
    profilePath: '/mnt/data/project/profile',
    extensionPaths: ['/mnt/data/project/dist/firefox']
  }
  const withTable = (listConnections: () => string) =>
    snapConfinementWith({
      platform: 'linux',
      home: () => home,
      resolveLinks: (target) => target,
      listConnections
    })

  it('tells a mount from every other folder', () => {
    const probes = linux()

    expect(snapPathIsOnMount('/mnt/data/project', probes)).toBe(true)
    expect(snapPathIsOnMount('/media/dev/disk/project', probes)).toBe(true)
    expect(snapPathIsOnMount('/run/media/dev/disk', probes)).toBe(true)
    expect(snapPathIsOnMount('/home/dev/project', probes)).toBe(false)
    expect(snapPathIsOnMount('/srv/project', probes)).toBe(false)
  })

  it('reads the plug as off only when the table shows it with no slot', () => {
    const reads = (listConnections: () => string) =>
      snapMountPlugIsOff('firefox', {...linux(), listConnections})

    expect(reads(() => connections('-'))).toBe(true)
    expect(reads(() => connections(':removable-media'))).toBe(false)
    expect(reads(() => 'Interface  Plug  Slot  Notes')).toBe(false)
    expect(reads(() => '')).toBe(false)
    expect(
      reads(() => {
        throw new Error('snap: command not found')
      })
    ).toBe(false)

    expect(snapMountPlugIsOff('firefox', linux())).toBe(false)
  })

  it('refuses a project on a mount whose plug is off, and names the plug', () => {
    let asked = 0

    expect(() =>
      fitSessionToSnap({
        browser: 'firefox',
        snapName: 'firefox',
        session: onMount,
        snap: withTable(() => {
          asked += 1

          return connections('-')
        }),
        provision: false
      })
    ).toThrowError(
      expect.objectContaining({
        code: 'E_BROWSER_LAUNCH',
        message: expect.stringMatching(
          /removable-media plug is not connected[\s\S]*NOT READABLE .*\/mnt\/data\/project\/profile[\s\S]*NOT READABLE .*\/mnt\/data\/project\/dist\/firefox[\s\S]*sudo snap connect firefox:removable-media/
        )
      })
    )

    expect(asked).toBe(1)
  })

  it('launches from a mount when the plug is on or the table cannot be read', () => {
    for (const listConnections of [
      () => connections(':removable-media'),
      () => {
        throw new Error('timed out')
      }
    ]) {
      expect(
        fitSessionToSnap({
          browser: 'firefox',
          snapName: 'firefox',
          session: onMount,
          snap: withTable(listConnections),
          provision: false
        })
      ).toEqual(onMount.extensionPaths)
    }
  })

  it('never asks for the table when the session is not on a mount', () => {
    let asked = 0
    const inHome = plant(path.join(home, 'elsewhere', 'dist', 'firefox'))

    fitSessionToSnap({
      browser: 'firefox',
      snapName: 'firefox',
      session: {profilePath: profile, extensionPaths: [inHome]},
      snap: withTable(() => {
        asked += 1

        return connections('-')
      }),
      provision: false
    })

    expect(asked).toBe(0)
  })

  it('refuses a Chromium argv on a mount whose plug is off', () => {
    expect(() =>
      fitChromiumFlagsToSnap({
        browser: 'chromium',
        snapName: 'chromium',
        flags: [
          '--user-data-dir=/mnt/data/project/profile',
          '--load-extension=/mnt/data/project/dist/chromium'
        ],
        snap: snapConfinementWith({
          platform: 'linux',
          home: () => home,
          resolveLinks: (target) => target,
          listConnections: () =>
            'removable-media  chromium:removable-media  -  -'
        }),
        provision: false
      })
    ).toThrowError(
      expect.objectContaining({
        code: 'E_BROWSER_LAUNCH',
        message: expect.stringContaining(
          'sudo snap connect chromium:removable-media'
        )
      })
    )
  })

  it('leaves a mount to the browser when nothing says its plug is off', () => {
    const elsewhere = '/mnt/data/project/dist/firefox'

    expect(
      fitSessionToSnap({
        browser: 'firefox',
        snapName: 'firefox',
        session: {
          profilePath: '/mnt/data/project/profile',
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
