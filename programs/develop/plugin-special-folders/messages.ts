// ███████╗██████╗ ███████╗ ██████╗██╗ █████╗ ██╗      ███████╗ ██████╗ ██╗     ██████╗ ███████╗██████╗ ███████╗
// ██╔════╝██╔══██╗██╔════╝██╔════╝██║██╔══██╗██║      ██╔════╝██╔═══██╗██║     ██╔══██╗██╔════╝██╔══██╗██╔════╝
// ███████╗██████╔╝█████╗  ██║     ██║███████║██║█████╗█████╗  ██║   ██║██║     ██║  ██║█████╗  ██████╔╝███████╗
// ╚════██║██╔═══╝ ██╔══╝  ██║     ██║██╔══██║██║╚════╝██╔══╝  ██║   ██║██║     ██║  ██║██╔══╝  ██╔══██╗╚════██║
// ███████║██║     ███████╗╚██████╗██║██║  ██║███████╗ ██║     ╚██████╔╝███████╗██████╔╝███████╗██║  ██║███████║
// ╚══════╝╚═╝     ╚══════╝ ╚═════╝╚═╝╚═╝  ╚═╝╚══════╝ ╚═╝      ╚═════╝ ╚══════╝╚═════╝ ╚══════╝╚═╝  ╚═╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto, presence implies inheritance

import colors from 'pintor'
import {prefix} from '../lib/messaging'
import {displayPath} from '../lib/paths'

export function serverRestartRequiredFromSpecialFolderMessageOnly(
  addingOrRemoving: string,
  folder: string,
  typeOfAsset: string
) {
  // Warn, not error: the build succeeded and only a restart is outstanding.
  // The old `ERROR in ` head also collided with the rspack stats text that
  // downstream tooling matches on, so a restart notice read as a failed build.
  return (
    `${prefix('warn')} ${addingOrRemoving} ${colors.yellow(typeOfAsset)} in ` +
    `${colors.underline(`${folder}/`)} changes the extension entrypoints.\n` +
    `Restart the dev server to apply the change.`
  )
}

// Both folders print the way the session card prints paths: relative to the
// project when inside it, otherwise with the home dir collapsed to `~`.
export function publicMustBeAtProjectRoot(
  foundAt: string,
  expectedAt: string,
  projectRoot: string
) {
  return (
    'The public folder sits in the legacy next-to-manifest location.\n' +
    `GOT ${displayPath(foundAt, projectRoot)}\n` +
    `EXPECTED ${displayPath(expectedAt, projectRoot)}\n` +
    'Static files ship from the extension root, so public/ is ' +
    'canonically placed at the project root.\n' +
    'The build uses it either way.\n' +
    'Move the folder to the project root to silence this warning.'
  )
}

export function publicFolderShadowed(
  usedAt: string,
  ignoredAt: string,
  projectRoot: string
) {
  return (
    'Two public folders were found and only one is copied into the build.\n' +
    `USING ${displayPath(usedAt, projectRoot)}\n` +
    `IGNORED ${displayPath(ignoredAt, projectRoot)}\n` +
    'public/ is canonically placed at the project root, and that copy wins.\n' +
    'Files that exist only in the ignored folder do not ship.\n' +
    'Move or merge the ignored folder to silence this warning.'
  )
}

export function publicFolderAppeared(publicDir: string, projectRoot: string) {
  return (
    `${displayPath(publicDir, projectRoot)} appeared after the session started.\n` +
    'Its files are copied only by a session that saw the folder at startup.\n' +
    'Restart `extension dev` to ship them.'
  )
}

export function specialFoldersSetupSummary(
  hasPublic: boolean,
  copyEnabled: boolean,
  ignoredCount: number
) {
  return (
    `${prefix('debug')} folders  setup public=${String(hasPublic)} ` +
    `copy=${String(copyEnabled)} ignored=${String(ignoredCount)}`
  )
}

export function specialFolderChangeDetected(
  action: 'add' | 'remove',
  folder: 'pages' | 'scripts',
  relativePath: string
) {
  return (
    `${prefix('debug')} folders  change=${action} scope=${folder} ` +
    `path=${relativePath}`
  )
}

// Names only: what an env file holds never reaches a message.
export function publicEnvFilesLeftOut(
  relativePaths: string[],
  browser: string
) {
  const one = relativePaths.length === 1
  const shown = relativePaths.slice(0, 10)
  const more = relativePaths.length - shown.length
  const list =
    shown.map((entry) => colors.yellow(entry)).join(', ') +
    (more > 0 ? ` and ${more} more` : '')

  return (
    `${list} ${one ? 'is an env file' : 'are env files'}, and ` +
    `${one ? 'it is' : 'they are'} left out of the ${colors.blue(browser)} build.\n` +
    'Every file in the public folder ships inside the extension, where ' +
    'anyone who installs it can read it. Env files are read from the ' +
    `project root, so move ${one ? 'it' : 'them'} there, or delete ${one ? 'it' : 'them'}.`
  )
}

// Names only, like the env files above: no linked file is opened to say this.
export function publicLinkedFilesLeftOut(
  relativePaths: string[],
  browser: string
) {
  const one = relativePaths.length === 1
  const shown = relativePaths.slice(0, 10)
  const more = relativePaths.length - shown.length
  const list =
    shown.map((entry) => colors.yellow(entry)).join(', ') +
    (more > 0 ? ` and ${more} more` : '')

  return (
    `${list} ${one ? 'is a link' : 'are links'}, and ` +
    `${one ? 'it is' : 'they are'} left out of the ${colors.blue(browser)} build.\n` +
    'Every file in the public folder ships inside the extension, where ' +
    'anyone who installs it can read it, so the build never copies what a ' +
    'link brings from outside the project or from node_modules. To ship ' +
    `${one ? 'it' : 'them'}, copy the ${one ? 'file' : 'files'} into the public folder.`
  )
}

// Names only, like the public one above: no file is opened to say this.
export function entryFolderFilesLeftOut(
  relativePaths: string[],
  browser: string
) {
  const one = relativePaths.length === 1
  const shown = relativePaths.slice(0, 10)
  const more = relativePaths.length - shown.length
  const list =
    shown.map((entry) => colors.yellow(entry)).join(', ') +
    (more > 0 ? ` and ${more} more` : '')

  return (
    `${list} ${one ? 'is' : 'are'} left out of the ${colors.blue(browser)} build.\n` +
    'The build never bundles env files, tooling files or repository files, ' +
    'or a file a link brings from outside the project or from ' +
    'node_modules. To build ' +
    `${one ? 'it' : 'them'}, give ${one ? 'it' : 'them'} another name or ` +
    `copy ${one ? 'it' : 'them'} into the project.`
  )
}

export function publicFileCollidesWithEntry(
  publicPath: string,
  emittedPath: string
) {
  return (
    `${colors.yellow(publicPath)} would be written to ` +
    `${colors.yellow(emittedPath)}, which this extension already generates ` +
    `from its manifest, so two different files claim one output path. ` +
    `Rename the file under ${colors.yellow('public/')}, or move it to a ` +
    `subfolder that no generated page uses.`
  )
}

export function excludeEntryMissing(entry: string, browser: string) {
  return (
    `${colors.blue('exclude')} in extension.config.js names ` +
    `${colors.yellow(entry)}, and no such file is in the project.\n` +
    `Nothing is left out of the ${colors.blue(browser)} build for it. ` +
    'Fix the path, or remove the entry.'
  )
}

export function includeSourceMissing(
  outputPath: string,
  sourcePath: string,
  projectRoot: string
) {
  return (
    `${colors.blue('include')} in extension.config.js maps ` +
    `${colors.yellow(outputPath)} to a file that is not there.\n` +
    `SOURCE ${displayPath(sourcePath, projectRoot)}\n` +
    'Add the file, fix the path, or remove the entry.'
  )
}

export function includeOutputPathInvalid(outputPath: string, reason: string) {
  return (
    `${colors.blue('include')} in extension.config.js cannot write ` +
    `${colors.yellow(outputPath)}: ${reason}.\n` +
    'Each key is an output path relative to the extension root, ' +
    `such as ${colors.blue('models/x.onnx')}.`
  )
}

// One line on purpose: a build has a single place to say it, and the fix is
// one config key whichever of the listed files the project meant to inject.
export function scriptsEntriesOnlyImported(
  relativePaths: string[],
  folder: string
) {
  const one = relativePaths.length === 1
  const list = relativePaths.map((entry) => colors.yellow(entry)).join(', ')
  const value = relativePaths.map((entry) => `'${entry}'`).join(', ')

  return (
    `${list} ${one ? 'is' : 'are'} built as ${one ? 'an entry' : 'entries'} ` +
    `of ${one ? 'its' : 'their'} own because every file in ` +
    `${colors.yellow(folder)} is, yet other files import ` +
    `${one ? 'it' : 'them'} and nothing names ${one ? 'its' : 'their'} output ` +
    `path. For a helper module, add ${colors.blue('exclude')}: ` +
    `${colors.yellow(`[${value}]`)} to extension.config.js. For a script the ` +
    `extension injects, keep it.`
  )
}

// One warning per build for every file, and a watch session says it again
// only when the list changes.
export function publicFilesShadowedByEntries(
  relativePaths: string[],
  browser: string
) {
  const one = relativePaths.length === 1
  const shown = relativePaths.slice(0, 10)
  const more = relativePaths.length - shown.length
  const list =
    shown.map((entry) => colors.yellow(entry)).join(', ') +
    (more > 0 ? ` and ${more} more` : '')

  return (
    `${list} ${one ? 'is' : 'are'} not copied into the ${colors.blue(browser)} build, ` +
    `the build already writes ${one ? 'that output path' : 'those output paths'} from an entry, and the entry wins.\n` +
    `Rename ${one ? 'the file' : 'the files'} under public/, or move ${one ? 'it' : 'them'} to a subfolder no entry writes to.`
  )
}

// A disk that ignores letter case still ships the folder, so the warning
// says what changes next. Anywhere else nothing in it was ever read.
export function publicFolderMiscased(
  found: string,
  projectRoot: string,
  ships: boolean
) {
  const name = displayPath(found, projectRoot)

  return ships
    ? `${name} ships as the public folder only because this disk ignores letter case. ` +
        `The folder must be named ${colors.yellow('public/')}, and another spelling stops working in the next major version.\n` +
        `Rename the folder to ${colors.yellow('public/')}.`
    : `${name} is not read: the public folder must be named ${colors.yellow('public/')} in lowercase, so nothing in it ships.\n` +
        `Rename the folder to ${colors.yellow('public/')}.`
}

// No disk reads the folder, so a project builds the same on every machine.
export function entryFolderMiscased(
  found: string,
  projectRoot: string,
  folder: 'pages' | 'scripts'
) {
  const name = displayPath(found, projectRoot)
  const kind = folder === 'pages' ? 'page' : 'script'

  return (
    `${name} is not read: the ${folder} folder must be named ${colors.yellow(`${folder}/`)} in lowercase, so no ${kind} in it is built.\n` +
    `Rename the folder to ${colors.yellow(`${folder}/`)}.`
  )
}

export function pagesFolderBesideManifest(folder: string, pages: string[]) {
  const one = pages.length === 1
  const shown = pages.slice(0, 10)
  const more = pages.length - shown.length

  return (
    `${colors.yellow(`${folder}/`)} is not read as the pages folder: the build reads ${colors.yellow('pages/')} at the project root, so ` +
    `${one ? 'a page' : `${pages.length} pages`} in it ${one ? 'is' : 'are'} not built.\n` +
    shown.map((page) => `NOT BUILT ${colors.underline(page)}`).join('\n') +
    (more > 0 ? `\nand ${more} more` : '') +
    `\nSet ${colors.blue(`folders: {pages: '${folder}'}`)} in ${colors.yellow('extension.config.js')} to build ${one ? 'it' : 'them'} from where ${one ? 'it sits' : 'they sit'}, ` +
    `or name ${one ? 'the page' : 'each page'} in ${colors.yellow('manifest.json')}.`
  )
}

// One block per name, so each file left out sits beside the one that won.
export function entryNameCollision(
  collisions: Array<{name: string; used: string; dropped: string[]}>,
  browser: string
) {
  const one = collisions.length === 1 && collisions[0].dropped.length === 1
  const list = collisions
    .map(
      ({name, used, dropped}) =>
        `${colors.yellow(name)} USING ${colors.yellow(used)} ` +
        `IGNORED ${dropped.map((file) => colors.yellow(file)).join(', ')}`
    )
    .join('\n')

  return (
    `More than one file builds under the same entry name, so only one of them is in the ${colors.blue(browser)} build.\n` +
    `${list}\n` +
    'An entry is named by its path without the extension, and a page named index stands for its folder. The file that sorts last wins.\n' +
    `Rename or delete the ${one ? 'ignored file' : 'ignored files'}.` +
    (collisions.every(({name}) => name.startsWith('scripts/'))
      ? `\nIf scripts/ holds the repository's own tooling and no extension script, set ${colors.blue('folders: {scripts: false}')} in extension.config.js and none of it is built.`
      : '')
  )
}

export function publicPageFilesMissing(
  page: string,
  refs: Array<{written: string; output: string}>
) {
  const one = refs.length === 1
  const folder = page.slice(0, page.indexOf('/') + 1)

  return (
    `${colors.yellow(page)} loads ${one ? 'a file' : `${refs.length} files`} that the build does not ship.\n` +
    refs
      .map(
        (ref) =>
          `NOT FOUND ${colors.underline(ref.output)}` +
          (ref.written === ref.output
            ? ''
            : ` ${colors.gray(`(written as ${ref.written})`)}`)
      )
      .join('\n') +
    `\nA page in ${colors.yellow(folder)} is copied as written and nothing compiles what it loads, so the browser answers ${one ? 'this request' : 'each of these'} with a 404.\n` +
    `Add the ${one ? 'file' : 'files'} to ${colors.yellow(folder)}, or move the page out of it and name it in ${colors.yellow('manifest.json')} so the build compiles its scripts.`
  )
}

export function manifestInPublicFolder(relativePath: string) {
  return (
    `${colors.yellow(relativePath)} stops the build: the manifest ` +
    'the build writes comes from the manifest.json the project names, and ' +
    'only one file can claim that output path.\n' +
    'Move it out of the public folder, or delete it.'
  )
}
