//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import fs from 'node:fs'
import path from 'node:path'
import type {Command} from 'commander'
import * as browserMessages from '../browsers/browsers-lib/messages'
import type {CompilationLike} from '../browsers/browsers-types'
import {
  readPinnedSafariApp,
  type SafariApp
} from '../browsers/run-safari/safari-app'
import {
  builtAppPath,
  resolveSafariBuildConfig
} from '../browsers/run-safari/safari-launch/safari-config'
import {
  checkAccessibility,
  createSafariUiTools,
  type EnableStep,
  enableSafariExtension,
  pressShortcut,
  readShortcut,
  readToolbarButton,
  readToolbarMenu,
  SafariUiError,
  type SafariUiTools
} from '../browsers/run-safari/safari-ui'
import {exitAfterDrain, exitWithFailure} from '../helpers/exit-after-drain'
import {
  type DevelopBridge,
  loadExtensionDevelopBridgeModule
} from '../helpers/extension-develop-runtime'
import * as messages from '../helpers/messages'
import {
  CODES,
  ENVELOPE,
  type ErrorCode,
  fatalLine,
  humanLine
} from '../helpers/messaging'
import {
  normalizeOutputFormat,
  refuseUnreadableOutput
} from '../helpers/output-flag'
import {resolveSessionProjectPath} from '../helpers/session-project-path'
import {
  applyVerbosity,
  VERBOSITY_FLAG,
  VERBOSITY_HELP
} from '../helpers/verbosity'

export type SafariUiAction = (typeof messages.SAFARI_UI_ACTIONS)[number]

interface SafariCommandOptions {
  output?: 'pretty' | 'json'
  bundleId?: string
  appName?: string
  developmentTeam?: string
  keys?: string
}

const COMMAND = 'safari'

// What an action reaches outside this file. Production takes every default.
interface SafariCommandDeps {
  createUiTools?: (app?: SafariApp) => SafariUiTools
  loadBridge?: () => Promise<DevelopBridge>
}

function writeFrame(frame: unknown): void {
  try {
    fs.writeSync(1, `${JSON.stringify(frame)}\n`)
  } catch {
    console.log(JSON.stringify(frame))
  }
}

function statusFor(code: ErrorCode): string {
  if (code === CODES.E_INVALID_OPTION || code === CODES.E_ARGS) return 'usage'
  if (code === CODES.E_ACCESSIBILITY_DENIED) return 'denied'
  if (code === CODES.E_TARGET_NOT_FOUND) return 'not-found'

  return 'failed'
}

// Set once a run reads another Safari than the one that ships with macOS,
// so a failure says where it looked instead of just "Safari".
let readFrom = ''

function fail(
  output: string | undefined,
  human: string,
  code: ErrorCode,
  plain: string,
  hint?: string
): never {
  fatalLine(readFrom ? `${human}\n${readFrom}` : human)

  if (normalizeOutputFormat(output) === 'json') {
    writeFrame(
      ENVELOPE.fail(
        COMMAND,
        statusFor(code),
        {
          code,
          message: readFrom ? `${plain} ${readFrom}` : plain,
          name: 'CliError'
        },
        {browser: 'safari', ...(hint ? {hint} : {})}
      )
    )
  }

  exitWithFailure(code)
}

function accessibilityHint(host: string): string {
  return `Open System Settings ▸ Privacy & Security ▸ Accessibility, add ${host}, and run again.`
}

function manifestDirFor(projectPath: string): string {
  const candidates = [
    path.join(projectPath, 'dist', 'safari'),
    projectPath,
    path.join(projectPath, 'src')
  ]

  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'manifest.json'))) return dir
  }

  return candidates[0]
}

function readManifestCommands(manifestDir: string): string | undefined {
  try {
    const manifest = JSON.parse(
      fs.readFileSync(path.join(manifestDir, 'manifest.json'), 'utf8')
    ) as {commands?: Record<string, {suggested_key?: Record<string, string>}>}
    const commands = manifest.commands || {}
    const names = Object.keys(commands)
    const preferred = names.includes('_execute_action')
      ? '_execute_action'
      : names[0]
    if (!preferred) return undefined

    const keys = commands[preferred]?.suggested_key || {}

    return keys.mac || keys.default
  } catch {
    return undefined
  }
}

export interface ResolvedSafariTarget {
  projectPath: string
  manifestDir: string
  appName: string
  bundleId: string
  developmentTeam?: string
  appPath: string
  // The Safari the running session pinned with --safari-binary, if it did.
  safariApp?: SafariApp
  // The running session holds a WebDriver session, so its Safari is the
  // automation one and Settings opens from a plain window only.
  automation: boolean
}

export async function resolveSafariTarget(
  projectPathArg: string | undefined,
  opts: SafariCommandOptions,
  loadBridge: () => Promise<DevelopBridge> = loadExtensionDevelopBridgeModule,
  readSafariApp: (binary: string) => SafariApp | null = readPinnedSafariApp
): Promise<ResolvedSafariTarget> {
  const bridge = await loadBridge()
  const projectPath = resolveSessionProjectPath(bridge, projectPathArg)
  const manifestDir = manifestDirFor(projectPath)
  const compilation = {
    options: {output: {path: manifestDir}}
  } as unknown as CompilationLike
  const config = resolveSafariBuildConfig(compilation, {
    extension: [manifestDir],
    browser: 'safari',
    appName: opts.appName,
    bundleId: opts.bundleId,
    developmentTeam: opts.developmentTeam
  })

  let bundleId = config.bundleIdentifier
  let safariApp: SafariApp | undefined
  let automation = false

  try {
    const ready = bridge?.readReadyContract?.(projectPath, 'safari') as
      | {extensionId?: unknown; binary?: unknown; binaryProvenance?: unknown}
      | null
      | undefined
    const extensionId = String(ready?.extensionId || '')

    if (!opts.bundleId && extensionId.endsWith('.Extension')) {
      bundleId = extensionId.slice(0, -'.Extension'.length)
    }

    // Only the whole document carries the WebDriver session the run holds.
    automation = Boolean(
      bridge?.readReadyContractDocument?.(projectPath, 'safari')
        ?.webdriverSessionId
    )

    // A session on another Safari keeps its switches and toolbar there.
    if (ready?.binaryProvenance === 'pinned' && ready.binary) {
      safariApp = readSafariApp(String(ready.binary)) || undefined
    }
  } catch {
    bundleId = config.bundleIdentifier
  }

  return {
    projectPath,
    manifestDir,
    appName: config.appName,
    bundleId,
    developmentTeam: config.developmentTeam,
    appPath: builtAppPath(config),
    automation,
    ...(safariApp ? {safariApp} : {})
  }
}

const STEP_LABELS: Record<EnableStep['step'], string> = {
  safari: 'app',
  unsigned: 'unsigned extensions',
  pluginkit: 'pluginkit registration',
  enabled: 'extension switch',
  websites: 'other websites'
}

function switchWord(value: string | null): string {
  if (value === '1') return 'on'
  if (value === '0') return 'off'

  return value ?? 'nothing'
}

async function runAction(
  action: SafariUiAction,
  projectPathArg: string | undefined,
  opts: SafariCommandOptions,
  createUiTools: (app?: SafariApp) => SafariUiTools,
  loadBridge: () => Promise<DevelopBridge>
): Promise<unknown> {
  let tools = createUiTools()
  readFrom = ''

  if (tools.platform !== 'darwin') {
    fail(
      opts.output,
      messages.safariUiMacOnly(tools.platform),
      CODES.E_SAFARI_TOOLCHAIN,
      `Safari's own UI can be read on macOS only, this is ${tools.platform}.`
    )
  }

  const access = await checkAccessibility(tools)

  if (!access.granted) {
    fail(
      opts.output,
      browserMessages.safariAccessibilityDenied(access.host),
      CODES.E_ACCESSIBILITY_DENIED,
      `macOS has not granted ${access.host} Accessibility, so Safari's own UI can't be read.`,
      accessibilityHint(access.host)
    )
  }

  const target = await resolveSafariTarget(projectPathArg, opts, loadBridge)
  // An answer read from another Safari than the one that ships with macOS
  // names it, so nobody takes it for the system Safari's.
  const where = target.safariApp ? {safari: target.safariApp.name} : {}

  if (target.safariApp) {
    tools = createUiTools(target.safariApp)
    readFrom = `This was read from ${target.safariApp.name}, the Safari the running session pinned with --safari-binary.`
  }

  const identity = {
    bundleId: target.bundleId,
    developmentTeam: target.developmentTeam
  }

  if (action === 'enable') {
    if (!fs.existsSync(target.appPath)) {
      fail(
        opts.output,
        messages.safariUiNoBuiltApp(target.appPath),
        CODES.E_TARGET_NOT_FOUND,
        `No Safari app to enable at ${target.appPath}.`,
        'Run extension dev --browser safari or extension build --browser safari first.'
      )
    }

    const report = await enableSafariExtension({
      target: identity,
      appPath: target.appPath,
      tools,
      automation: target.automation,
      onStep: (step) => {
        if (normalizeOutputFormat(opts.output) === 'json') return

        humanLine(
          messages.safariUiStep(
            STEP_LABELS[step.step],
            step.before === null
              ? `read back ${switchWord(step.after)}`
              : `read ${switchWord(step.before)} → ${switchWord(step.after)}`,
            target.safariApp?.name
          )
        )
      }
    })

    return {
      appName: target.appName,
      bundleId: target.bundleId,
      ...where,
      enabled: report.enabled,
      listed: report.listed,
      otherWebsites: report.otherWebsites,
      steps: report.steps,
      ...(report.reason ? {reason: report.reason} : {})
    }
  }

  if (action === 'button') {
    const button = await readToolbarButton(identity, tools)

    if (!button.found) {
      fail(
        opts.output,
        messages.safariUiButtonMissing(button.id),
        CODES.E_TARGET_NOT_FOUND,
        `Safari's toolbar has no button ${button.id}.`,
        'Turn the extension on in Safari Settings, Extensions, then run again.'
      )
    }

    return {
      appName: target.appName,
      bundleId: target.bundleId,
      ...where,
      ...button
    }
  }

  if (action === 'menu') {
    const menu = await readToolbarMenu(identity, tools)

    if (!menu.found) {
      fail(
        opts.output,
        messages.safariUiButtonMissing(menu.id),
        CODES.E_TARGET_NOT_FOUND,
        `Safari's toolbar has no button ${menu.id}.`,
        'Turn the extension on in Safari Settings, Extensions, then run again.'
      )
    }

    return {
      appName: target.appName,
      bundleId: target.bundleId,
      ...where,
      ...menu
    }
  }

  if (action === 'press') {
    const keys = opts.keys || readManifestCommands(target.manifestDir)

    if (!keys) {
      fail(
        opts.output,
        messages.safariUiNoShortcut(),
        CODES.E_INVALID_OPTION,
        'The manifest declares no commands shortcut to press.',
        'Pass --keys <shortcut>, for example --keys Alt+Shift+H.'
      )
    }

    const pressed = await pressShortcut(keys, tools)

    return {
      appName: target.appName,
      bundleId: target.bundleId,
      ...where,
      ...pressed
    }
  }

  const shortcut = await readShortcut(identity, tools, target.automation)

  if (!shortcut.listed) {
    fail(
      opts.output,
      messages.safariUiNotListed(target.bundleId),
      CODES.E_TARGET_NOT_FOUND,
      `Safari does not list ${target.bundleId} in Settings, Extensions.`,
      'Run extension safari enable first.'
    )
  }

  return {
    appName: target.appName,
    bundleId: target.bundleId,
    ...where,
    ...shortcut
  }
}

export function registerSafariCommand(
  program: Command,
  {
    createUiTools = createSafariUiTools,
    loadBridge = loadExtensionDevelopBridgeModule
  }: SafariCommandDeps = {}
): void {
  program
    .command(COMMAND)
    .arguments('<action> [project-path]')
    .usage('<enable|button|menu|press|shortcut> [project-path] [options]')
    .description(messages.commandDescriptions.safari)
    .option(
      '--keys <shortcut>',
      'with press: the shortcut to send as the manifest writes it, for example Alt+Shift+H (default: the manifest commands entry)'
    )
    .option('--app-name <name>', 'the Safari app name when it was overridden')
    .option(
      '--bundle-id <reverse.dns>',
      'the Safari bundle identifier when it was overridden (default: the running session, else the derived id)'
    )
    .option(
      '--development-team <id>',
      'the Apple team id the app was signed with (default: an ad-hoc build)'
    )
    .option('--output <pretty|json>', 'output format (default pretty)')
    .option(VERBOSITY_FLAG, VERBOSITY_HELP)
    .hook('preAction', refuseUnreadableOutput())
    .hook('preAction', applyVerbosity())
    .action(
      async (
        action: string,
        projectPathArg: string | undefined,
        opts: SafariCommandOptions = {}
      ) => {
        const known = (
          messages.SAFARI_UI_ACTIONS as readonly string[]
        ).includes(action)

        if (!known) {
          fail(
            opts.output,
            messages.safariUiUnknownAction(action),
            CODES.E_INVALID_OPTION,
            `${action} is not a Safari action. Choose one of ${messages.SAFARI_UI_ACTIONS.join(', ')}.`
          )
        }

        let value: unknown

        try {
          value = await runAction(
            action as SafariUiAction,
            projectPathArg,
            opts,
            createUiTools,
            loadBridge
          )
        } catch (error) {
          if (
            error instanceof SafariUiError &&
            error.kind === 'accessibility'
          ) {
            const host = error.host || createUiTools().hostApp()
            fail(
              opts.output,
              browserMessages.safariAccessibilityDenied(host),
              CODES.E_ACCESSIBILITY_DENIED,
              `macOS has not granted ${host} Accessibility, so Safari's own UI can't be read.`,
              accessibilityHint(host)
            )
          }

          const reason = error instanceof Error ? error.message : String(error)
          fail(
            opts.output,
            messages.safariUiFailed(reason),
            error instanceof SafariUiError && error.kind === 'not-found'
              ? CODES.E_TARGET_NOT_FOUND
              : CODES.E_SAFARI_UI,
            reason
          )
        }

        if (normalizeOutputFormat(opts.output) === 'json') {
          writeFrame(ENVELOPE.ok(COMMAND, 'ok', value, {browser: 'safari'}))
        } else {
          console.log(JSON.stringify(value, null, 2))
        }

        await exitAfterDrain(0)
      }
    )
}
