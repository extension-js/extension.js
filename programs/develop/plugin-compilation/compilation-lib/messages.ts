//  ██████╗ ██████╗ ███╗   ███╗██████╗ ██╗██╗      █████╗ ████████╗██╗ ██████╗ ███╗   ██╗
// ██╔════╝██╔═══██╗████╗ ████║██╔══██╗██║██║     ██╔══██╗╚══██╔══╝██║██╔═══██╗████╗  ██║
// ██║     ██║   ██║██╔████╔██║██████╔╝██║██║     ███████║   ██║   ██║██║   ██║██╔██╗ ██║
// ██║     ██║   ██║██║╚██╔╝██║██╔═══╝ ██║██║     ██╔══██║   ██║   ██║██║   ██║██║╚██╗██║
// ╚██████╗╚██████╔╝██║ ╚═╝ ██║██║     ██║███████╗██║  ██║   ██║   ██║╚██████╔╝██║ ╚████║
//  ╚═════╝ ╚═════╝ ╚═╝     ╚═╝╚═╝     ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚═╝ ╚═════╝ ╚═╝  ╚═══╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as path from 'node:path'
import colors from 'pintor'
import {prefix} from '../../lib/messaging'
import {collapseHomeDir, displayPath} from '../../lib/paths'

interface CompileReport {
  errors: number
  warnings: number
  // Where the warnings print relative to this line, unset when it follows them.
  warningsListed?: 'below' | 'above and below'
}

const counted = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? '' : 's'}`

export function boring(
  manifestName: string,
  durationMs: number,
  report: CompileReport
) {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')
  const timestamp = colors.gray(`[${hh}:${mm}:${ss}]`)

  const {errors, warnings, warningsListed} = report

  // One glyph across all five channels. Color carries the severity, and a
  // word says it when color is off.
  const arrow =
    errors > 0
      ? prefix('error', 'Error')
      : warnings > 0
        ? prefix('warn', 'Warning')
        : prefix('info')
  const time = `${durationMs} ms`

  // A failed compile never reads as one that went through.
  if (errors > 0) {
    const also =
      warnings > 0 ? ` and ${colors.yellow(counted(warnings, 'warning'))}` : ''
    const status = `failed to compile ${colors.red(
      `with ${counted(errors, 'error')}`
    )}${also}`

    return `${arrow} ${timestamp} ${manifestName} ${status} in ${time}.`
  }

  if (warnings > 0) {
    const status = `compiled ${colors.yellow(
      `with ${counted(warnings, 'warning')}`
    )}`
    const where = warningsListed ? `, listed ${warningsListed}` : ''

    return `${arrow} ${timestamp} ${manifestName} ${status} in ${time}${where}.`
  }

  return `${arrow} ${timestamp} ${manifestName} compiled in ${time}.`
}

export function zipMissingDefaultLocale(
  defaultLocale: string,
  messagesPath: string
) {
  return (
    `ZipPlugin: manifest.json declares default_locale "${defaultLocale}" ` +
    `but ${messagesPath} does not exist. Stores reject packages ` +
    `without their default locale: restore the _locales folder ` +
    `before shipping this zip.`
  )
}

// A folder left out is named, so a source folder that shares the session
// folder's name is never dropped without a word.
export function zipLeftOutSessionFolders(
  kind: 'source' | 'dist',
  folders: string[]
) {
  const one = folders.length === 1
  const archive = kind === 'source' ? 'source zip' : 'extension zip'

  return (
    `${prefix('warn')} The ${archive} left out ${one ? 'a folder' : `${folders.length} folders`} that Extension.js writes while it builds and runs, not part of the extension.\n` +
    `${colors.gray('LEFT OUT')} ${folders.join(', ')}\n` +
    `Delete ${one ? 'it' : 'them'} while no session is running.` +
    (kind === 'source'
      ? ' A folder of your own named extension-js is packed once it holds a package.json.'
      : '')
  )
}

type ZipLeftOutReason =
  | 'key'
  | 'registry'
  | 'registry-outside'
  | 'archive'
  | 'build'
  | 'env'

const ZIP_LEFT_OUT: Record<ZipLeftOutReason, {label: string; why: string}> = {
  key: {
    label: 'KEY FILE',
    why: 'A signing key or a packed extension is never source.'
  },
  registry: {
    label: 'REGISTRY AUTH',
    why: `A registry file is packed once its auth value reads the environment, as in \${NPM_TOKEN}.`
  },
  'registry-outside': {
    label: 'REGISTRY FILE',
    why: 'A registry file above the project folder is never packed, whatever it holds.'
  },
  archive: {
    label: 'OLD ARCHIVE',
    why: 'An archive of an earlier run is not packed into a new one.'
  },
  build: {
    label: 'BUILD OUTPUT',
    why: 'A folder named after a browser inside dist or build that holds a manifest.json is a build.'
  },
  env: {
    label: 'ENV FILE',
    why: 'An env file reaches the output from the public folder. Move it out of there.'
  }
}

// Names the path and the reason, never what a file holds.
export function zipLeftOut(
  kind: 'source' | 'dist',
  entries: Array<{reason: ZipLeftOutReason; path: string}>
) {
  const reasons = (Object.keys(ZIP_LEFT_OUT) as ZipLeftOutReason[]).filter(
    (reason) => entries.some((entry) => entry.reason === reason)
  )
  const lines = reasons.map((reason) => {
    // Sorted here: the walk lists a folder in the order its file system
    // gives, which differs where names differ only by case.
    const paths = entries
      .filter((entry) => entry.reason === reason)
      .map((entry) => entry.path)
      .sort()

    return `${colors.gray(ZIP_LEFT_OUT[reason].label)} ${paths.join(', ')}\n`
  })

  return (
    `${prefix('warn')} The ${kind === 'source' ? 'source zip left out what is not source' : 'extension zip left out what is not part of the extension'}.\n` +
    lines.join('') +
    reasons.map((reason) => ZIP_LEFT_OUT[reason].why).join(' ')
  )
}

export function zipSourceEmpty() {
  return `${prefix('warn')} The source zip holds no files. Every file in the project is ignored or left out.`
}

// A rebuild from the zip fails without these, so the gap is said out loud.
export function zipSourceUnreachable(paths: string[]) {
  const one = paths.length === 1

  return (
    `${prefix('warn')} The source zip does not hold ${one ? 'a path' : `${paths.length} paths`} the build uses from outside the project, so a rebuild from the zip fails.\n` +
    `${colors.gray('NOT PACKED')} ${[...paths].sort().join(', ')}\n` +
    `No folder that is safe to publish holds both the project and ${one ? 'it' : 'them'}. Move ${one ? 'it' : 'them'} into the project or its workspace.`
  )
}

export function zipSourceIncludeUnmatched(patterns: string[]) {
  return (
    `${prefix('warn')} ${colors.yellow('zipSourceInclude')} matched no file for ${patterns.map((pattern) => colors.yellow(pattern)).join(', ')}.\n` +
    `A pattern is read from the project folder, as in ${colors.gray('assets/**')} or ${colors.gray('../../patches/**')}.`
  )
}

export function zipFilenameUnknownTokens(unknown: string[], known: string[]) {
  return (
    `${prefix('warn')} The ZIP file name keeps ${unknown.map((token) => colors.yellow(token)).join(', ')} as written, because ${unknown.length === 1 ? 'it is not a token' : 'they are not tokens'} it knows.\n` +
    `The tokens are ${known.map((token) => colors.gray(`{${token}}`)).join(', ')}.`
  )
}

export function zipPackagingSkipped(reason: string) {
  return `${prefix('debug')} zip      skipped=true reason="${reason}"`
}

// Weakest first, the order the files are merged in.
export function envSelectedFile(envPaths: string[]) {
  return `${prefix('debug')} env      files=${envPaths.join(',') || 'none'}`
}

export function envInjectedPublicVars(count: number) {
  return `${prefix('debug')} env      injected=${count} prefix=EXTENSION_PUBLIC_`
}

export function envValueBreaksJsonAsset(asset: string, names: string[]) {
  return (
    `${colors.yellow(asset)} is not valid JSON after substituting ` +
    `${names.map((name) => colors.yellow(`$${name}`)).join(', ')}.\n` +
    `Quote the placeholder to get a JSON string: ${colors.gray(`"$${names[0]}"`)}. ` +
    `An unquoted placeholder takes the value as written, so the value must be JSON itself.`
  )
}

export function envValueBreaksInlineScript(asset: string, names: string[]) {
  return (
    `An inline script in ${colors.yellow(asset)} no longer parses after substituting ` +
    `${names.map((name) => colors.yellow(`$${name}`)).join(', ')}.\n` +
    `Quote the placeholder to get a string: ${colors.gray(`"$${names[0]}"`)}. ` +
    `An unquoted placeholder takes the value as written, so the value must be JavaScript itself.`
  )
}

// A live session cannot re-read the config file: the loader caches it and the
// merged options are a session-scoped snapshot. Say so instead of compiling
// clean and leaving the author to wonder which build their edit landed in.
export function projectConfigChangedRestartRequired(configPath: string) {
  return (
    `${colors.yellow(displayPath(configPath))} changed. This session keeps ` +
    `running the config it read at startup.\n` +
    `Stop it and run ${colors.blue('extension dev')} again to apply the change.`
  )
}

// The fallback for a watch run with no dev session to restart, where the
// values this build inlined stay the ones read when the compiler was created.
export function envChangedRestartRequired(envPath: string) {
  return (
    `${colors.yellow(displayPath(envPath))} changed. The values this build ` +
    `inlined are the ones read when the compiler started.\n` +
    `Restart the dev server to apply the change.`
  )
}

export function envPublicSecretName(names: string[]) {
  const one = names.length === 1

  return (
    `${names.map((name) => colors.yellow(name)).join(', ')} ` +
    `${one ? 'looks' : 'look'} like ${one ? 'a secret' : 'secrets'}, and every ` +
    `${colors.yellow('EXTENSION_PUBLIC_*')} value is written into the built ` +
    `JavaScript that every user and every store review can read.\n` +
    `Keep the secret on a server the extension calls, under a name without the ` +
    `${colors.yellow('EXTENSION_PUBLIC_')} prefix. If the value is public by ` +
    `design, such as a Firebase web API key, this warning does not apply to it.`
  )
}

// Names the variable and what it refers to, never a value.
export function envPublicTakesSecret(
  entries: Array<{name: string; file: string; takes: string[]}>
) {
  return (
    entries
      .map(
        ({name, file, takes}) =>
          `${colors.yellow(name)} in ${colors.yellow(file)} takes its value ` +
          `from ${takes.map((taken) => colors.yellow(taken)).join(', ')}, ` +
          `which ${takes.length === 1 ? 'looks like a secret' : 'look like secrets'}.\n`
      )
      .join('') +
    `Every ${colors.yellow('EXTENSION_PUBLIC_*')} value is written into the ` +
    `built JavaScript that every user and every store review can read, and a ` +
    `reference carries the other value in with it.\n` +
    `Keep the secret on a server the extension calls and out of every public ` +
    `variable.`
  )
}

export function envUnresolvedReference(
  unset: Array<{name: string; file: string; missing: string[]}>,
  cycles: Array<Array<{name: string; file: string}>>
) {
  const named = ({name, file}: {name: string; file: string}) =>
    `${colors.yellow(name)} in ${colors.yellow(file)}`

  return (
    cycles
      .map(
        (cycle) =>
          `${cycle.map(named).join(' and ')} ` +
          `${cycle.length === 1 ? 'refers to itself' : 'refer to each other'}, ` +
          `so ${cycle.length === 1 ? 'the value' : 'each value'} is kept as written.\n`
      )
      .join('') +
    unset
      .map(
        (entry) =>
          `${named(entry)} refers to ` +
          `${entry.missing.map((name) => colors.yellow(name)).join(', ')}, ` +
          `which nothing sets, so the reference is kept as written.\n`
      )
      .join('') +
    `Set the variable in an env file or in the shell. For a dollar sign that ` +
    `is only a character, write ${colors.yellow('\\$')} or put the value in ` +
    `single quotes.`
  )
}

// Names the placeholder and the asset, never the value it would have written.
export function envPrivatePlaceholder(
  placeholders: Array<{name: string; assets: string[]}>
) {
  const example = placeholders[0].name.replace(
    /^EXTENSION_/,
    'EXTENSION_PUBLIC_'
  )

  return (
    placeholders
      .map(
        ({name, assets}) =>
          `${colors.yellow(`$${name}`)} in ` +
          `${assets.map((asset) => colors.yellow(asset)).join(', ')} ` +
          `was left as written.\n`
      )
      .join('') +
    `Placeholders in emitted .json and .html files are filled only from ` +
    `${colors.yellow('EXTENSION_PUBLIC_*')} variables, because those files ` +
    `ship to every user.\n` +
    `If the value is meant to ship, rename the variable with that prefix, ` +
    `such as ${colors.yellow(example)}.`
  )
}

// Filling it would decode the file as UTF-8 and write other bytes back.
export function envPlaceholderNotUtf8(assets: string[]) {
  const one = assets.length === 1

  return (
    `${assets.map((asset) => colors.yellow(asset)).join(', ')} ` +
    `${one ? 'holds' : 'hold'} a ${colors.yellow('$EXTENSION_*')} placeholder ` +
    `but ${one ? 'is' : 'are'} not UTF-8 text, so ` +
    `${one ? 'it ships' : 'they ship'} byte for byte and the placeholder ` +
    `is left as written.\n` +
    `Save the file as UTF-8 to have its placeholders filled.`
  )
}

// Names the variable and the file, never the value the file gave it.
export function envReservedName(entries: Array<{name: string; file: string}>) {
  return (
    entries
      .map(
        ({name, file}) =>
          `${colors.yellow(name)} in ${colors.yellow(file)} is reserved for ` +
          `the build target, so the file value is ignored.\n`
      )
      .join('') +
    `The build sets the browser and mode names itself, from the target it ` +
    `compiles for. Use another name for a value of your own.`
  )
}

// The write runs, so the message names what it cannot change: the reads the
// build already replaced with the value.
export function envDefinedNameWritten(
  writes: Array<{read: string; line: number}>
) {
  const first = writes[0].read

  return (
    writes
      .map(
        ({read, line}) =>
          `Line ${line} writes ${colors.yellow(read)}, which the build ` +
          `replaces with its value.\n`
      )
      .join('') +
    `The write reaches the env object at run time, but every read written as ` +
    `${colors.yellow(first)} keeps the build value. Keep a value that changes ` +
    `at run time in a variable of your own.`
  )
}

// A .env layer the build has to read is not a readable file, so its values
// would be missing without a word. The path is the one the author can open.
export function envFileUnreadable(file: string, isDirectory: boolean) {
  const what = isDirectory ? 'is a folder' : 'cannot be read'

  return (
    `${colors.yellow(file)} ${what}, and the build reads every .env file ` +
    `that matches its browser and mode.\n` +
    (isDirectory
      ? `Rename or remove the folder, or turn it into a file of NAME=value lines.`
      : `Give it read permission, or remove it.`)
  )
}

export function envIgnoredFiles(files: string[], mode: string) {
  return `${prefix('debug')} env      ignored=${files.join(',')} mode=${mode}`
}

export function envNoMatchingFile(
  browser: string,
  mode: string,
  presentFiles: string[],
  expectedCandidates: string[],
  publicValuesDefined = false
) {
  const undefinedLine = publicValuesDefined
    ? ''
    : `EXTENSION_PUBLIC_* variables read from code are ` +
      `${colors.yellow('undefined')} in this build.\n`

  return (
    `Found ${presentFiles.map((file) => colors.yellow(file)).join(', ')}, ` +
    `but none match browser ${colors.yellow(browser)} in mode ${colors.yellow(
      mode
    )}.\n` +
    undefinedLine +
    `Rename the file to one of these, in priority order: ` +
    `${expectedCandidates.map((file) => colors.gray(file)).join(', ')}.\n` +
    `Family names apply to every family member, so ` +
    `${colors.yellow('.env.chrome')} also matches ${colors.yellow(
      'chromium'
    )} and ${colors.yellow('edge')} targets.`
  )
}

// Shared by the build error and the require() warning, so both name one fix.
function nodeBuiltinStandInHint(builtin: string) {
  const root = builtin.split('/')[0]

  return (
    `In ${colors.yellow('extension.config.js')}, set ` +
    `${colors.yellow('resolve.fallback')} from the ` +
    `${colors.yellow('config')} hook: ` +
    `${colors.yellow(`{'${root}': false}`)} for an empty module, or the path ` +
    `of a browser polyfill you installed, such as ` +
    `${colors.yellow(`require.resolve('${root}/')`)}. ` +
    `${colors.yellow(`node:${root}`)} and ${colors.yellow(root)} read the ` +
    `same key.`
  )
}

// The upstream text comes first, so the file and the line stay in view.
export function guardedImportDoesNotResolve(request: string, upstream: string) {
  return (
    `${upstream.trim().replace(/^×\s*/, '')}\n` +
    `This ${colors.yellow('import()')} sits in a ${colors.yellow('try')} block, so the code ` +
    `already handles ${colors.yellow(request)} not being there. The build still ` +
    `has to resolve every import it bundles.\n` +
    `To leave this one to the browser, where it fails into the ` +
    `${colors.yellow('catch')}, write ` +
    `${colors.yellow(`import(/* webpackIgnore: true */ '${request}')`)}. ` +
    `To bundle it instead, install ${colors.yellow(request)}.`
  )
}

// The upstream text stops at "Can't resolve 'util'", which reads as a missing
// dependency. It is a Node module, and the answer is a key in the config file.
export function nodeBuiltinHasNoStandIn(
  builtin: string,
  issuer: string,
  stubbed: readonly string[],
  upstream: string
) {
  const from = issuer
    ? ` ${colors.yellow(displayPath(issuer))} imports it.`
    : ''
  const head =
    `The Node.js built-in ${colors.yellow(builtin)} does not exist in a ` +
    `browser, and this build has no stand-in for it.${from}`

  // A name Node answers only with its prefix has no bare key to fall back on.
  if (builtin.startsWith('node:')) {
    return (
      `${head}\nIt has no bare name, so ` +
      `${colors.yellow('resolve.fallback')} cannot reach it. In ` +
      `${colors.yellow('extension.config.js')}, push ` +
      `${colors.yellow(
        `new rspack.NormalModuleReplacementPlugin(/^${builtin}$/, yourModulePath)`
      )} onto ${colors.yellow('config.plugins')} from the ` +
      `${colors.yellow('config')} hook, where ` +
      `${colors.yellow('yourModulePath')} is the absolute path of a module ` +
      `of yours. The hook's second argument carries the class: ` +
      `${colors.yellow('config: (config, {rspack}) => config')}.`
    )
  }

  const stubs =
    stubbed.length > 0
      ? `Only ${stubbed.map((name) => colors.yellow(name)).join(', ')} ` +
        `${stubbed.length === 1 ? 'is' : 'are'} replaced with an empty module. `
      : ''

  return `${head}\n${stubs}${nodeBuiltinStandInHint(builtin)}\n${upstream}`
}

// The upstream text names the exports field and stops, which reads as a
// broken dependency. The answer is another import name or an alias.
export function packageSubpathIsExportedAs(
  upstream: string,
  exportedAs: readonly string[]
) {
  const names = exportedAs.map((name) => colors.yellow(name)).join(' or ')

  return (
    `${upstream.trimEnd()}\n` +
    `The package exports this file as ${names}. Import that name instead.`
  )
}

interface AliasConfigFile {
  name: string
  esm: boolean
  exists: boolean
  hasHook: boolean
}

// Written for the module type the config file is read as, so it runs as
// pasted: a module has no __dirname. A spread would read as an ellipsis.
export function packageSubpathNeedsAlias(
  upstream: string,
  config: AliasConfigFile,
  aliases: ReadonlyArray<{request: string; fileFromConfig: string}>
) {
  const importLine = config.esm
    ? "import {fileURLToPath} from 'node:url'"
    : "const path = require('node:path')"
  const target = (file: string) =>
    config.esm
      ? `fileURLToPath(new URL('./${file}', import.meta.url))`
      : `path.resolve(__dirname, '${file}')`
  const assignment = (indent: string) => [
    `${indent}config.resolve.alias = Object.assign({}, config.resolve.alias, {`,
    ...aliases.map(
      ({request, fileFromConfig}, index) =>
        `${indent}  '${request}': ${target(fileFromConfig)}` +
        (index < aliases.length - 1 ? ',' : '')
    ),
    `${indent}})`
  ]
  const hook = (indent: string) => [
    `${indent}config(config) {`,
    ...assignment(`${indent}  `),
    `${indent}  return config`,
    `${indent}}`
  ]
  const where = colors.yellow(config.name)
  const [intro, lines] = !config.exists
    ? [
        `Create ${where} with:`,
        [
          importLine,
          config.esm ? 'export default {' : 'module.exports = {',
          ...hook('  '),
          '}'
        ]
      ]
    : config.hasHook
      ? [
          `In ${where}, add the first line at the top and the rest inside the config hook, before it returns:`,
          [importLine, ...assignment('')]
        ]
      : [
          `In ${where}, add the first line at the top and the rest inside the object it exports:`,
          [importLine, ...hook('')]
        ]

  return (
    `${upstream.trimEnd()}\n` +
    `An import does not reach this file through the package's exports, so ` +
    `only an alias does. ${intro}\n` +
    lines.map((line) => colors.yellow(line)).join('\n')
  )
}

export function packageSubpathAliasIsAbove(
  upstream: string,
  configName: string,
  firstRequest: string
) {
  return (
    `${upstream.trimEnd()}\n` +
    `Only an alias reaches this file too. The lines for ` +
    `${colors.yellow(configName)} printed with ${colors.yellow(firstRequest)} ` +
    `carry it.`
  )
}

// A Node.js tool in scripts/ that an import() with a computed path reaches.
export function nodeToolingLeftOutOfImport(files: string[]) {
  const one = files.length === 1
  const list = files.map((file) => `  ${colors.yellow(file)}`).join('\n')

  return (
    `${one ? 'A file' : `${files.length} files`} in scripts/ that only ` +
    `Node.js can run ${one ? 'is' : 'are'} left out of the build:\n${list}\n` +
    `An import() with a computed path can name any file of its folder, and ` +
    `${one ? 'this one imports' : 'these import'} a Node.js built-in or ` +
    `read${one ? 's' : ''} the Node.js process, so no browser loads ` +
    `${one ? 'it' : 'them'}. The import gets nothing for ${one ? 'it' : 'them'} ` +
    `and the build goes on. scripts/ leaves the same files out of its ` +
    `entries, where ${colors.blue('exclude')} in extension.config.js names ` +
    `any other file to leave out.`
  )
}

// A require() the bundler could not resolve, left verbatim in the output.
export function unresolvedBareRequire(
  request: string,
  issuer: string,
  builtin: string | undefined
) {
  return (
    `require('${request}')${issuer ? ` in ${issuer}` : ''} does not ` +
    `resolve to any module, so the call is left verbatim in the output. ` +
    `Chrome loads the script anyway. It only throws if that code path ` +
    `runs (vendored pre-bundled libraries often carry dead require() ` +
    `branches). ` +
    (builtin
      ? `It names a Node.js built-in. ` +
        `${nodeBuiltinStandInHint(builtin)} Or set `
      : `Install the package if it's a real dependency, or set `) +
    `EXTENSION_STRICT_REFS=true to make this fail the build.`
  )
}

export function manifestGoneDuringSession(
  manifestPath: string,
  projectDirGone: boolean
) {
  const what = projectDirGone
    ? 'The project directory disappeared during the session.'
    : 'The manifest.json file disappeared during the session.'
  const where = projectDirGone ? path.dirname(manifestPath) : manifestPath

  return (
    `${prefix('error')} ${what}\n` +
    `${colors.gray('NOT FOUND')} ${colors.underline(collapseHomeDir(where))}\n` +
    `The last good build stays loaded. Restore it to keep working, or stop and run ` +
    `${colors.blue('extension dev')} again with the right path.`
  )
}

export function noEntrypointsDetected(port: number) {
  return [
    `${prefix('warn')} The first compilation produced no entrypoints or assets.`,
    `The dev server is running on 127.0.0.1:${port}, but nothing is being built.`,
    `Possible causes:`,
    `- Empty or missing entry configuration.`,
    `- Extension plugins are disabled, so entries aren't derived from the manifest.`,
    `- All sources are ignored or excluded.`,
    `Set ${colors.blue('EXTENSION_VERBOSE=1')} to see verbose logs, or review your extension config.`
  ].join('\n')
}
