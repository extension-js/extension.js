import {describe, expect, it} from 'vitest'
import {
  commandDescriptions,
  programAIHelp,
  programAIHelpJSON
} from '../messages'
import {UNCURATED_GROUP_TITLE} from '../template-catalog'
import {
  TEMPLATE_CORPUS_REF,
  TEMPLATE_CORPUS_REPO
} from '../template-corpus.generated'

describe('programAIHelp', () => {
  it('includes managed dependencies guidance', () => {
    const help = programAIHelp()
    expect(help).toMatch(/Managed dependencies \(important\)/)
    expect(help).toMatch(/do not add/i)
    expect(help).toMatch(/print an error and abort/i)
  })

  it('never models a secret behind the public env prefix', () => {
    const help = programAIHelp()
    const publicNames = help.match(/EXTENSION_PUBLIC_[A-Z0-9_]+/g) || []

    expect(publicNames).toContain('EXTENSION_PUBLIC_API_URL')

    for (const name of publicNames) {
      expect(name).not.toMatch(/(^|_)(KEY|SECRET|TOKEN|PASSWORD)(_|$)/)
    }

    expect(help).toMatch(
      /Never put an API key, token, password or other secret/
    )
  })

  it('exposes stable machine-readable schema', () => {
    const help = programAIHelpJSON('3.5.0')
    expect(help.version).toBe('3.5.0')
    expect(Array.isArray(help.commands)).toBe(true)
    expect(Array.isArray(help.globalOptions)).toBe(true)
    expect(Array.isArray(help.examples)).toBe(true)

    expect(help.commands.map((command) => command.name)).toEqual([
      'create',
      'dev',
      'start',
      'preview',
      'build',
      'logs',
      'eval',
      'storage',
      'reload',
      'open',
      'navigate',
      'inspect',
      'safari',
      'publish',
      'install',
      'uninstall',
      'telemetry',
      'doctor',
      'capabilities',
      'docs'
    ])

    expect(help.capabilities.logger.formats).toEqual([
      'pretty',
      'json',
      'ndjson'
    ])
  })

  it('does not drift from the registered command descriptions', () => {
    const help = programAIHelpJSON('3.5.0')
    const helpCommands = help.commands.map((command) => command.name).sort()
    const describedCommands = Object.keys(commandDescriptions).sort()

    expect(helpCommands).toEqual(describedCommands)
  })

  it('exposes the ready/events machine contracts', () => {
    const {readyContract} = programAIHelpJSON('3.5.0').capabilities

    expect(readyContract.readyPath).toBe(
      'dist/extension-js/<browser>/ready.json'
    )

    expect(readyContract.eventsPath).toBe(
      'dist/extension-js/<browser>/events.ndjson'
    )

    expect(readyContract.statuses).toEqual([
      'starting',
      'ready',
      'error',
      'stopped'
    ])

    expect(readyContract.readyFields).toContain('pid')
    expect(readyContract.readyFields).toContain('compiledAt')
    expect(
      readyContract.notes.some(
        (note) =>
          note.includes('webdriverPort') &&
          note.includes('webdriverSessionId') &&
          note.includes('webdriverUnavailableReason')
      )
    ).toBe(true)

    expect(readyContract.eventTypes).toEqual([
      'compile_start',
      'compile_success',
      'compile_error',
      'browser_exited',
      'browser_reopened',
      'browser_launch_failed',
      'restart_failed',
      'warning',
      'shutdown'
    ])
  })

  it('matches the published AI-help JSON contract shape', () => {
    const help = programAIHelpJSON('0.0.0-snapshot')

    // The corpus pin moves on every release, so the snapshot keeps the shape
    // and the two fields that carry the pin are checked against the module
    // they come from instead of being frozen here.
    expect(help.templates.corpus).toEqual({
      repo: TEMPLATE_CORPUS_REPO,
      ref: TEMPLATE_CORPUS_REF
    })

    expect(help.templates.catalogUrl).toBe(
      `https://github.com/${TEMPLATE_CORPUS_REPO}/tree/${TEMPLATE_CORPUS_REF}/examples`
    )

    // The release moves the corpus pin to its head, so the published names
    // change with it: check how names and groups relate, not the list itself.
    const {names, groups} = help.templates
    const grouped = groups.flatMap((group) => group.templates)

    expect(names.length).toBeGreaterThan(0)
    expect(new Set(grouped).size).toBe(grouped.length)
    expect(names).toEqual(expect.arrayContaining(grouped))

    for (const group of groups) {
      expect(group.templates.length).toBeGreaterThan(0)
    }

    expect({
      ...help,
      templates: {
        ...help.templates,
        catalogUrl: '<catalogUrl>',
        corpus: {repo: TEMPLATE_CORPUS_REPO, ref: '<ref>'},
        names: '<names>',
        // The catch-all group comes and goes with the pin, the curated ones stay.
        groups: groups
          .filter((group) => group.title !== UNCURATED_GROUP_TITLE)
          .map((group) => ({...group, templates: '<templates>'}))
      }
    }).toMatchSnapshot()
  })
})
