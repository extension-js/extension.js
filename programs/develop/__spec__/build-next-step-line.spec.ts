import {readFileSync} from 'node:fs'
import {dirname, resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {describe, expect, it} from 'vitest'
import * as messages from '../lib/messages'
import type {DevOptions} from '../types'

const HERE = dirname(fileURLToPath(import.meta.url))

function stripAnsi(value: string | undefined): string {
  // eslint-disable-next-line no-control-regex
  return String(value).replace(/\u001b\[[0-9;]*m/g, '')
}

describe('the line that says how to load a build', () => {
  it.each<[DevOptions['browser'], string, string, string]>([
    ['chromium', 'Chromium', 'chrome://extensions', 'dist/chromium'],
    ['chrome', 'Chrome', 'chrome://extensions', 'dist/chrome'],
    ['edge', 'Edge', 'edge://extensions', 'dist/edge']
  ])('names the page, the steps and the folder for %s', (browser, name, page, dist) => {
    const line = stripAnsi(messages.buildNextStep(browser, dist))

    expect(line).toContain(
      `To try it in ${name}, open ${page}, turn on Developer mode and choose Load unpacked on ${dist}.`
    )

    expect(line).toContain(`extension preview --browser=${browser} opens it`)
    expect(line).not.toContain('\n')
  })

  it('names the debugging page and the manifest for Firefox', () => {
    const line = stripAnsi(messages.buildNextStep('firefox', 'dist/firefox'))

    expect(line).toContain(
      'To try it in Firefox, open about:debugging#/runtime/this-firefox and choose Load Temporary Add-on on dist/firefox/manifest.json.'
    )
  })

  it('says nothing for Safari, which loads through Xcode', () => {
    expect(messages.buildNextStep('safari', 'dist/safari')).toBeUndefined()
  })

  it('never names the platform', () => {
    for (const browser of ['chromium', 'firefox', 'edge'] as const) {
      expect(messages.buildNextStep(browser, 'dist/x')).not.toContain(
        'extension.dev'
      )
    }
  })

  it('is said last, to a person at a terminal, once, and never after a package', () => {
    const source = readFileSync(
      resolve(HERE, '../command-steps/build-green.ts'),
      'utf8'
    )
    const said = source.indexOf('humanLine(nextStep)')

    expect(said).toBeGreaterThan(
      source.indexOf('humanLine(messages.buildToolchain(summary.toolchain))')
    )

    expect(said).toBeGreaterThan(source.indexOf('messages.zipArtifactReady('))

    const gate = source.slice(source.lastIndexOf('if (', said - 200), said)

    expect(source.slice(said - 600, said)).toContain('process.stdout.isTTY &&')
    expect(source.slice(said - 600, said)).toContain(
      'zipArtifacts.length === 0 &&'
    )

    expect(source.slice(said - 600, said)).toContain('!packagingFollows &&')
    expect(source.slice(said - 600, said)).toContain(
      '!nextStepLinePrinted.has(packageJsonDir)'
    )

    expect(gate).toContain('nextStep')
  })
})
