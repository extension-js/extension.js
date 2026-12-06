//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs/promises'
import * as path from 'node:path'
import {findManifestJsonPath} from '../lib/find-manifest-json'
import * as messages from '../lib/messages'
import {CODES, isDebug} from '../lib/messaging'
import type {ScaffoldPackageManager} from '../lib/package-manager'
import {failStep} from '../lib/utils'
import {extensionPackagePath} from './write-package-json'

// Runs the CLI the project installed, never one downloaded for the occasion.
// Deno has no runner for a local bin, so it goes through an inline task.
const CLI_RUNNERS: Record<ScaffoldPackageManager, (args: string) => string> = {
  npm: (args) => `npx extension ${args}`,
  pnpm: (args) => `pnpm exec extension ${args}`,
  yarn: (args) => `yarn run extension ${args}`,
  bun: (args) => `bunx extension ${args}`,
  deno: (args) => `deno task --eval "extension ${args}"`
}

interface AgentsFileInput {
  template: string
  packageManager: ScaffoldPackageManager
}

// An agent loads this file in every session, so each line has to earn it.
export function renderAgentsFile(
  manifestPath: string,
  {template, packageManager}: AgentsFileInput
): string {
  const packagePath = extensionPackagePath(template)
  const target = packagePath ? ` ${packagePath}` : ''
  const dist = packagePath ? `${packagePath}/dist` : 'dist'
  const runScript =
    packageManager === 'deno' ? 'deno task' : `${packageManager} run`
  const cli = (command: string, flags = '') =>
    `\`${CLI_RUNNERS[packageManager](`${command}${target}${flags}`)}\``

  return [
    '# Working on this extension',
    '',
    `This is a browser extension built with [Extension.js](https://extension.js.org). \`${manifestPath}\` is the source of truth: Extension.js compiles the files it names, so there is no bundler config to add.`,
    '',
    '## Commands',
    '',
    `- \`${packageManager} install\` comes first. Then \`${runScript} dev\` opens a browser with the extension, reloads it on every edit and runs until stopped.`,
    `- \`${runScript} build\` writes a production build to \`${dist}/chromium\`.`,
    `- ${cli('build', ' --browser=chrome,firefox --zip')} writes a ZIP file for each store to \`${dist}/\`.`,
    '',
    '## Run and check it without opening a window',
    '',
    `1. Run ${cli('doctor')}. If a dev session is already running, use it and go to step 3.`,
    `2. Otherwise start ${cli('dev', ' --allow-control')} as a background process with \`EXTENSION_HEADLESS=1\` in its environment. To compile without any browser, use \`--no-browser\` instead.`,
    `3. Run ${cli('dev', ' --wait --output json')}. It starts nothing: it waits for that session to be ready, prints the result and exits. For a browser other than Chromium, pass the same \`--browser\` to every command.`,
    `4. Read runtime errors with ${cli('logs', ' --level=error')}. In an extension that runs code, \`--allow-control\` also allows ${cli('storage get')}, and ${cli('open popup')} (or \`options\`) when the manifest declares one.`,
    '5. Stop the background process you started when you finish.',
    '',
    '## Rules',
    '',
    '- Prefix a manifest key to limit it to some browsers, for example `"chromium:side_panel"` beside `"firefox:sidebar_action"`. `chromium:` covers Chromium-based browsers and Safari, `chrome:` and `edge:` only that one browser.',
    "- Never run the extension on a person's own browser profile: do not pass `--profile`, and leave the profile to Extension.js.",
    `- Never edit \`${dist}/\`. Change the source and build again.`,
    `- \`${CLI_RUNNERS[packageManager]('docs')}\` saves the Extension.js docs into the project. Online, start at https://extension.js.org/llms.txt.`,
    ''
  ].join('\n')
}

export async function writeAgentsFile(
  projectPath: string,
  input: AgentsFileInput,
  logger: {log(...args: unknown[]): void; error(...args: unknown[]): void}
) {
  const manifestPath = path
    .relative(projectPath, await findManifestJsonPath(projectPath))
    .split(path.sep)
    .join('/')

  try {
    if (isDebug()) logger.log(messages.writingAgentsFile())

    // Only ever created: one the template ships or the owner wrote stays.
    await fs.writeFile(
      path.join(projectPath, 'AGENTS.md'),
      renderAgentsFile(manifestPath, input),
      {flag: 'wx'}
    )
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'EEXIST') return

    throw failStep(
      messages.writingAgentsFileError(error),
      error,
      CODES.E_DESTINATION_NOT_WRITABLE
    )
  }
}
