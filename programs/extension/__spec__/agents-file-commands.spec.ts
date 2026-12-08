import * as fs from 'node:fs'
import * as path from 'node:path'
import {Command} from 'commander'
import {describe, expect, it} from 'vitest'
import {renderAgentsFile} from '../../create/steps/write-agents-file'
import {registerActCommands} from '../commands/act'
import {registerBuildCommand} from '../commands/build'
import {registerDevCommand} from '../commands/dev'
import {registerDocsCommand} from '../commands/docs'
import {registerDoctorCommand} from '../commands/doctor'
import {registerLogsCommand} from '../commands/logs'
import {COMMANDS} from '../helpers/messages'

// The file ships into every new project and an agent runs what it reads
// there, so each command and flag it names is looked up in the real program.
function program(): Command {
  const cli = new Command()

  for (const register of [
    registerDevCommand,
    registerBuildCommand,
    registerLogsCommand,
    registerActCommands,
    registerDoctorCommand,
    registerDocsCommand
  ]) {
    register(cli)
  }

  return cli
}

const MANAGERS = ['npm', 'pnpm', 'yarn', 'bun', 'deno'] as const
const RUNNER =
  /`(?:npx|pnpm exec|yarn run|bunx|deno task --eval ")\s*extension ([^`"]+)"?`/g

interface Invocation {
  command: string
  words: string[]
  flags: string[]
}

function invocations(text: string): Invocation[] {
  return [...text.matchAll(RUNNER)].map((match) => {
    const [command, ...rest] = match[1].trim().split(/\s+/)

    return {
      command,
      words: rest.filter((part) => !part.startsWith('-')),
      flags: rest
        .filter((part) => part.startsWith('--'))
        .map((part) => part.split('=')[0])
    }
  })
}

// A flag is the command's when Commander holds it as an option, or when the
// command's own help lists it (--no-browser is read at parse time).
function longFlags(command: Command): string[] {
  let help = ''

  command.configureOutput({writeOut: (text) => (help += text)})
  command.outputHelp()

  return [
    ...command.options.flatMap((option) => (option.long ? [option.long] : [])),
    ...[...help.matchAll(/^\s{2}(--[a-z-]+)\s/gm)].map((match) => match[1])
  ]
}

function positionalValues(name: string): readonly string[] {
  const spec = COMMANDS.find((entry) => entry.name === name)

  return spec?.positionals.flatMap((entry) => entry.values ?? []) ?? []
}

function find(cli: Command, name: string): Command | undefined {
  return cli.commands.find((command) => command.name() === name)
}

describe('the AGENTS.md create writes, against the CLI', () => {
  const cli = program()
  const files = MANAGERS.map((packageManager) =>
    renderAgentsFile('src/manifest.json', {
      template: 'javascript',
      packageManager
    })
  )

  it('reads the commands it is about to check', () => {
    for (const file of files) {
      expect(
        invocations(file)
          .map((call) => call.command)
          .sort()
      ).toEqual([
        'build',
        'dev',
        'dev',
        'docs',
        'doctor',
        'logs',
        'open',
        'storage'
      ])
    }
  })

  it('names only commands the CLI registers', () => {
    for (const call of files.flatMap(invocations)) {
      expect(find(cli, call.command), call.command).toBeDefined()
    }
  })

  it('names only flags the command takes', () => {
    for (const call of files.flatMap(invocations)) {
      const known = longFlags(find(cli, call.command) as Command)

      for (const flag of call.flags) {
        expect(known, `${call.command} ${flag}`).toContain(flag)
      }
    }
  })

  it('names only the actions and surfaces the command lists', () => {
    for (const call of files.flatMap(invocations)) {
      if (call.command !== 'storage' && call.command !== 'open') continue

      expect(call.words).toHaveLength(1)
      expect(
        positionalValues(call.command),
        `${call.command} ${call.words[0]}`
      ).toContain(call.words[0])
    }
  })

  it('names only dev flags and surfaces in its prose', () => {
    const dev = longFlags(find(cli, 'dev') as Command)

    for (const file of files) {
      const bare = [...file.matchAll(/`(--[a-z-]+)`/g)].map((match) => match[1])

      expect(bare.sort()).toEqual([
        '--allow-control',
        '--browser',
        '--no-browser',
        '--profile'
      ])

      for (const flag of bare) expect(dev, flag).toContain(flag)

      expect(file).toContain('(or `options`)')
      expect(positionalValues('open')).toContain('options')
    }
  })

  it('names an environment variable the launcher reads', () => {
    const launcher = fs.readFileSync(
      path.resolve(__dirname, '../browsers/browsers-lib/shared-utils.ts'),
      'utf8'
    )

    for (const file of files) expect(file).toContain('`EXTENSION_HEADLESS=1`')

    expect(launcher).toContain('EXTENSION_HEADLESS')
  })
})
