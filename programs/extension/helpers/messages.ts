//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import colors from 'pintor'
import {type Channel, CODES, fmt, hasChannelPrefix, prefix} from './messaging'
import {READY_EVENT_TYPES} from './ready-contract-codes'
import {TELEMETRY_DOCS_URL} from './telemetry'
import {
  BUNDLED_TEMPLATES,
  DEFAULT_TEMPLATE,
  listTemplates,
  TEMPLATE_ALIASES,
  TEMPLATE_CATALOG_URL,
  TEMPLATE_GROUPS
} from './template-catalog'
import {
  TEMPLATE_CORPUS_REF,
  TEMPLATE_CORPUS_REPO
} from './template-corpus.generated'

function getLoggingPrefix(type: Channel, text?: string): string {
  return prefix(type, text)
}

const code = (text: string) => colors.blue(text)
const arg = (text: string) => colors.gray(text)

// Imported for local use and re-exported: consumers and snapshots read fmt
// from this module, and the definition now lives in messaging.ts.
export {fmt}

export interface CommandArgSpec {
  // Positional name exactly as commander registers it. The args contract pins
  // this against `Command.registeredArguments`, so a rename cannot go unnoticed.
  readonly name: string
  readonly required: boolean
  // Closed value set, rendered in help in place of the name.
  readonly values?: readonly string[]
  // Help label used when the registered name misnames what the argument takes.
  readonly label?: string
  // Takes any number of values, registered and printed with a trailing `...`.
  readonly variadic?: boolean
}

export interface CommandNoteSpec {
  // Option-shaped usage that is worth its own help row but is not a command.
  readonly usage: string
  readonly description: string
}

interface CommandTableEntry {
  readonly name: string
  readonly positionals: readonly CommandArgSpec[]
  readonly description: string
  readonly detail?: string
  readonly supportsSourceInspection: boolean
  readonly notes?: readonly CommandNoteSpec[]
}

// Commander's marker for an argument that takes several values. It is syntax
// a shell user types, so it stays three ASCII dots, never an ellipsis.
const VARIADIC_MARK = '.'.repeat(3)

function renderArgToken(spec: CommandArgSpec): string {
  const name = spec.values ? spec.values.join('|') : (spec.label ?? spec.name)
  const token = spec.variadic ? `${name}${VARIADIC_MARK}` : name

  return spec.required ? `<${token}>` : `[${token}]`
}

// Reader-facing signature: enums and labels replace the registered name.
export function commandArgSignature(
  positionals: readonly CommandArgSpec[]
): string {
  return positionals.map(renderArgToken).join(' ')
}

// Registration-facing signature: names and arity as commander stores them.
export function registeredArgSignature(
  positionals: readonly CommandArgSpec[]
): string {
  return positionals
    .map((spec) => {
      const token = spec.variadic ? `${spec.name}${VARIADIC_MARK}` : spec.name

      return spec.required ? `<${token}>` : `[${token}]`
    })
    .join(' ')
}

// One source of truth for every command name, argument signature and
// description, in the imperative mood that git, npm and docker use. Commander,
// the help center and --ai-help all read this table; nothing re-types it.
const COMMAND_TABLE = [
  {
    name: 'create',
    positionals: [{name: 'project-name|project-path', required: false}],
    description:
      'Create a new extension from a template (React, TypeScript, Vue, Svelte, etc.)',
    supportsSourceInspection: false
  },
  {
    name: 'dev',
    positionals: [{name: 'project-path|remote-url', required: false}],
    description: 'Start the development server with hot reloading',
    supportsSourceInspection: true
  },
  {
    name: 'start',
    positionals: [{name: 'project-path|remote-url', required: false}],
    description: 'Build and start the extension in production mode',
    supportsSourceInspection: false
  },
  {
    name: 'preview',
    positionals: [
      {
        name: 'project-name',
        required: false,
        label: 'project-path|remote-url'
      }
    ],
    description: 'Preview the extension in production mode without building',
    supportsSourceInspection: false
  },
  {
    name: 'build',
    positionals: [
      {
        name: 'project-name',
        required: false,
        label: 'project-path|remote-url'
      }
    ],
    description: 'Build the extension for packaging and distribution',
    supportsSourceInspection: false
  },
  {
    name: 'logs',
    positionals: [{name: 'project-path', required: false}],
    description:
      'Print or stream logs from every context of a running dev session',
    supportsSourceInspection: false
  },
  {
    name: 'eval',
    positionals: [
      {name: 'expression', required: true},
      {name: 'project-path', required: false}
    ],
    description:
      'Evaluate an expression in a running extension context (requires --allow-eval)',
    supportsSourceInspection: false
  },
  {
    name: 'storage',
    positionals: [
      {
        name: 'action',
        required: true,
        values: ['get', 'set', 'remove', 'clear']
      },
      {name: 'project-path', required: false}
    ],
    description:
      'Read, write, remove or clear chrome.storage in a running extension (requires --allow-control)',
    supportsSourceInspection: false
  },
  {
    name: 'reload',
    positionals: [{name: 'project-path', required: false}],
    description: 'Reload a running extension or tab (requires --allow-control)',
    supportsSourceInspection: false
  },
  {
    name: 'open',
    positionals: [
      {
        name: 'surface',
        required: true,
        values: ['popup', 'options', 'sidebar', 'action', 'command']
      },
      {name: 'project-path', required: false}
    ],
    description:
      'Open an extension surface: popup, options, sidebar, action, or command (requires --allow-control). On Chromium 149+ popup and action send a simulated toolbar click to the active tab, which grants activeTab there like a real click',
    supportsSourceInspection: false
  },
  {
    name: 'navigate',
    positionals: [
      {name: 'url', required: true},
      {name: 'project-path', required: false}
    ],
    description:
      'Open a url in a tab through the extension: the active tab, --tab <id>, or a new tab with --new-tab (requires --allow-control). A static tabs call, so it works where an MV3 background refuses eval',
    supportsSourceInspection: false
  },
  {
    name: 'inspect',
    positionals: [{name: 'project-path', required: false}],
    description:
      'Inspect a page or content DOM through the agent bridge (CDP-free, requires --allow-control)',
    supportsSourceInspection: true
  },
  {
    name: 'safari',
    positionals: [
      {
        name: 'action',
        required: true,
        values: ['enable', 'button', 'menu', 'press', 'shortcut']
      },
      {name: 'project-path', required: false}
    ],
    description:
      "Read or drive Safari's own UI for an extension: enable it, read its toolbar button, its context menu, or a command shortcut (macOS, needs an Accessibility grant)",
    supportsSourceInspection: false
  },
  {
    name: 'publish',
    positionals: [{name: 'project-path', required: false}],
    description:
      'Publish a build to the configured platform and print a shareable URL (requires EXTENSION_DEV_TOKEN and EXTENSION_DEV_API_URL)',
    supportsSourceInspection: false
  },
  {
    name: 'install',
    positionals: [{name: 'browser-name', required: false, variadic: true}],
    description: 'Install a managed browser binary into the Extension.js cache',
    detail: 'Defaults to chromium when no browser is named.',
    supportsSourceInspection: false,
    notes: [
      {
        usage:
          '--browser <chrome|chromium|edge|firefox|chromium-based|gecko-based|firefox-based|all>',
        description:
          'Install one or more managed browsers (comma-separated) or all'
      },
      {
        usage: '--where',
        description:
          'Print the managed browser cache root (or browser install path(s) when a browser name or --browser is provided)'
      }
    ]
  },
  {
    name: 'uninstall',
    positionals: [{name: 'browser-name', required: false, variadic: true}],
    description: 'Remove managed browser binaries from the Extension.js cache',
    supportsSourceInspection: false,
    notes: [
      {
        usage:
          '--browser <chrome|chromium|edge|firefox|chromium-based|gecko-based|firefox-based|all>',
        description:
          'Remove one or more managed browsers (comma-separated), same names as install'
      },
      {usage: '--all', description: 'Remove every managed browser binary'},
      {
        usage: '--where',
        description:
          'Print the managed browser cache root (or browser install path(s) when a browser name, --browser, or --all is provided)'
      }
    ]
  },
  {
    name: 'telemetry',
    positionals: [
      {
        name: 'action',
        required: false,
        values: ['enable', 'disable', 'status', 'reset']
      }
    ],
    description:
      'Manage anonymous telemetry (enable, disable, show status, or reset)',
    supportsSourceInspection: false
  },
  {
    name: 'doctor',
    positionals: [{name: 'project-path', required: false}],
    description:
      'Diagnose a dev, start or preview session: ready contract, control channel, token, executor, browser',
    supportsSourceInspection: false
  },
  {
    name: 'capabilities',
    positionals: [],
    description:
      'Print the engine version, contract versions, and json-capable commands',
    supportsSourceInspection: false
  },
  {
    name: 'docs',
    positionals: [{name: 'project-path', required: false}],
    description:
      'Save the Extension.js docs into the project for a coding agent to read',
    supportsSourceInspection: false
  }
] as const satisfies readonly CommandTableEntry[]

export type CommandName = (typeof COMMAND_TABLE)[number]['name']

export interface CommandSpec extends CommandTableEntry {
  readonly name: CommandName
  // Derived from `positionals`, never hand-written, so help cannot drift.
  readonly args: string
}

export const COMMANDS: readonly CommandSpec[] = COMMAND_TABLE.map((entry) => ({
  ...entry,
  args: commandArgSignature(entry.positionals)
}))

export function commandSpec(name: CommandName): CommandSpec {
  const spec = COMMANDS.find((entry) => entry.name === name)
  // Unreachable through CommandName, but a runtime guard keeps a bad build loud.
  if (!spec) throw new Error(`No COMMANDS entry for '${name}'.`)

  return spec
}

// Kept as a named export because every command file reads its description from
// here. Derived from COMMANDS so the two can never disagree.
export const commandDescriptions = Object.fromEntries(
  COMMANDS.map((spec) => [spec.name, spec.description])
) as Record<CommandName, string>

function commandHelpEntry(spec: CommandSpec): string {
  const signature = spec.args ? ` ${arg(spec.args)}` : ''
  const lines = [
    `- ${code(`extension ${spec.name}`)}${signature}`,
    `  ${spec.description}`
  ]
  if (spec.detail) lines.push(`  ${spec.detail}`)

  for (const note of spec.notes ?? []) {
    lines.push(
      '',
      `- ${code(`extension ${spec.name}`)} ${arg(note.usage)}`,
      `  ${note.description}`
    )
  }

  return lines.join('\n')
}

export function availableCommandsBlock(): string {
  return COMMANDS.map(commandHelpEntry).join('\n\n')
}

// The shell can resolve an `extension` from anywhere on the PATH. When that
// binary cannot be the one the project asks for, its failures are not the
// project's, so name both versions before the run starts.
export function projectCliVersionMismatch(
  running: string,
  declared: string,
  range: string,
  installCommand: string
) {
  return (
    `${getLoggingPrefix('warn')} Running ${code(`extension ${running}`)}, ` +
    `this project declares ${code(`${declared}@${range}`)}.\n` +
    `Run ${code(installCommand)} so the project's own version runs.`
  )
}

// The CLI and the engine are published as one version. A pair at two versions
// fails far from its cause, so the run stops before the engine is imported.
export function developVersionMismatch(
  cliVersion: string,
  engineVersion: string,
  engineRoot: string,
  reinstall = `npm install extension@${cliVersion}`
) {
  return (
    `${getLoggingPrefix('error')} ${code(`extension@${cliVersion}`)} found ` +
    `${code(`extension-develop@${engineVersion}`)} at ${engineRoot}. ` +
    `The two run together only at the same version.\n` +
    `Reinstall so both are ${cliVersion}: ${code(reinstall)}\n` +
    `To run a local engine on purpose, set ${code('EXTENSION_DEVELOP_ROOT')} to its folder.`
  )
}

// An engine that cannot be imported fails every command the same way, so the
// refusal names its folder, the engine's own reason and the way back.
export function developLoadFailed(
  engineRoot: string,
  reason: string,
  reinstall: string,
  runnerCache?: string
) {
  const fix = runnerCache
    ? `The runner keeps this copy, so delete ${runnerCache} and run ${code(reinstall)} again.`
    : `Install it again: ${code(reinstall)}`

  return (
    `${getLoggingPrefix('error')} The build engine at ${engineRoot} could ` +
    `not be loaded, so no command of this install can run.\n` +
    `${fmt.label('REASON')} ${fmt.val(reason)}\n` +
    fix
  )
}

// The variable is how a local engine is run on purpose, so a wrong one is said
// once rather than passed over for the installed engine in silence.
export function developRootIgnored(envRoot: string) {
  return (
    `${getLoggingPrefix('warn')} ${code('EXTENSION_DEVELOP_ROOT')} points at ` +
    `${envRoot}, which holds no extension-develop package, so it is ignored.`
  )
}

// A local engine is the user's own choice, so the run goes on and says once
// which pair is running.
export function localDevelopVersionDiffers(
  cliVersion: string,
  engineVersion: string,
  engineRoot: string
) {
  return (
    `${getLoggingPrefix('warn')} ${code('EXTENSION_DEVELOP_ROOT')} runs ` +
    `${code(`extension-develop@${engineVersion}`)} from ${engineRoot} with ` +
    `${code(`extension@${cliVersion}`)}. ` +
    `The versions differ, so a failure here may come from the pair.`
  )
}

// A catalog code other than E_INTERNAL names a refusal the user can act on,
// so its stack only helps a maintainer, who asks for it with EXTENSION_DEBUG.
function isKnownRefusal(err: Error): boolean {
  const code = (err as {code?: unknown}).code

  return (
    typeof code === 'string' &&
    code !== CODES.E_INTERNAL &&
    Object.prototype.hasOwnProperty.call(CODES, code) &&
    process.env.EXTENSION_DEBUG !== '1'
  )
}

export function unhandledError(err: unknown) {
  const rendered = err instanceof Error ? err.message : ''

  // A command that framed its own failure prints exactly what it wrote: the
  // frame here would add a second glyph, an Error: prefix and a stack trace.
  if (hasChannelPrefix(rendered)) return rendered

  const message =
    err instanceof Error
      ? (isKnownRefusal(err) ? '' : err.stack) || err.message
      : typeof err === 'string'
        ? err
        : err === undefined || err === null
          ? ''
          : fmt.truncate(err)

  return `${getLoggingPrefix('error', String(message || 'Unknown error'))} ${colors.red(String(message || 'Unknown error'))}`
}

// For a person who pressed Ctrl+C after the build said it was done.
export function signalAfterBuild() {
  return `${getLoggingPrefix('info')} The build had already finished, so there was nothing to stop.`
}

export function updateFailed(err: unknown) {
  return (
    `${getLoggingPrefix('warn')} Couldn't check for updates.\n` +
    `${colors.yellow('The command continues without the update check.')}\n` +
    `${colors.yellow(String((err as Error | undefined)?.message || err))}`
  )
}

export function checkUpdates(
  packageJson: Record<string, unknown>,
  update: {latest: string}
) {
  const latest = String(update.latest)
  const releaseNotesUrl = `https://github.com/extension-js/extension.js/releases/tag/v${latest}`
  const suffix = colors.gray(`(version ${latest} is available)`)
  const message =
    `${getLoggingPrefix('info')} An ${colors.blue('Extension.js')} update is available.\n\n` +
    `You're on version ${colors.red(String(packageJson.version))}.\n` +
    `The latest stable is ${colors.green(latest)}.\n` +
    `See what's new: ${colors.underline(releaseNotesUrl)}\n` +
    `Update to the latest stable to get fixes and new features.`

  return {suffix, message}
}

export function createNeedsProjectName(command: string) {
  return (
    `${getLoggingPrefix('error')} A project name is required.\n` +
    `Run ${code(command)} to start one.`
  )
}

export function createProjectNameQuestion(defaultName: string) {
  return `Project name ${arg(`(${defaultName})`)}: `
}

export function noURLWithoutStart(argument: string) {
  return (
    `${getLoggingPrefix('error')} The default ${colors.gray('create')} command doesn't accept a URL.\n` +
    `Use ${colors.gray('start')} to run an extension from a URL:\n` +
    `${code(`npx extension@latest start ${arg(argument)}`)}`
  )
}

export function notImplemented(argument: string) {
  return (
    `${getLoggingPrefix('error')} The ${arg(argument)} command isn't implemented yet.\n` +
    `${colors.red('Run')} ${code('extension --help')} ${colors.red('to list the available commands.')}`
  )
}

export function programUserHelp() {
  return `\n${getLoggingPrefix('info')} ${colors.underline('Help center for the Extension.js program')}

${'Usage:'} extension [command] [options]

${'Notes'}
- All high-level commands offer their own \`--help\` with usage and flag lists.
- Telemetry is anonymous and privacy-safe by default, see ${code(TELEMETRY_DOCS_URL)} for the full contract.

${'Example'}
- ${code('extension create --help')} outputs information about the "create" command.

${'Available commands'}
${availableCommandsBlock()}

${'Common options'}
- ${code('--browser')} ${arg('<chrome|edge|firefox|chromium|chromium-based|gecko-based|firefox-based>')} Target browser/engine (default: chromium)
- ${code('--profile')} ${arg('<path|boolean>')}        Browser profile configuration
- ${code('--polyfill')} ${arg('[boolean]')}            Bundle the cross-browser polyfill (default: off)
- ${code('--no-telemetry')}                            Disable anonymous telemetry for this run (persistent toggle: ${code('extension telemetry disable')}, or ${code('EXTENSION_TELEMETRY_DISABLED=1')})
- ${code('--ai-help')}                                 Show AI-assistant oriented help and tips
- ${code('--output')} ${arg('<pretty|json>')}          Result format for ${code('--ai-help')} and machine-readable command results (default: pretty)
  ${code('--format')} and ${code('--wait-format')} still work as deprecated aliases of ${code('--output')}
- ${code('--save')} ${arg('[file]')}                   With ${code('--ai-help')}, write the help into the project for a coding agent to read (default: extension-ai-help.md)
- ${code('--help')}                                    Show help output
- ${code('--port')} ${arg('<number>')}                 Development server port (default: 8080, use 0 for OS-assigned)
- ${code('--strict-port')}                             Fail when the port is in use instead of moving to the next free one
- ${code('--host')} ${arg('<address>')}               Dev server host (default: 127.0.0.1, use 0.0.0.0 for Docker/devcontainers)
- ${code('--public-host')} ${arg('<address>')}        Connectable host the browser dials for HMR + reload bridge when it differs from ${code('--host')} (remote/devcontainer, default: the bind host, or 127.0.0.1 when bound to 0.0.0.0)
- ${code('--allowed-hosts')} ${arg('<list>')}         Comma-separated host names the dev server answers besides localhost, IP addresses and ${code('--public-host')} (docker service names, tunnels, *.local)
- ${code('--starting-url')} ${arg('<url>')}            Initial URL to load in browser
- ${code('--silent')} ${arg('[boolean]')}              Suppress console output during build
- ${code('--verbosity')} ${arg('<silent|error|warn|info|debug>')} How much build, dev, start, preview, create and install print (default: info)
  ${code('--silent')} is ${code('--verbosity silent')} and ${code('--debug')} is ${code('--verbosity debug')}. Machine output is never filtered

${'Browser-specific options'}
- ${code('--chromium-binary')} ${arg('<path>')}        Custom Chromium binary path
- ${code('--gecko-binary')}/${code('--firefox-binary')} ${arg('<path>')}           Custom Firefox/Gecko binary path
  Use ${code('flatpak:org.mozilla.firefox')} as the path to launch a Flatpak-installed Firefox
- A binary flag with no ${code('--browser')} runs its own engine (${code('--gecko-binary')} alone runs ${code('gecko-based')}). Beside a ${code('--browser')} of the other engine it fails with ${code('E_INVALID_OPTION')}
- Binary order on every browser: the flag, then ${code('chromiumBinary')} or ${code('geckoBinary')} in the config file, then ${code('CHROME_FOR_TESTING_PATH')}, ${code('CHROMIUM_BINARY')}, ${code('CHROME_BINARY')}, ${code('EDGE_BINARY')} or ${code('FIREFOX_BINARY')}, then the managed install, then the system install
  A flag, config key or variable that names a missing path fails with ${code('E_BROWSER_BINARY_INVALID')} and is named in the message

${'Build options'}
- ${code('--zip')} ${arg('[boolean]')}                 Create ZIP archive of built extension
- ${code('--zip-source')} ${arg('[boolean]')}          Include source files in ZIP
- ${code('--zip-source-include')} ${arg('<globs>')}   Comma-separated globs of files the source ZIP takes even when .gitignore ignores them or they are agent or editor config
- ${code('--zip-source-exclude')} ${arg('<globs>')}   Comma-separated globs of files the source ZIP leaves out
- ${code('--zip-filename')} ${arg('<name>')}           Custom ZIP filename, with the tokens {name}, {version}, {versionName} and {browser}
- ${code('--zip-dir')} ${arg('<path>')}                Folder for the ZIP files, relative to the project root or absolute (default: beside the browser output, in dist)
- ${code('--source-maps')} ${arg('[boolean]')}         Write source maps beside a production build, left out of the ZIP file
- ${code('--out-dir')} ${arg('<path>')}                Write the build to <path>/<browser> instead of dist/<browser>, and ${code('dev')} takes it too
- ${code('--no-addon-lint')}                          Skip the addons.mozilla.org lint of Firefox builds (runs when addons-linter is installed)
- ${code('--no-minify')}                              Ship readable first-party code (the default for ${code('--browser=opera')}, whose store rejects minified code)

${colors.underline('Centralized logger (terminal output)')}
- The manager extension embeds a centralized logger that streams events to the CLI.
- Enable and filter logs directly via ${code('extension dev')} flags:
  - ${code('--logs')} ${arg('<off|error|warn|info|debug|trace>')}    Minimum level (default: off)
  - ${code('--log-context')} ${arg('<list|all>')}                     Contexts: background,content,page,sidebar,popup,options,devtools
  - ${code('--log-format')} ${arg('<pretty|json|ndjson>')}            Output format (default: pretty)
  - ${code('--no-log-timestamps')}                                   Hide ISO timestamps in pretty output
  - ${code('--no-log-color')}                                        Disable color in pretty output
  - ${code('--log-url')} ${arg('<substring|/regex/>')}                Filter by event.url
  - ${code('--log-tab')} ${arg('<id>')}                               Filter by tabId
- Example: ${code('extension dev ./my-ext --logs=debug --log-context=all --log-format=pretty')}

${code('extension --help')}
This command outputs a help file with key command options.

${colors.underline('Path resolution (important)')}
- Leading ${code('/')} in manifest/HTML means extension root (the directory containing ${code('manifest.json')}).
- Relative paths resolve from the ${code('manifest.json')} directory.
- Absolute OS paths are used as-is.

${'AI assistants'}
- For AI-oriented guidance and deeper tips, run ${code('extension --ai-help')}
- For machine-readable AI guidance, run ${code('extension --ai-help --output json')}

 ${'Report issues'}
 - ${colors.underline('https://github.com/extension-js/extension.js/issues/new')}`
}

export function unsupportedBrowserFlag(value: string, supported: string[]) {
  const problem = value
    ? `Unsupported --browser value: ${value}.`
    : '--browser got an empty value.'

  return (
    `${getLoggingPrefix('error')} ${problem}\n` +
    `${colors.red('Choose one of:')} ${supported.join(', ')}${colors.red('.')}`
  )
}

// Plain text for schema-1 envelopes (no ANSI). Scripts match the code; the
// message only explains. Keep install and uninstall wording identical.
export function browserNotInstallablePlain(value: string): string {
  const name = String(value || '')
    .trim()
    .toLowerCase()

  if (
    name === 'safari' ||
    name === 'webkit-based' ||
    name.includes('safari') ||
    name.includes('webkit')
  ) {
    return (
      `There is no Safari binary to install. Safari ships with macOS. ` +
      `Safari builds need the full Xcode app instead (Mac App Store), then ` +
      `run \`extension build --browser safari\`.`
    )
  }

  const display = name || String(value || 'browser')

  return (
    `${display} cannot be installed by Extension.js. ` +
    `This CLI never downloads it. It is located from the system when present. ` +
    `Install it yourself, then run with --browser=${display}. ` +
    `Managed installs cover: chrome, chromium, edge, firefox.`
  )
}

export function browserNotInstallable(value: string): string {
  const name = String(value || '')
    .trim()
    .toLowerCase()

  if (
    name === 'safari' ||
    name === 'webkit-based' ||
    name.includes('safari') ||
    name.includes('webkit')
  ) {
    return (
      `${getLoggingPrefix('error')} There is no Safari binary to install.\n` +
      `${colors.red('Safari ships with macOS. Safari builds need the full Xcode app')} ` +
      `${colors.red('(Mac App Store), then run')} ${code('extension build --browser safari')}${colors.red('.')}`
    )
  }

  const display = name || String(value || 'browser')

  return (
    `${getLoggingPrefix('error')} ${colors.blue(display)} cannot be installed by Extension.js.\n` +
    `${colors.red('This CLI never downloads it. It is located from the system when present.')}\n` +
    `${colors.red('Install it yourself, then run with')} ${code(`--browser=${display}`)}${colors.red('.')}\n` +
    `${colors.red('Managed installs cover:')} chrome, chromium, edge, firefox${colors.red('.')}`
  )
}

export function browserDownloadFailed(browser: string, detail: string): string {
  const name = String(browser || 'browser').trim() || 'browser'
  const body = String(detail || '').trim()

  return (
    `${getLoggingPrefix('error')} Couldn't download ${colors.blue(name)}.\n` +
    (body ? `${colors.red(body)}\n` : '') +
    `${colors.red('Retry, or install')} ${colors.blue(name)} ${colors.red('manually.')}`
  )
}

export function browserInstallNeedsPrivilege(
  browser: string,
  detail: string
): string {
  const name = String(browser || 'browser').trim() || 'browser'
  const body = String(detail || '').trim()

  return (
    `${getLoggingPrefix('error')} Couldn't install ${colors.blue(name)} without a privileged session.\n` +
    (body ? `${colors.red(body)}\n` : '') +
    `${colors.red('Run it in an interactive terminal, or install')} ${colors.blue(name)} ${colors.red('system-wide.')}`
  )
}

export function safariOnlyOption(flags: string[]) {
  return (
    `${getLoggingPrefix('error')} ${flags.map(code).join(', ')} ` +
    `only appl${flags.length === 1 ? 'ies' : 'y'} to Safari targets.\n` +
    `Add ${code('--browser safari')} (or ${code('webkit-based')}).`
  )
}

// Plain text, so the envelope and the terminal carry the same sentence.
export function usageRefusal(message: string): string {
  return `${getLoggingPrefix('error', message)} ${message}`
}

const WHOLE_NUMBER_USE: Record<string, string> = {
  '--wait-timeout': 'Use a whole number of milliseconds, such as 10000.',
  '--parent-pid': 'Use the process id to watch, in digits, such as 4242.',
  '--port':
    'Use a whole number from 0 to 65535, such as 8080. 0 picks a free port.'
}

export function invalidWholeNumberFlag(flag: string, value: string): string {
  return `${flag} got "${value}". ${WHOLE_NUMBER_USE[flag]}`
}

export function projectFolderMissing(folder: string): string {
  return `No project folder at ${folder}.`
}

export function projectFolderMissingHint(command: string): string {
  return `Run \`extension ${command}\` inside your extension project, or pass its path.`
}

export function profileLockedHint(): string {
  return 'Close the browser that has this profile open, or pass --profile <path> to use another one.'
}

export function portUnavailableHint(): string {
  return 'Close the browsers or sessions holding those ports, or pass --port <port> to search from another one.'
}

export function portTakenHint(): string {
  return 'Free the port, pass another --port, or drop --strict-port to let the dev server move to the next free one.'
}

export function waitTimeoutWithoutWait(): string {
  return '--wait-timeout applies only with --wait. Add --wait, or drop --wait-timeout.'
}

export function invalidChoiceValue(
  flag: string,
  value: string,
  choices: readonly string[]
): string {
  const listed = `${choices.slice(0, -1).join(', ')} or ${choices[choices.length - 1]}`

  return `${flag} got "${value}". Use ${listed}.`
}

// Plain text, for the envelope and the terminal alike. Two flags that name
// different levels have no reading that honors both.
export function conflictingVerbosityFlags(
  flag: string,
  level: string,
  otherFlag: string,
  otherLevel: string
): string {
  return `${flag} asks for ${level} and ${otherFlag} asks for ${otherLevel}. Pass --verbosity alone.`
}

export function invalidOutputValue(
  flag: string,
  value: string,
  choices: readonly string[] = ['pretty', 'json']
): string {
  return invalidChoiceValue(flag, value, choices)
}

export function safariOnlyOptionPlain(flags: string[]): string {
  return `${flags.join(', ')} appl${flags.length === 1 ? 'ies' : 'y'} to safari targets only.`
}

// A binary flag names one engine, so beside a --browser of the other engine
// it would run nothing. Plain text, for the envelope and the terminal alike.
export function binaryFlagOtherEngine(
  flag: string,
  engine: string,
  browser: string,
  target: string
): string {
  return `${flag} pins a ${engine} binary, and --browser ${browser} runs no ${engine} browser. Drop --browser to run the binary, or pass --browser ${target}.`
}

export function binaryFlagsNeedBrowser(): string {
  return '--chromium-binary and --gecko-binary each pin a browser, and no --browser says which to run. Pass one of them, or name both with --browser chromium-based,gecko-based.'
}

export const SAFARI_UI_ACTIONS = [
  'enable',
  'button',
  'menu',
  'press',
  'shortcut'
] as const

export function safariUiUnknownAction(action: string) {
  return (
    `${getLoggingPrefix('error')} Can't run ${code(`safari ${action}`)}, it is not a Safari action.\n` +
    `Choose one of ${SAFARI_UI_ACTIONS.map(code).join(', ')}.`
  )
}

export function safariUiMacOnly(platform: string) {
  return (
    `${getLoggingPrefix('error')} Safari's own UI can be read on macOS only, this is ${arg(platform)}.\n` +
    `Run ${code('extension safari')} on a Mac with the Safari app built.`
  )
}

export function safariUiNoBuiltApp(appPath: string) {
  return (
    `${getLoggingPrefix('error')} No Safari app to enable at ${arg(appPath)}.\n` +
    `Run ${code('extension dev --browser safari')} or ${code('extension build --browser safari')} first.`
  )
}

export function safariUiNoShortcut() {
  return (
    `${getLoggingPrefix('error')} The manifest declares no ${code('commands')} shortcut to press.\n` +
    `Pass ${code('--keys <shortcut>')}, for example ${code('--keys Alt+Shift+H')}.`
  )
}

export function safariUiNotListed(bundleId: string) {
  return (
    `${getLoggingPrefix('error')} Safari does not list ${arg(bundleId)} in Settings ▸ Extensions.\n` +
    `Run ${code('extension safari enable')} first, or turn on Allow unsigned extensions in Settings ▸ Developer.`
  )
}

export function safariUiButtonMissing(buttonId: string) {
  return (
    `${getLoggingPrefix('error')} Safari's toolbar has no button ${arg(buttonId)}.\n` +
    `Turn the extension on in Safari ▸ Settings ▸ Extensions, then run again.`
  )
}

export function safariUiFailed(reason: string) {
  return `${getLoggingPrefix('error')} Safari's UI could not be driven: ${reason}`
}

export function safariUiStep(label: string, reading: string, app = 'Safari') {
  return `${getLoggingPrefix('info')} ${app} ${label}: ${reading}.`
}

// The example keeps what the user typed, so the fix reads as theirs.
export function invalidBundleId(bundleId: string): string {
  const label =
    bundleId
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'my-extension'

  return `--bundle-id got "${bundleId}". Use reverse DNS form, such as com.example.${label}.`
}

export function safariCommandNotSupported(
  command: 'dev' | 'preview' | 'start'
) {
  return (
    `${getLoggingPrefix('error')} ${code(command)} can't load an extension into Safari.\n` +
    `Safari loads an extension only from an app it has registered, and that app is ` +
    `enabled by hand once installed.\n` +
    `Its automation route can load a folder but grants no website access, so content ` +
    `scripts never run.\n` +
    `Run a live Safari session: ${code('extension dev --browser safari')}\n` +
    `Or package the app and open it: ${code('extension build --browser safari --open')}\n` +
    `Both need macOS with Xcode, and Safari takes the enable gesture once in Safari ▸ Settings ▸ Extensions.`
  )
}

export function programAIHelp() {
  return `\n${getLoggingPrefix('info')} ${colors.gray('Development tips for extension developers and AI assistants')}

${'Browser-specific configuration'}
- Use browser prefixes in manifest.json for browser-specific fields:
  ${code('{"firefox:manifest_version": 2, "chromium:manifest_version": 3}')}
  This applies manifest v2 to Firefox only, v3 to every Chromium-based browser.
  ${code('chrome:')} and ${code('edge:')} apply only to that one browser.

${'Centralized logger (for AI & CI)'}
- Logs from all contexts are centralized by the manager extension and streamed to the CLI.
- Prefer these flags to control terminal logs during ${code('extension dev')}:
  - ${code('--logs')} ${arg('<off|error|warn|info|debug|trace>')}    Minimum level
  - ${code('--log-context')} ${arg('<list|all>')}                     Contexts to include
  - ${code('--log-format')} ${arg('<pretty|json|ndjson>')}            Pretty for humans, JSON for machines/NDJSON pipelines
  - ${code('--no-log-timestamps')} ${arg(' ')}                        Disable timestamps (pretty)
  - ${code('--no-log-color')} ${arg(' ')}                             Disable ANSI colors (pretty)
  - ${code('--log-url')} ${arg('<substring|/regex/>')}                Filter by URL
  - ${code('--log-tab')} ${arg('<id>')}                               Filter by tabId
- Good CI pattern: ${code('EXTENSION_DEBUG=1 EXTENSION_AUTO_EXIT_MS=6000 extension dev ./ext --logs=info --log-format=json')}

${'Special folders for entrypoints'}
- Use special folders to handle entrypoints and assets not declared in manifest.json:
- ${colors.underline(code('public/'))}  - Static assets automatically copied to build (resolves to output root)
- ${colors.underline(code('pages/'))}   - HTML files not declared in manifest (e.g., welcome pages)
- ${colors.underline(code('scripts/'))} - JavaScript files not declared in manifest (e.g., executable scripts)

${'Predictable output paths'}
- Core HTML destinations are standardized across browsers so you can reference them safely in code/tests:
  - ${code('devtools_page')} → ${code('devtools/index.html')}
  - ${code('sidebar_action.default_panel')} (MV2) and ${code('side_panel.default_path')} (MV3) → ${code('sidebar/index.html')}
  - ${code('options_ui.page')} and ${code('options_page')} → ${code('options/index.html')}
  - ${code('background.page')} → ${code('background/index.html')}
  - ${code('action.default_popup')}, ${code('browser_action.default_popup')}, ${code('page_action.default_popup')} → ${code('action/index.html')}
  - A page whose authored path your code holds as a string (a ${code('sender.url')} or ${code('location')} check) also ships at that path, and the built manifest opens it there.
- Other predictable outputs:
  - ${code('chrome_url_overrides.*')} → ${code('chrome_url_overrides/<key>.html')}
  - ${code('content_scripts[n].js/css')} → ${code('content_scripts/content-<n>.{js,css}')}
  - ${code('sandbox.pages[]')} → ${code('sandbox/page-<n>.html')}
  - ${code('user_scripts.api_script')} → ${code('user_scripts/api_script.js')}
  - ${code('icons/*')} → ${code('icons/')} (feature-specific icon folders preserved where applicable)

${'Public & special folders (output behavior)'}
- ${colors.underline(code('public/'))} is the web root in output. Authors can use ${code('/foo')}, ${code('/public/foo')}, ${code('public/foo')}, or ${code('./public/foo')} and they all emit as ${code('dist/<browser>/foo')}.
- ${colors.underline(code('pages/'))} files emit as ${code('pages/<name>.html')}. Relative assets referenced inside page HTML are emitted under ${code('assets/')} preserving relative structure, public-root URLs are preserved.
- ${colors.underline(code('scripts/'))} files emit as ${code('scripts/<name>.js')} with extracted CSS when applicable.

${'Environment variables'}
- Use ${code(arg('EXTENSION_PUBLIC_*'))} prefix for variables accessible in extension code
- Supported in both ${code('process.env')} and ${code('import.meta.env')}
- Environment file priority: ${colors.underline(code(arg('.env.{browser}.{mode}')))} > ${colors.underline(code(arg('.env.{browser}')))} > ${colors.underline(code(arg('.env.{mode}')))} > ${colors.underline(code(arg('.env')))}
- Example: ${code(arg('EXTENSION_PUBLIC_API_URL=https://api.example.com'))}
- Every ${code(arg('EXTENSION_PUBLIC_*'))} value is written into the built JavaScript that every user and store review can read. Never put an API key, token, password or other secret behind the prefix, keep it on a server the extension calls

${'Available templates'}
${TEMPLATE_GROUPS.map(
  (group) =>
    `- ${colors.green(group.title)} ${arg(`(${group.summary})`)}: ${group.templates
      .map((template) => code(template))
      .join(', ')}`
).join(
  '\n'
)}${TEMPLATE_ALIASES.length > 0 ? `\n- ${colors.green('Alias')}: ${TEMPLATE_ALIASES.map((alias) => `${code(alias.name)} ${arg(alias.note)}`).join(', ')}` : ''}
- ${code(DEFAULT_TEMPLATE)} is the default when ${code('--template')} is omitted.${BUNDLED_TEMPLATES.includes(DEFAULT_TEMPLATE) ? ' It ships inside the CLI and needs no network.' : ''}
- Every other name is downloaded from ${code(TEMPLATE_CATALOG_URL)} at create time. A GitHub or ZIP URL works in place of a name.
- A name that is neither on this list nor an ${colors.green('Alias')} above fails with ${code('TemplateNotFoundError')}. Run ${code('extension create --help')} for the same list.

${'Webpack/Rspack configuration'}
- Create ${colors.underline(code(arg('extension.config.js')))} for custom webpack configuration
- Function receives base config, return modified config
- Supports all webpack/rspack loaders and plugins
- Example:
  ${code('export default {')}
  ${code('  config: (config) => {')}
  ${code("    config.module.rules.push({ test: /\\.svg$/, use: ['@svgr/webpack'] })")}
  ${code('    return config')}
  ${code('  }')}
  ${code('}')}

${'Managed dependencies (important)'}
- ${colors.green('Do not add')} packages that ${colors.blue('Extension.js')} already ships in its own toolchain.
- The guard only triggers when a managed package is declared in your ${code('package.json')} ${colors.gray('and')} is imported (as a module specifier) in your ${colors.underline(code('extension.config.js'))}.
- In that case, the program will ${colors.red('print an error and abort')} to avoid version conflicts.
- Remove the duplicate from your project ${code('package.json')} or avoid referencing it in ${colors.underline(code('extension.config.js'))} and rely on the built-in version instead.
- If you truly need a different version, open an issue so we can evaluate a safe upgrade.

${'Framework-specific configuration'}
- Create ${colors.underline(code(arg('vue.loader.js')))} for Vue-specific loader configuration
- Create ${colors.underline(code(arg('svelte.loader.js')))} for Svelte-specific loader configuration
- Automatically detected and used by Extension.js
- Example svelte.loader.js:
  ${code('module.exports = {')}
  ${code('  preprocess: require("svelte-preprocess")({')}
  ${code('    typescript: true')}
  ${code('  })')}
  ${code('}')}

${'Hot Module Replacement (HMR)'}
- Automatically enabled in development mode
- CSS changes trigger automatic style updates
- React components fast-refresh, Svelte components hot-update
- Preact and Vue rebuild with a live reload (component state resets)
- Content scripts automatically re-inject on changes
- Service workers, _locales and manifest changes reload the extension

${'Non-destructive testing in CI'}
- Pass a local template folder with ${code('extension create --template <directory>')} to create without the network.
- Reuse Playwright's Chromium via ${code('--chromium-binary')} path when available.
- Set ${code(arg('EXTENSION_AUTO_EXIT_MS'))} and ${code(arg('EXTENSION_FORCE_KILL_MS'))} for non-interactive dev, start and preview sessions.

${'File watching & HMR examples'}
- Content script JS/TS changes trigger reinjection, CSS changes update styles live.
- For watch-source HTML prints, update a visible string in ${code('content/scripts.*')} and assert it appears in stdout.

${'Troubleshooting'}
- Use ${code('--silent true')} during builds to reduce noise, logs still surface errors.
- Use ${code('--verbosity')} ${arg('<silent|error|warn|info|debug>')} on build, dev, start, preview, create and install to choose how much prints. ${code('silent')} keeps only the message of a failure that ends the run, and ${code('--output json')} frames, ${code('ready.json')} and ${code('events.ndjson')} stay complete at every level.
- When ports conflict, pass ${code('--port 0')} to auto-select an available port.
- In Docker/devcontainers, pass ${code('--host 0.0.0.0')} so the dev server is reachable from the host.

${'Non-interactive / auto mode (CI)'}
- Set ${code(arg('EXTENSION_AUTO_EXIT_MS'))} to enable self-termination after N milliseconds.
  Useful when ${code('pnpm extension dev')} would otherwise hang under Rspack watch.
  ${code('extension start')} and ${code('extension preview')} read it too: the browser they launched closes and the command exits 0.
  Example: ${code(arg('EXTENSION_AUTO_EXIT_MS=6000'))} pnpm extension dev ./templates/react --browser chrome --starting-url ${arg('https://example.com')}
- Optional: ${code(arg('EXTENSION_FORCE_KILL_MS'))} to hard-exit N ms after start (default: a few seconds after the auto-exit deadline, enough for the browser to close). It exits 1 when it cuts an auto-exit teardown short, and 0 when it is set below the auto-exit deadline.

${'Docker / Devcontainers / Codespaces'}
- Use ${code('--host 0.0.0.0')} to bind the dev server on all interfaces so HMR is reachable from the host.
- Use ${code('--no-browser')} inside the container and load the extension manually from ${code('dist/<browser>/')} in your host browser.
- Chromium sandbox flags (${code('--no-sandbox')}) are added automatically when Docker, Podman, devcontainers, or Codespaces are detected.
- File watching uses native file events by default, which keeps rebuilds fast.
- Set ${code(arg('EXTENSION_WATCH_POLL=true'))} to poll instead when native events do not fire,
  as in a container, a virtual machine, or a network or bind mount.
  Tune it with ${code(arg('EXTENSION_WATCH_POLL_INTERVAL'))} (default 1000 ms).
- Example: ${code('extension dev ./my-ext --host 0.0.0.0 --no-browser --port 8080')}

${'Flatpak Firefox'}
- Use ${code('--gecko-binary flatpak:org.mozilla.firefox')} (or ${code('--firefox-binary')}) to launch a Flatpak-installed Firefox.
- Extension.js rewrites the binary path to ${code('flatpak run')} with the correct filesystem grants automatically.

${'Cross-browser compatibility'}
- Chromium 148 and later, Firefox and Safari have ${code('browser.*')} natively, so the polyfill is off by default
- Use ${code('--polyfill')} to bundle webextension-polyfill for an older Chromium, or for a Chromium below 152 when the manifest declares a ${code('devtools_page')}
- Automatically handles browser API differences
- Supports Chrome, Edge, Firefox with single codebase`
}

export type ProgramAIHelpJSON = {
  version: string
  commands: Array<{
    name: CommandName
    summary: string
    supportsSourceInspection: boolean
  }>
  globalOptions: Array<{
    name: string
    values?: string[]
    default?: string
    description: string
  }>
  templates: {
    default: string
    bundled: string[]
    catalogUrl: string
    corpus: {repo: string; ref: string}
    names: string[]
    groups: Array<{title: string; summary: string; templates: string[]}>
    aliases?: Array<{name: string; resolvesTo: string; note: string}>
    notes: string[]
  }
  capabilities: {
    logger: {
      levels: string[]
      formats: string[]
      notes: string[]
    }
    managedDependencies: {
      enforcement: string
      trigger: string
      action: string
    }
    readyContract: {
      readyPath: string
      eventsPath: string
      waitFlag: string
      statuses: string[]
      readyFields: string[]
      eventTypes: string[]
      notes: string[]
    }
    dockerAndContainers: {
      hostFlag: string
      sandboxDetection: string[]
      notes: string[]
    }
  }
  examples: string[]
}

export function programAIHelpJSON(version: string): ProgramAIHelpJSON {
  return {
    version,
    // `summary` stays the description alone: `detail` is help-center copy and
    // adding it here would move a published --ai-help value.
    commands: COMMANDS.map((spec) => ({
      name: spec.name,
      summary: spec.description,
      supportsSourceInspection: spec.supportsSourceInspection
    })),
    globalOptions: [
      {
        name: '--ai-help',
        description: 'Show AI-assistant oriented help and tips'
      },
      {
        name: '--output',
        values: ['pretty', 'json'],
        default: 'pretty',
        description:
          'Result format for --ai-help (--format is a deprecated alias)'
      },
      {
        name: '--save',
        description:
          'With --ai-help, write the help to a file in the project instead of printing it. Takes an optional file path. Defaults to extension-ai-help.md, or extension-ai-help.json with --output json.'
      },
      {
        name: '--verbosity',
        values: ['silent', 'error', 'warn', 'info', 'debug'],
        default: 'info',
        description:
          'How much build, dev, start, preview, create and install print. silent keeps only the message of a failure that ends the run. --silent equals silent and --debug equals debug, and a flag that names a different level beside it fails with E_INVALID_OPTION. Also the verbosity key of a commands block in extension.config.js, which a flag overrides. Machine output (--output json frames, ready.json, events.ndjson) is never filtered.'
      },
      {
        name: '--no-telemetry',
        description:
          'Disable anonymous telemetry for this run. Persistent toggle: `extension telemetry disable`. Hard override: `EXTENSION_TELEMETRY_DISABLED=1`.'
      },
      {
        name: '--browser',
        values: [
          'chrome',
          'edge',
          'firefox',
          'chromium',
          'chromium-based',
          'gecko-based',
          'firefox-based'
        ],
        default: 'chromium',
        description: 'Target browser/engine'
      },
      {
        name: '--port',
        default: '8080',
        description:
          'Development server port (use 0 for OS-assigned available port)'
      },
      {
        name: '--strict-port',
        default: 'off',
        description:
          'Fail with E_PORT_TAKEN when the port is in use instead of moving to the next free one. Also commands.dev.strictPort in extension.config.js'
      },
      {
        name: '--host',
        default: '127.0.0.1',
        description:
          'Dev server host address (use 0.0.0.0 for Docker/devcontainers)'
      },
      {
        name: '--public-host',
        default: 'bind host (127.0.0.1 when bound to 0.0.0.0)',
        description:
          'Connectable host the browser dials for HMR + the reload bridge when it differs from the bind host (remote/devcontainer)'
      },
      {
        name: '--allowed-hosts',
        default: 'none',
        description:
          'Comma-separated host names the dev server answers besides localhost, IP addresses and --public-host (docker service names, tunnels, *.local). Also commands.dev.allowedHosts in extension.config.js'
      }
    ],
    templates: {
      default: DEFAULT_TEMPLATE,
      bundled: [...BUNDLED_TEMPLATES],
      catalogUrl: TEMPLATE_CATALOG_URL,
      corpus: {repo: TEMPLATE_CORPUS_REPO, ref: TEMPLATE_CORPUS_REF},
      names: listTemplates(),
      groups: TEMPLATE_GROUPS.map((group) => ({
        title: group.title,
        summary: group.summary,
        templates: [...group.templates]
      })),
      // Omitted while empty, the same reason the pretty listing drops the
      // Aliases heading: advertising a redirection mechanism with no entries
      // teaches agents to rely on something that resolves nothing.
      ...(TEMPLATE_ALIASES.length > 0 && {
        aliases: TEMPLATE_ALIASES.map((alias) => ({...alias}))
      }),
      notes: [
        `extension create <name> with no --template scaffolds ${DEFAULT_TEMPLATE}`,
        'every name in bundled[] ships inside the CLI package and scaffolds offline. Every other name downloads the examples archive at create time',
        'a GitHub URL or a ZIP URL is accepted in place of a catalog name',
        'a name outside names[] fails with TemplateNotFoundError and creates nothing, except a name listed in aliases[], which scaffolds its resolvesTo entry',
        `names[] is generated from ${TEMPLATE_CORPUS_REPO} at corpus.ref, the exact commit this CLI version downloads, so it is what this version can scaffold and not the current contents of the catalog repository`
      ]
    },
    capabilities: {
      logger: {
        levels: ['off', 'error', 'warn', 'info', 'debug', 'trace', 'all'],
        formats: ['pretty', 'json', 'ndjson'],
        notes: [
          'centralized logger streams logs from multiple extension contexts',
          '--logs defaults to off unless explicitly enabled'
        ]
      },
      managedDependencies: {
        enforcement: 'guarded',
        trigger:
          'when managed packages are declared in package.json and imported as a module specifier in extension.config',
        action: 'print an error and abort'
      },
      readyContract: {
        readyPath: 'dist/extension-js/<browser>/ready.json',
        eventsPath: 'dist/extension-js/<browser>/events.ndjson',
        waitFlag:
          '--wait blocks until ready.json reports ready (or error) then exits, pair with --output json for machine output (--wait-format is a deprecated alias)',
        statuses: ['starting', 'ready', 'error', 'stopped'],
        readyFields: [
          'status',
          'command',
          'browser',
          'runId',
          'startedAt',
          'distPath',
          'manifestPath',
          'port',
          'pid',
          'ts',
          'compiledAt',
          'errors'
        ],
        eventTypes: [...READY_EVENT_TYPES],
        notes: [
          'ready.json is written atomically by the build (dev/start) on each compile',
          'start with a browser to launch stays on starting, with compiledAt set, until the launch passed its binary checks, so --wait keeps waiting and reports a refused pin as that refusal',
          'events.ndjson is reset at every run start and appends entries with runId, durationMs and errorCount for that run only, join on runId across runs',
          'dev --browser safari holds one safaridriver session beside the app and stamps webdriverPort and webdriverSessionId, or webdriverUnavailableReason when Safari automation is off, attach to that session instead of opening a second',
          'dev --browser safari stamps a safari object with enableAttempted, step, enabled, listed, otherWebsites, switchId and reason, so whether the switch in Safari Settings is on and why the enable step stopped is read there, never from the session log',
          'dev stamps reloadedAt, reloadKind (full, background, content, page, safari-resync) and reloadLabel each time it applies a reload after a compile, so the reload of a compile is live once reloadedAt is later than the compiledAt of that compile, and a compile that reloads nothing leaves the stamp as it was',
          'a Chromium dev session whose CDP wire failed after launch stays ready and stamps cdpFaultCode and cdpFaultMessage, the ready frame under --output json carries the same fault as a coded warning, reload and HMR cannot attach until it is fixed',
          '--wait requires a local project path (remote URLs are not supported)',
          'consumers should verify pid liveness and recency before trusting a contract',
          'a build-failed or compile-failed frame under --output json lists each diagnostic in error.details as {code?, message, file?, line?, column?, severity, name?}, errors first, capped at twenty with truncated: true when cut'
        ]
      },
      dockerAndContainers: {
        hostFlag: '--host 0.0.0.0 binds the dev server to all interfaces',
        sandboxDetection: [
          '/.dockerenv',
          '/run/.containerenv',
          'REMOTE_CONTAINERS=true',
          'CODESPACES=true',
          'container env var'
        ],
        notes: [
          'Use --no-browser inside the container and load dist/<browser>/ in the host browser',
          'File watching uses native file events by default',
          'Set EXTENSION_WATCH_POLL=true to poll instead when native events do not fire, as in a container, a virtual machine, or a network or bind mount',
          'EXTENSION_WATCH_POLL_INTERVAL sets the poll interval in ms (default 1000)',
          '--no-sandbox is added automatically when a container environment is detected'
        ]
      }
    },
    examples: [
      'extension --ai-help',
      'extension --ai-help --output json',
      'extension dev ./my-ext --logs=info --log-format=json',
      'extension dev ./my-ext --host 0.0.0.0 --no-browser',
      'extension dev ./my-ext --wait --browser=chromium --output json',
      'extension start ./my-ext --wait --browser=chromium --output json',
      'extension dev ./my-ext --gecko-binary flatpak:org.mozilla.firefox',
      'extension install chromium',
      'extension install --where',
      'extension uninstall --where',
      'extension uninstall --all'
    ]
  }
}

export function invalidAIHelpFormat(value: string) {
  // A flag right after --output is the next option, not a value it was given.
  const missing = value === '' || value.startsWith('-')
  const label = missing
    ? `Missing value for ${code('--output')}.`
    : `Can't use ${colors.red(String(value))} as a value for ${code('--output')}.`

  return (
    `${getLoggingPrefix('error')} ${label}\n` +
    `${colors.red('Pass')} ${arg('pretty')} ${colors.red('or')} ${arg('json')}${colors.red(', for example')} ${code('extension --ai-help --output json')}${colors.red('.')}`
  )
}

export function aiHelpSaved(file: string) {
  return (
    `${getLoggingPrefix('success')} Saved the AI help to ${colors.underline(file)}\n` +
    `Point your coding agent at that file. Run the command again after an upgrade to refresh it.`
  )
}

export function aiHelpSaveFailed(file: string, reason: string) {
  return (
    `${getLoggingPrefix('error')} Can't save the AI help to ${colors.underline(file)}\n` +
    `${colors.red(reason)}`
  )
}

export function removedNoRunnerFlag() {
  return (
    `${getLoggingPrefix('error')} ${code('--no-runner')} was removed.\n` +
    `Use ${code('--no-browser')} instead.`
  )
}

export function deprecatedOutputAlias(flag: string) {
  return (
    `${getLoggingPrefix('warn')} ${code(flag)} is deprecated and maps to ${code('--output')}.\n` +
    `Pass ${code('--output')} ${arg('<pretty|json>')} instead.`
  )
}

// The surface as a reader names it. The CLI word is the argument the user
// typed, the noun is what the browser shows.
const OPEN_SURFACE_NOUN: Record<string, string> = {
  popup: 'popup',
  options: 'options page',
  sidebar: 'side panel',
  action: 'action popup'
}

// Firefox has no side panel: the same surface is its sidebar.
function openSurfaceNoun(surface: string, engine?: string): string {
  if (surface === 'sidebar' && engine === 'firefox') return 'sidebar'

  return OPEN_SURFACE_NOUN[surface] || surface
}

function openSurfaceAction(surface: string, engine?: string): string {
  return surface === 'command'
    ? 'trigger the command'
    : `open the ${openSurfaceNoun(surface, engine)}`
}

function asSentence(text: string): string {
  const trimmed = text.trim()
  const capitalized = trimmed.charAt(0).toUpperCase() + trimmed.slice(1)

  return capitalized.endsWith('.') ? capitalized : `${capitalized}.`
}

function listenerCount(count: number, event: string): string {
  return `${count} ${event} ${count === 1 ? 'listener' : 'listeners'}`
}

export function openedSurface(surface: string) {
  return `${getLoggingPrefix('success')} Opened the ${openSurfaceNoun(surface)}.`
}

export function surfaceAlreadyOpen(surface: string) {
  return `${getLoggingPrefix('success')} The ${openSurfaceNoun(surface)} is already open.`
}

export function openedActionPopup(manifestKey: string) {
  return `${getLoggingPrefix('success')} Opened the ${manifestKey} popup.`
}

export function replayedActionClick(listeners: number, manifestKey?: string) {
  const event = manifestKey ? `${manifestKey} onClicked` : 'onClicked'

  return `${getLoggingPrefix('success')} Replayed ${listenerCount(listeners, event)} without a user gesture.`
}

export function replayedCommand(listeners: number, command?: string) {
  const name = command ? ` for ${arg(command)}` : ''

  return `${getLoggingPrefix('success')} Replayed ${listenerCount(listeners, 'onCommand')}${name} without a user gesture.`
}

export function openSurfaceWarning(warning: string) {
  return `${getLoggingPrefix('warn', warning)} ${asSentence(warning)}`
}

// Some refusals already name the engine, as their subject or as a closing
// note, so a note after them would say it a second time on the same line.
export function alreadyNamesEngine(reason: string, engine: string): boolean {
  const text = reason.toLowerCase().trim().replace(/\.$/, '')
  const name = engine.toLowerCase()

  if (text.startsWith(`${name} `)) return true

  return [
    `engine: ${name}`,
    `(engine: ${name})`,
    `engine ${name}`,
    `(engine ${name})`
  ].some((mention) => text.endsWith(mention))
}

function engineNoteFor(reason: string, engine?: string): string {
  if (!engine || alreadyNamesEngine(reason, engine)) return ''

  return arg(` (engine ${engine})`)
}

export function openSurfaceFailed(
  surface: string,
  reason: string,
  engine?: string,
  remedy?: string
) {
  const engineNote = engineNoteFor(reason, engine)

  return [
    `${getLoggingPrefix('error')} Can't ${openSurfaceAction(surface, engine)}.`,
    `${fmt.label('REASON')} ${fmt.val(reason)}${engineNote}`,
    remedy
  ]
    .filter(Boolean)
    .join('\n')
}

export function navigateFailed(
  url: string,
  reason: string,
  engine?: string,
  remedy?: string
) {
  const engineNote = engineNoteFor(reason, engine)

  return [
    `${getLoggingPrefix('error')} Can't navigate a tab to ${fmt.val(url)}`,
    `${fmt.label('REASON')} ${fmt.val(reason)}${engineNote}`,
    remedy
  ]
    .filter(Boolean)
    .join('\n')
}

export function navigatedTab(
  url: string,
  tabId: number | null,
  created: boolean
) {
  const where =
    tabId == null
      ? 'a tab'
      : `${created ? 'new ' : ''}tab ${fmt.val(String(tabId))}`

  return `${getLoggingPrefix('success')} Navigated ${where} to ${fmt.val(url)}`
}

export function openSurfaceGestureStep(surface: string): string {
  return `Click the extension's toolbar entry, or its row in the extensions menu, to open the ${openSurfaceNoun(surface)}.`
}

// The browser is too old for the click. Chrome is a managed download, so the
// way out needs no system update.
export function openSurfaceNeedsNewerChromiumStep(surface: string): string {
  return `Run the session with --browser=chrome (extension install chrome fetches it), or update this browser to Chromium 149 or later. Until then, click the extension's toolbar entry to open the ${openSurfaceNoun(surface)}.`
}

export function openSurfaceNeedsGesturePlain(surface: string): string {
  return `Chromium opens the ${openSurfaceNoun(surface)} only in response to a user gesture, so extension open ${surface} can't open it from the command line.`
}

// The debugger's simulated toolbar click could not be sent, so the gesture
// rule stands and the reason says why the click did not go through.
export function openSurfaceClickFailedPlain(
  surface: string,
  reason: string
): string {
  return `${openSurfaceNeedsGesturePlain(surface).replace(/\.$/, '')} without the simulated toolbar click, and that click failed: ${reason}.`
}

const ACTIVE_TAB_GRANTED_LINE =
  'Like a real click, it granted activeTab on that tab.'

export function openedWithToolbarClick(
  surface: string,
  tabUrl: string,
  activeTabGranted: boolean
): string[] {
  return [
    `${getLoggingPrefix('success')} Opened the ${openSurfaceNoun(surface)} on ${fmt.val(tabUrl)} with a simulated toolbar click.`,
    ...(activeTabGranted ? [ACTIVE_TAB_GRANTED_LINE] : [])
  ]
}

export function clickFiredOnClicked(
  event: string,
  tabUrl: string,
  activeTabGranted: boolean
): string[] {
  return [
    `${getLoggingPrefix('success')} The simulated toolbar click on ${fmt.val(tabUrl)} fired ${code(event)}. The action has no popup, so no popup opened.`,
    ...(activeTabGranted ? [ACTIVE_TAB_GRANTED_LINE] : [])
  ]
}

// The click was sent and a declared popup never showed. It is not said to
// have fired onClicked: a popup can load late or be cleared at runtime.
export function clickShowedNoPopupPlain(tabUrl: string, waitedMs: number) {
  const waited =
    waitedMs > 0 ? ` within ${Math.round(waitedMs / 100) / 10} seconds` : ''

  return `The simulated toolbar click was sent on ${tabUrl}, and the popup the manifest declares did not appear${waited}.`
}

export function clickShowedNoPopupStep(): string {
  return 'The click did go through, so a second one would close a popup that opened late. Read extension logs for an error in the popup page, and check whether the extension cleared the popup with action.setPopup.'
}

export function clickShowedNoPopup(tabUrl: string, waitedMs: number): string[] {
  return [
    `${getLoggingPrefix('warn')} ${clickShowedNoPopupPlain(tabUrl, waitedMs)}`,
    clickShowedNoPopupStep()
  ]
}

export function clickClosedPopup(tabUrl: string): string[] {
  return [
    `${getLoggingPrefix('success')} The simulated toolbar click on ${fmt.val(tabUrl)} closed the popup, which was already open. Run the command again to open it.`
  ]
}

export function clickLeftPopupOpen(tabUrl: string): string[] {
  return [
    `${getLoggingPrefix('success')} The popup was already open on ${fmt.val(tabUrl)}, and the simulated toolbar click left it open.`
  ]
}

export function clickToggledSidePanel(
  tabUrl: string,
  closed: boolean,
  activeTabGranted: boolean
): string[] {
  const what = closed
    ? 'closed the side panel, which was already open. Run the command again to open it.'
    : 'opened the side panel. No popup opened.'

  return [
    `${getLoggingPrefix('success')} The simulated toolbar click on ${fmt.val(tabUrl)} ${what}`,
    ...(activeTabGranted ? [ACTIVE_TAB_GRANTED_LINE] : [])
  ]
}

export function optionsPageNotDeclaredStep(): string {
  return 'Add an options_ui entry (or options_page) to manifest.json, then run extension open options again.'
}

export function optionsPageNotDeclaredPlain(): string {
  return 'This extension has no options page: its manifest declares neither options_ui nor options_page, so extension open options has nothing to open.'
}

export function optionsPageNotDeclared() {
  return (
    `${getLoggingPrefix('error')} This extension has no options page: its manifest declares neither ${code('options_ui')} nor ${code('options_page')}, so ${code('extension open options')} has nothing to open.\n` +
    optionsPageNotDeclaredStep()
  )
}

export function actionNotDeclaredStep(surface: string): string {
  return `Add an action key (browser_action on Manifest V2)${surface === 'popup' ? ' with a default_popup' : ''} to manifest.json, then run extension open ${surface} again.`
}

export function actionNotDeclaredPlain(surface: string): string {
  return `This extension has no toolbar action: its manifest declares none of action, browser_action or page_action, so extension open ${surface} has nothing to open.`
}

export function actionNotDeclared(surface: string) {
  return (
    `${getLoggingPrefix('error')} This extension has no toolbar action: its manifest declares none of ${code('action')}, ${code('browser_action')} or ${code('page_action')}, so ${code(`extension open ${surface}`)} has nothing to open.\n` +
    actionNotDeclaredStep(surface)
  )
}

export function openSurfaceNeedsGesture(surface: string) {
  return (
    `${getLoggingPrefix('error')} Chromium opens the ${openSurfaceNoun(surface)} only in response to a user gesture, so ${code(`extension open ${surface}`)} can't open it from the command line.\n` +
    openSurfaceGestureStep(surface)
  )
}

export function doctorHeader(
  browser: string,
  passes: number,
  total: number,
  notApplicable = 0
): string {
  const aside = notApplicable ? `, ${notApplicable} not applicable` : ''

  return `doctor (${browser}), ${passes}/${total} checks passed${aside}`
}

export function doctorRemedy(check: string, remediation: string): string {
  return `\n${check}: ${remediation}`
}

function sessionOnPort(browser: string, port?: number): string {
  return port ? `for ${browser} on port ${port}` : `for ${browser}`
}

export function controlDisabledInSessionPlain(
  browser: string,
  port: number | undefined,
  flag: string
): string {
  return (
    `The dev session ${sessionOnPort(browser, port)} refused the controller because control is off in that session. ` +
    `Restart the dev session with ${flag} to turn it on, or run extension doctor when a session started with ${flag} still answers this way.`
  )
}

export function controlDisabledInSession(
  browser: string,
  port: number | undefined,
  flag: string
) {
  return (
    `${getLoggingPrefix('error')} The dev session ${sessionOnPort(browser, port)} refused the controller because control is off in that session.\n` +
    `Restart the dev session with ${code(flag)} to turn it on, or run ${code('extension doctor')} when a session started with ${code(flag)} still answers this way.`
  )
}

export function noBrowserNotSupportedForCommand(command?: string) {
  return (
    `${getLoggingPrefix('error')} ${code(
      '--no-browser'
    )} is only supported for ${code('dev')}, ${code('start')}, and ${code(
      'preview'
    )}.\n` + `${fmt.label('GOT')} ${code(command || '(none)')}`
  )
}

// The control channel rides on the browser the command opens, so a run that
// opens none cannot carry it. Plain text: the frame and stderr share it.
export function controlNeedsBrowser(command: string) {
  return (
    `--no-browser cannot be combined with --allow-control or --allow-eval on ${command}.\n` +
    'The control channel is carried by the browser this command opens, and --no-browser opens none. Drop --no-browser, or drop --allow-control and --allow-eval.'
  )
}

// What a json caller reads when it names no command, and the same line as
// the terminal prints it. A person with no command gets the help.
export function noCommandGivenText() {
  return 'No command was given. Run extension --help to see the commands.'
}

export function noCommandGiven() {
  return usageRefusal(noCommandGivenText())
}

// --wait only reads the ready contract, it never starts a server, so pairing
// it with --no-browser waits on a file nothing in that run writes.
export function noBrowserWithWait(command: string) {
  return (
    `${getLoggingPrefix('error')} ${code('--no-browser')} and ${code(
      '--wait'
    )} cannot run in the same process.\n` +
    `${code('--no-browser')} runs the server without a browser, and ${code(
      '--wait'
    )} only reads the ready contract another process writes.\n` +
    `${fmt.label('RUN')} ${code(`extension ${command} --no-browser`)}\n` +
    `${fmt.label('THEN')} ${code(
      `extension ${command} --wait --output json`
    )} in a second process`
  )
}

// Carries the channel glyph on purpose: the top-level sink prints a message
// that already has one verbatim, which is what keeps the stack trace out.
export function waitModeFailed(failure: {message: string; hint: string}) {
  const label = failure.message.trim()
  const sentence = /[.!?]$/.test(label) ? label : `${label}.`

  return `${getLoggingPrefix('error', sentence)} ${sentence}\n${colors.yellow(failure.hint)}`
}
