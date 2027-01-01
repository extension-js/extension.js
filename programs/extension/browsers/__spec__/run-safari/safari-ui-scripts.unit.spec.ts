// ███████╗ █████╗ ███████╗ █████╗ ██████╗ ██╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗██╔══██╗██║
// ███████╗███████║█████╗  ███████║██████╔╝██║
// ╚════██║██╔══██║██╔══╝  ██╔══██║██╔══██╗██║
// ███████║██║  ██║██║     ██║  ██║██║  ██║██║
// ╚══════╝╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝╚═╝  ╚═╝╚═╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import {afterEach, describe, expect, it, vi} from 'vitest'
import {SYSTEM_SAFARI} from '../../run-safari/safari-app'
import {
  accessibilityProbeScript,
  closeSettingsScript,
  extensionCheckboxId,
  extensionEnabledScript,
  otherWebsitesScript,
  parseCommandShortcut,
  pressShortcutScript,
  readScriptHeader,
  readShortcutScript,
  safariRunningScript,
  shortcutFromGlyphs,
  toolbarButtonId,
  toolbarButtonScript,
  toolbarMenuScript,
  unsignedExtensionsScript
} from '../../run-safari/safari-ui/scripts'
import {
  hostAppName,
  isAccessibilityRefusal,
  parseScriptAnswer,
  scriptForApp
} from '../../run-safari/safari-ui/tools'

const BUNDLE = 'dev.extensionjs.PII-Shield'

describe('safari ui identifiers', () => {
  it('names the Settings row checkbox the way Safari 27 exposes it', () => {
    expect(extensionCheckboxId(BUNDLE)).toBe(
      'dev.extensionjs.PII-Shield.Extension (UNSIGNED)-checkbox'
    )

    expect(extensionCheckboxId(BUNDLE, 'JU3XAJJQ2G')).toBe(
      'dev.extensionjs.PII-Shield.Extension (JU3XAJJQ2G)-checkbox'
    )

    expect(extensionCheckboxId(BUNDLE, '  ')).toBe(
      'dev.extensionjs.PII-Shield.Extension (UNSIGNED)-checkbox'
    )
  })

  it('names the toolbar button by the same identity', () => {
    expect(toolbarButtonId(BUNDLE)).toBe(
      'WebExtension-dev.extensionjs.PII-Shield.Extension (UNSIGNED)'
    )

    expect(toolbarButtonId(BUNDLE, 'TEAM')).toBe(
      'WebExtension-dev.extensionjs.PII-Shield.Extension (TEAM)'
    )
  })
})

describe('manifest shortcut parsing', () => {
  it('maps the manifest modifiers onto macOS keystroke modifiers', () => {
    expect(parseCommandShortcut('Alt+Shift+H')).toEqual({
      key: 'h',
      keyCode: undefined,
      modifiers: ['option down', 'shift down']
    })

    expect(parseCommandShortcut('Ctrl+Shift+Y').modifiers).toEqual([
      'command down',
      'shift down'
    ])

    expect(parseCommandShortcut('MacCtrl+K').modifiers).toEqual([
      'control down'
    ])
  })

  it('uses a key code for named keys', () => {
    expect(parseCommandShortcut('Ctrl+Comma')).toMatchObject({
      key: 'comma',
      keyCode: 43
    })

    expect(parseCommandShortcut('Alt+F5')).toMatchObject({keyCode: 96})
  })

  it('refuses what it cannot press', () => {
    expect(() => parseCommandShortcut('')).toThrow(/empty/)
    expect(() => parseCommandShortcut('Alt+Shift')).toThrow(/no key/)
    expect(() => parseCommandShortcut('Alt+H+J')).toThrow(/two keys/)
    expect(() => parseCommandShortcut('Alt+Hyper')).toThrow(/Hyper/)
  })

  it('turns the glyphs Settings shows back into manifest words', () => {
    expect(shortcutFromGlyphs('⌥⇧H')).toBe('Alt+Shift+H')
    expect(shortcutFromGlyphs('⌘⇧Y')).toBe('Ctrl+Shift+Y')
    expect(shortcutFromGlyphs('⌃K')).toBe('MacCtrl+K')
    expect(shortcutFromGlyphs('')).toBe('')
  })
})

describe('generated scripts', () => {
  const checkbox = extensionCheckboxId(BUNDLE)
  const button = toolbarButtonId(BUNDLE)
  const scripts: Record<string, string> = {
    probe: accessibilityProbeScript(),
    unsignedRead: unsignedExtensionsScript('read'),
    unsignedOn: unsignedExtensionsScript('on'),
    enabledRead: extensionEnabledScript(checkbox, 'read'),
    enabledOn: extensionEnabledScript(checkbox, 'on'),
    enabledOff: extensionEnabledScript(checkbox, 'off'),
    websitesRead: otherWebsitesScript(checkbox, 'read'),
    websitesAllow: otherWebsitesScript(checkbox, 'allow'),
    shortcut: readShortcutScript(checkbox),
    button: toolbarButtonScript(button),
    menu: toolbarMenuScript(button),
    press: pressShortcutScript(parseCommandShortcut('Alt+Shift+H')),
    pressCode: pressShortcutScript(parseCommandShortcut('Ctrl+Comma')),
    running: safariRunningScript(),
    close: closeSettingsScript()
  }

  it('every script parses as JavaScript', () => {
    for (const [name, source] of Object.entries(scripts)) {
      expect(() => new Function(source), name).not.toThrow()
    }
  })

  it('every script carries a header a fake can answer by', () => {
    expect(readScriptHeader(scripts.probe)).toEqual({kind: 'probe'})
    expect(readScriptHeader(scripts.enabledOn)).toEqual({
      kind: 'enabled',
      action: 'on',
      id: checkbox
    })

    expect(readScriptHeader(scripts.websitesAllow)).toEqual({
      kind: 'websites',
      action: 'allow',
      id: checkbox
    })

    expect(readScriptHeader(scripts.press)).toEqual({
      kind: 'press',
      key: 'h',
      modifiers: ['option down', 'shift down']
    })

    expect(readScriptHeader('nothing here')).toBeNull()
  })

  it('addresses the row by AXIdentifier and never by a group index', () => {
    expect(scripts.enabledOn).toContain(JSON.stringify(checkbox))
    expect(scripts.enabledOn).toContain("'AXIdentifier'")
    expect(scripts.enabledOn).not.toMatch(/groups\[\d\]/)
    expect(scripts.enabledOn).not.toMatch(/group \d/)
  })

  it('quotes an identifier with a quote in it', () => {
    const odd = extensionEnabledScript(`it's "odd"-checkbox`, 'read')
    expect(() => new Function(odd)).not.toThrow()
    expect(odd).toContain(JSON.stringify(`it's "odd"-checkbox`))
  })

  it('ticks the unsigned toggle in the Developer pane by its title', () => {
    expect(scripts.unsignedOn).toContain("showPane(proc, 'Developer')")
    // Settings opened from the automation window closes with it and System
    // Events lists no windows for a Safari in the back, so the script raises
    // a plain window first, falls back to the shortcut and names what it saw.
    expect(scripts.unsignedOn).toContain(
      'if (SCRIPT.automation || !browserWindow(proc)) {'
    )

    expect(scripts.unsignedOn).toContain('safariApp.Document().make()')
    expect(scripts.unsignedOn).toContain(
      "se.keystroke(',', {using: ['command down']})"
    )

    expect(scripts.unsignedOn).toContain('Safari Settings did not open within ')
    expect(scripts.unsignedOn).toContain('describeWindows(proc)')
    expect(scripts.unsignedOn).toContain('is frontmost')
    expect(scripts.unsignedOn).not.toContain(
      "throw new Error('Safari Settings did not open')"
    )

    // The pane title doubles as the window title, a locale-free second read.
    expect(scripts.unsignedOn).toContain('names.indexOf(title) >= 0')
    expect(scripts.unsignedOn).toContain('"Allow unsigned extensions"')
    expect(scripts.unsignedOn).toContain('setChecked(cb, true)')
    expect(scripts.unsignedRead).not.toContain('setChecked(cb, true)')
  })

  it('sets other websites through the Websites pane pop-up', () => {
    expect(scripts.websitesAllow).toContain('"Edit Websites…"')
    expect(scripts.websitesAllow).toContain("'AXPopUpButton'")
    expect(scripts.websitesAllow).toContain('"Allow"')
    expect(scripts.websitesAllow).not.toContain('Always Allow on Every Website')
  })

  it('marks the scripts that drive the Safari a WebDriver session raised', () => {
    expect(
      readScriptHeader(unsignedExtensionsScript('on', true))
    ).toMatchObject({kind: 'unsigned', automation: true})

    expect(
      readScriptHeader(extensionEnabledScript('id-checkbox', 'on', true))
    ).toMatchObject({kind: 'enabled', automation: true})

    expect(readScriptHeader(unsignedExtensionsScript('on'))).not.toHaveProperty(
      'automation'
    )
  })

  it('falls back to the every-website button only in that Safari', () => {
    const inSession = otherWebsitesScript('id-checkbox', 'allow', true)

    expect(inSession).toContain('"Always Allow on Every Website"')
    expect(inSession).toContain('everyWebsite: true')
    expect(otherWebsitesScript('id-checkbox', 'read', true)).not.toContain(
      'Always Allow on Every Website'
    )
  })

  it('opens the toolbar menu with a synthesized right click and closes it', () => {
    expect(scripts.menu).toContain('kCGEventRightMouseDown')
    expect(scripts.menu).toContain('kCGEventRightMouseUp')
    expect(scripts.menu).toContain("'AXMenu'")
    expect(scripts.menu).toContain('se.keyCode(53)')
    expect(scripts.menu).toContain('rightClick(center(b))')
    expect(scripts.button).not.toContain('rightClick(center')
  })

  it('presses letters by keystroke and named keys by key code', () => {
    expect(scripts.press).toContain(
      'se.keystroke("h", {using: ["option down","shift down"]})'
    )

    expect(scripts.pressCode).toContain(
      'se.keyCode(43, {using: ["command down"]})'
    )
  })
})

describe('script answers', () => {
  it('reads the last JSON line and ignores osascript chatter', () => {
    expect(
      parseScriptAnswer(
        'osascript[1]: ApplePersistence=NO\n{"ok":true,"before":1}\n'
      )
    ).toEqual({ok: true, before: 1})

    expect(parseScriptAnswer('execution error: boom (-1719)')).toBeNull()
    expect(parseScriptAnswer('')).toBeNull()
  })

  it('recognizes the assistive access refusal', () => {
    expect(
      isAccessibilityRefusal(
        'execution error: osascript is not allowed assistive access. (-1719)'
      )
    ).toBe(true)

    expect(isAccessibilityRefusal('System Events got an error: -25211')).toBe(
      true
    )

    expect(isAccessibilityRefusal('AppleEvent handler failed. (-10000)')).toBe(
      false
    )
  })
})

describe('host app name', () => {
  it('walks the parent chain up to the .app bundle that runs the shell', () => {
    const tree: Record<number, {ppid: number; command: string}> = {
      10: {ppid: 9, command: '/bin/zsh'},
      9: {ppid: 8, command: '/Applications/Cursor.app/Contents/MacOS/Cursor'},
      8: {ppid: 1, command: '/sbin/launchd'}
    }
    expect(hostAppName(10, (pid) => tree[pid] || null, {})).toBe('Cursor')
  })

  it('falls back to the terminal program when no bundle is in the chain', () => {
    const lookup = () => null
    expect(hostAppName(5, lookup, {TERM_PROGRAM: 'Apple_Terminal'})).toBe(
      'Terminal'
    )

    expect(hostAppName(5, lookup, {TERM_PROGRAM: 'iTerm.app'})).toBe('iTerm')
    expect(hostAppName(5, lookup, {TERM_PROGRAM: 'WarpTerminal'})).toBe(
      'WarpTerminal'
    )

    expect(hostAppName(5, lookup, {})).toMatch(/terminal app/)
  })
})

interface FakeElement {
  role: string
  attrs: Record<string, unknown>
  children: FakeElement[]
  onClick?: () => void
  // Called when a script writes an attribute, as AXSelected on a row.
  onSet?: (name: string, value: unknown) => void
}

function element(
  role: string,
  attrs: Record<string, unknown> = {},
  children: FakeElement[] = [],
  onClick?: () => void
): FakeElement {
  return {role, attrs, children, onClick}
}

function jxa(el: FakeElement): unknown {
  return {
    role: () => el.role,
    attributes: {
      byName: (name: string) =>
        Object.defineProperty({}, 'value', {
          get: () => () => el.attrs[name],
          set: (value: unknown) => {
            el.attrs[name] = value
            el.onSet?.(name, value)
          }
        })
    },
    uiElements: () => el.children.map(jxa),
    click: () => el.onClick?.(),
    position: () => el.attrs.position ?? [0, 0],
    size: () => el.attrs.size ?? [10, 10],
    unixId: () => el.attrs.pid,
    name: () => el.attrs.name,
    actions: {byName: () => ({perform: () => {}})}
  }
}

// The applications the last script asked JXA for, in order.
let lastApplications: string[] = []

// What macOS answers about the screen: which pid owns the element under a
// point, and every mouse event a script posted.
interface FakeScreen {
  ownerPid: number | null
  posted: unknown[]
}

function runInFakeSafari(
  source: string,
  processes: Record<string, FakeElement>,
  screen: FakeScreen = {ownerPid: null, posted: []}
): Record<string, unknown> {
  const systemEvents = {
    processes: {
      whose:
        ({
          name,
          unixId,
          frontmost
        }: {
          name?: string
          unixId?: number
          frontmost?: boolean
        }) =>
        () =>
          Object.entries(processes)
            .filter(([key, el]) => {
              if (frontmost) return el.attrs.frontmost === true

              return unixId === undefined
                ? key === name
                : el.attrs.pid === unixId
            })
            .map(([, el]) => jxa(el))
    }
  }
  const machine = {
    AXUIElementCreateSystemWide: () => ({}),
    AXUIElementCopyElementAtPosition: (
      _all: unknown,
      _x: number,
      _y: number,
      out: unknown[]
    ) => {
      if (screen.ownerPid === null) return -25200

      out[0] = {}

      return 0
    },
    AXUIElementGetPid: (_el: unknown, out: unknown[]) => {
      out[0] = screen.ownerPid

      return 0
    },
    CGPointMake: (x: number, y: number) => ({x, y}),
    CGEventCreateMouseEvent: (...args: unknown[]) => args,
    CGEventPost: (_tap: unknown, event: unknown) => screen.posted.push(event)
  }
  const safariApp = {activate: () => {}}
  const delay = (seconds: number) =>
    vi.setSystemTime(Date.now() + seconds * 1000)
  const body = source.replace(/\n\(\(\) => \{/, '\nreturn (() => {')
  const asked: string[] = []
  const run = new Function('ObjC', 'Application', 'delay', '$', 'Ref', body)
  const output = run(
    {import: () => {}},
    (name: string) => {
      asked.push(name)

      return name === 'System Events' ? systemEvents : safariApp
    },
    delay,
    machine,
    () => []
  )
  lastApplications = asked

  return JSON.parse(String(output))
}

function settingsWindow(title: string, extra: FakeElement[] = []): FakeElement {
  const toolbar = element('AXToolbar', {}, [
    element('AXButton', {AXTitle: 'General'}),
    element('AXButton', {AXTitle: 'Websites'}),
    element('AXButton', {AXTitle: 'Extensions'}),
    element('AXButton', {AXTitle: 'Developer'})
  ])

  return element('AXWindow', {AXTitle: title}, [toolbar, ...extra])
}

describe('Settings pane switch failures name what holds them', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const checkbox = extensionCheckboxId(BUNDLE)

  it('names a sheet on Settings that keeps the pane from switching', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const sheet = element('AXSheet')
    const safari = element('AXApplication', {}, [
      settingsWindow('Developer', [sheet])
    ])
    const answer = runInFakeSafari(extensionEnabledScript(checkbox, 'read'), {
      Safari: safari
    })

    expect(answer).toEqual({
      ok: false,
      error:
        'Safari Settings did not switch to Extensions: a sheet is open on Safari Settings and waits for an answer'
    })
  })

  it('names the password prompt and else the title the window still reads', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const prompt = element('AXApplication', {}, [element('AXWindow')])
    const safari = element('AXApplication', {}, [settingsWindow('Developer')])

    expect(
      runInFakeSafari(extensionEnabledScript(checkbox, 'read'), {
        Safari: safari,
        SecurityAgent: prompt
      }).error
    ).toBe(
      'Safari Settings did not switch to Extensions: the macOS password prompt (SecurityAgent) is open and waits for an answer'
    )

    expect(
      runInFakeSafari(extensionEnabledScript(checkbox, 'read'), {
        Safari: safari
      }).error
    ).toBe(
      'Safari Settings did not switch to Extensions: the window still reads "Developer" after a click on its Extensions button'
    )
  })

  it('reads whether Safari runs and leaves Settings open behind a prompt', () => {
    vi.useFakeTimers({toFake: ['Date']})
    expect(runInFakeSafari(safariRunningScript(), {})).toEqual({
      ok: true,
      running: false
    })

    const sheet = element('AXSheet')
    const safari = element('AXApplication', {}, [
      settingsWindow('Developer', [sheet])
    ])

    expect(runInFakeSafari(closeSettingsScript(), {Safari: safari})).toEqual({
      ok: true,
      open: true,
      blocker: 'a sheet is open on Safari Settings and waits for an answer'
    })
  })
})

describe('a script drives the Safari it was told to', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const preview = {
    ...SYSTEM_SAFARI,
    name: 'Safari Technology Preview',
    bundleId: 'com.apple.SafariTechnologyPreview',
    pinned: true
  }
  const running = element('AXApplication')

  it('reads the Preview and never the system Safari beside it', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const source = scriptForApp(safariRunningScript(), preview)

    expect(
      runInFakeSafari(source, {'Safari Technology Preview': running}).running
    ).toBe(true)

    expect(lastApplications).toEqual([
      'System Events',
      'Safari Technology Preview'
    ])

    expect(runInFakeSafari(source, {Safari: running}).running).toBe(false)
  })

  it('reads the system Safari when no other one was named', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const source = scriptForApp(safariRunningScript(), SYSTEM_SAFARI)

    expect(runInFakeSafari(source, {Safari: running}).running).toBe(true)
    expect(lastApplications).toEqual(['System Events', 'Safari'])
    expect(
      runInFakeSafari(source, {'Safari Technology Preview': running}).running
    ).toBe(false)
  })
})

describe('a row below the visible part of the Extensions list', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const checkbox = extensionCheckboxId(BUNDLE)

  // Settings with a list whose visible part ends above the extension's row.
  // Selecting the row through Accessibility shows the given details.
  function safariWithLongList(details: FakeElement[] | null): FakeElement {
    const window = settingsWindow('Extensions')
    const row = element('AXRow', {position: [0, 300], size: [200, 40]}, [
      element('AXCell', {}, [
        element('AXStaticText', {
          AXValue: 'My Ext',
          position: [0, 300],
          size: [100, 20]
        }),
        element('AXCheckBox', {AXIdentifier: checkbox, AXValue: 1})
      ])
    ])
    const first = element('AXRow', {AXSelected: true}, [
      element('AXCell', {}, [
        element('AXStaticText', {AXValue: 'Add Extensions'})
      ])
    ])

    row.onSet = (name, value) => {
      if (name !== 'AXSelected' || !value || !details) return

      first.attrs.AXSelected = false
      window.children.push(
        element('AXGroup', {AXIdentifier: 'Extension Details Box'}, details)
      )
    }

    window.children.push(
      element('AXScrollArea', {position: [0, 100], size: [200, 100]}, [
        element('AXTable', {}, [first, row])
      ])
    )

    return element(
      'AXApplication',
      {pid: 501, name: 'Safari', frontmost: true},
      [window]
    )
  }

  it('is selected through Accessibility, with no mouse click', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const screen: FakeScreen = {ownerPid: null, posted: []}
    const answer = runInFakeSafari(
      readShortcutScript(checkbox),
      {
        Safari: safariWithLongList([element('AXTextField', {AXValue: '⌥⇧H'})])
      },
      screen
    )

    expect(answer).toEqual({ok: true, listed: true, shortcut: '⌥⇧H'})
    expect(screen.posted).toEqual([])
  })

  it('a row that still shows no details says what the list holds', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const answer = runInFakeSafari(otherWebsitesScript(checkbox, 'allow'), {
      Safari: safariWithLongList(null)
    })

    expect(answer).toEqual({
      ok: false,
      error:
        'no Edit Websites… button for the selected row: the Extensions list has 2 rows, "Add Extensions" is the selected one, and the row of this extension is outside the visible part of the list'
    })
  })

  it('answers the question when it comes as a dialog window, not a sheet', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const details: FakeElement[] = [
      element('AXButton', {AXTitle: 'Edit Websites…'}),
      element('AXStaticText', {
        AXValue: 'You have not allowed this extension on any websites yet.'
      })
    ]
    const safari = safariWithLongList(details)
    let confirmed = 0
    const dialog = element('AXWindow', {AXSubrole: 'AXDialog'}, [
      element('AXButton', {AXTitle: 'Cancel'}),
      element(
        'AXButton',
        {AXTitle: 'Always Allow on Every Website'},
        [],
        () => {
          confirmed += 1
          details.splice(1, 2)
          safari.children.splice(safari.children.indexOf(dialog), 1)
        }
      )
    ])

    details.push(
      element('AXButton', {AXTitle: 'Always Allow on Every Website…'}, [], () =>
        safari.children.push(dialog)
      )
    )

    const answer = runInFakeSafari(
      otherWebsitesScript(checkbox, 'allow', true),
      {Safari: safari}
    )

    expect(confirmed).toBe(1)
    expect(answer).toMatchObject({
      ok: true,
      before: 'Ask',
      after: 'Allow',
      everyWebsite: true
    })
  })

  it('takes a grant that comes with no confirm sheet in the automation Safari', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const details: FakeElement[] = [
      element('AXButton', {AXTitle: 'Edit Websites…'}),
      element('AXStaticText', {
        AXValue: 'You have not allowed this extension on any websites yet.'
      })
    ]

    details.push(
      element('AXButton', {AXTitle: 'Always Allow on Every Website…'}, [], () =>
        details.splice(1, 2)
      )
    )

    const answer = runInFakeSafari(
      otherWebsitesScript(checkbox, 'allow', true),
      {Safari: safariWithLongList(details)}
    )

    expect(answer).toMatchObject({
      ok: true,
      listed: true,
      before: 'Ask',
      after: 'Allow',
      everyWebsite: true
    })
  })
})

describe('the real click that selects a row in Settings', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  const checkbox = extensionCheckboxId(BUNDLE)

  function safariWithRow(): FakeElement {
    const row = element('AXCell', {}, [
      element('AXStaticText', {position: [200, 300], size: [100, 20]}),
      element('AXCheckBox', {AXIdentifier: checkbox, AXValue: 1})
    ])

    return element('AXApplication', {pid: 501, name: 'Safari'}, [
      settingsWindow('Extensions', [row])
    ])
  }

  it('is held back when a window of another app lies over the row', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const screen: FakeScreen = {ownerPid: 694, posted: []}
    const answer = runInFakeSafari(
      otherWebsitesScript(checkbox, 'allow'),
      {
        Safari: safariWithRow(),
        'Safari Technology Preview': element('AXApplication', {
          pid: 694,
          name: 'Safari Technology Preview'
        })
      },
      screen
    )

    expect(screen.posted).toEqual([])
    expect(answer).toEqual({
      ok: false,
      error:
        'no Edit Websites… button for the selected row: a window of Safari Technology Preview lies over the row in Settings, so the row was not clicked. Move that window away, then run again'
    })
  })

  it('a step that fails behind another app names the app that took the front', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const answer = runInFakeSafari(otherWebsitesScript(checkbox, 'allow'), {
      Safari: safariWithRow(),
      Cursor: element('AXApplication', {
        pid: 777,
        name: 'Cursor',
        frontmost: true
      })
    })

    expect(answer).toEqual({
      ok: false,
      error:
        'no Edit Websites… button for the selected row. Cursor took the front from Safari while this step ran, and the windows of Safari cannot be read from behind it: leave Safari in front, then run again'
    })
  })

  it('a step that fails with Safari in front keeps its own words', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const safari = safariWithRow()
    safari.attrs.frontmost = true
    const answer = runInFakeSafari(otherWebsitesScript(checkbox, 'allow'), {
      Safari: safari
    })

    expect(answer).toEqual({
      ok: false,
      error: 'no Edit Websites… button for the selected row'
    })
  })

  it('is sent when the point belongs to the Safari that is driven', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const screen: FakeScreen = {ownerPid: 501, posted: []}
    const answer = runInFakeSafari(
      otherWebsitesScript(checkbox, 'allow'),
      {Safari: safariWithRow()},
      screen
    )

    // A press and a release at the middle of the label, once per attempt.
    expect(screen.posted).toHaveLength(6)
    expect(answer.error).toBe('no Edit Websites… button for the selected row')
  })

  it('is sent as before when macOS does not say who owns the point', () => {
    vi.useFakeTimers({toFake: ['Date']})
    const screen: FakeScreen = {ownerPid: null, posted: []}
    runInFakeSafari(
      otherWebsitesScript(checkbox, 'allow'),
      {Safari: safariWithRow()},
      screen
    )

    expect(screen.posted).toHaveLength(6)
  })
})
