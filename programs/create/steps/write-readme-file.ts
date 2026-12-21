//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {readManifestJson} from '../lib/find-manifest-json'
import * as messages from '../lib/messages'
import {CODES, isDebug} from '../lib/messaging'
import {
  resolveProjectPackageManager,
  type ScaffoldPackageManager
} from '../lib/package-manager'
import {failStep} from '../lib/utils'

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target)

    return true
  } catch {
    return false
  }
}

export async function writeReadmeFile(
  projectPath: string,
  projectName: string,
  logger: {log(...args: unknown[]): void; error(...args: unknown[]): void},
  packageManager?: ScaffoldPackageManager
) {
  // Always overwrite the template's README so the scaffold reads as the user's
  // own; the examples repo keeps the rich template READMEs for browsing.

  // The README is the file the user keeps, so it names the scaffold's one
  // manager, not whichever manager happened to invoke this process.
  const pm = packageManager ?? resolveProjectPackageManager(projectPath)
  // Deno runs package.json scripts through `deno task <name>` and forwards
  // extra flags directly (no `--` separator), unlike `<pm> run <name> -- <flags>`.
  const deno = pm === 'deno'
  const runPrefix = deno ? 'deno task' : `${pm} run`
  const argSeparator = deno ? '' : ' --'
  const {manifestJson} = await readManifestJson(projectPath)
  const description = String(manifestJson.description || '').trim()

  const hasPublicScreenshot = await pathExists(
    path.join(projectPath, 'public', 'screenshot.png')
  )
  const hasRootScreenshot = await pathExists(
    path.join(projectPath, 'screenshot.png')
  )
  const screenshotHref = hasPublicScreenshot
    ? './public/screenshot.png'
    : hasRootScreenshot
      ? './screenshot.png'
      : null
  const screenshotEmbed = screenshotHref
    ? `\n![screenshot](${screenshotHref})\n`
    : ''

  const blockquote = description ? `> ${description}\n\n` : ''

  const readme =
    `<a href="https://extension.js.org" target="_blank" rel="noopener noreferrer"><img src="https://img.shields.io/badge/Powered%20by%20%7C%20Extension.js-0065e6" alt="Powered by Extension.js" align="right" /></a>\n` +
    `\n` +
    `# ${projectName}\n` +
    `\n` +
    blockquote +
    `${screenshotEmbed}` +
    `## Commands\n` +
    `\n` +
    `### dev\n` +
    `\n` +
    `Run the extension in development mode. Target a browser with \`--browser\`:\n` +
    `\n` +
    `\`\`\`bash\n` +
    `${runPrefix} dev\n` +
    `${runPrefix} dev${argSeparator} --browser=firefox\n` +
    `${runPrefix} dev${argSeparator} --browser=edge\n` +
    `\`\`\`\n` +
    `\n` +
    `### build\n` +
    `\n` +
    `Build for production. Convenience scripts target each browser:\n` +
    `\n` +
    `\`\`\`bash\n` +
    `${runPrefix} build           # Chromium (default)\n` +
    `${runPrefix} build:firefox\n` +
    `${runPrefix} build:edge\n` +
    `\`\`\`\n` +
    `\n` +
    `### preview\n` +
    `\n` +
    `Preview the production build in the browser:\n` +
    `\n` +
    `\`\`\`bash\n` +
    `${runPrefix} preview\n` +
    `\`\`\`\n` +
    `\n` +
    `## Load the build by hand\n` +
    `\n` +
    `Each build command writes its own folder, and that is the folder to load:\n` +
    `\n` +
    `| Command | Folder | Where to load it |\n` +
    `| --- | --- | --- |\n` +
    `| \`${runPrefix} build\` | \`dist/chromium\` | \`chrome://extensions\`, turn on Developer mode, Load unpacked |\n` +
    `| \`${runPrefix} build:firefox\` | \`dist/firefox\` | \`about:debugging#/runtime/this-firefox\`, Load Temporary Add-on, pick \`manifest.json\` |\n` +
    `| \`${runPrefix} build:edge\` | \`dist/edge\` | \`edge://extensions\`, turn on Developer mode, Load unpacked |\n` +
    `\n` +
    `## Learn more\n` +
    `\n` +
    `[Extension.js docs](https://extension.js.org).\n`

  try {
    if (isDebug()) logger.log(messages.writingReadmeMetaData())

    await fs.mkdir(projectPath, {recursive: true})
    await fs.writeFile(path.join(projectPath, 'README.md'), readme)
  } catch (error) {
    throw failStep(
      messages.writingReadmeMetaDataError(error),
      error,
      CODES.E_DESTINATION_NOT_WRITABLE
    )
  }
}
