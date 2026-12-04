import {mkdirSync, writeFileSync} from 'node:fs'
import http from 'node:http'
import type {AddressInfo} from 'node:net'
import {join} from 'node:path'
import {describe, expect, it} from 'vitest'
import {framesIn, freshCliHome, runCli, startCli} from '../helpers/run-cli'
import {trackTempFolders} from '../helpers/temp-folders'

const makeTempFolder = trackTempFolders()

// Each one keeps Node's event loop busy for as long as the process lives.
const OPEN_HANDLES: Array<[string, string]> = [
  ['a timer', 'setInterval(() => {}, 1000)\n'],
  [
    'a listening server',
    "require('node:net').createServer().listen(0, '127.0.0.1')\n"
  ]
]

function project(configHead: string, files: Record<string, string> = {}) {
  const projectDir = makeTempFolder('extjs-build-ends-')

  mkdirSync(join(projectDir, 'src'), {recursive: true})
  writeFileSync(
    join(projectDir, 'package.json'),
    JSON.stringify({private: true, name: 'build-ends', version: '0.0.0'})
  )

  writeFileSync(
    join(projectDir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Build Ends',
      version: '1.0.0',
      content_scripts: [{matches: ['<all_urls>'], js: ['src/content.js']}]
    })
  )

  writeFileSync(join(projectDir, 'src', 'content.js'), 'console.log(1)\n')
  writeFileSync(
    join(projectDir, 'extension.config.cjs'),
    `${configHead}module.exports = {}\n`
  )

  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(projectDir, name), text)
  }

  return projectDir
}

// A config file may start a timer or a server and never stop it. The build
// is done once it says so, whatever the config left running.
describe('extension build with a config that leaves a handle open', () => {
  it.each(OPEN_HANDLES)('ends with exit 0 over %s', async (_name, head) => {
    const run = await runCli(['build'], {
      cwd: project(head),
      timeoutMs: 60_000
    })

    expect(run.stdout).toContain('built for production')
    expect(run.signal).toBeNull()
    expect(run.status).toBe(0)
  })

  it.each(
    OPEN_HANDLES
  )('ends with exit 1 over %s when the build fails', async (_name, head) => {
    const run = await runCli(['build'], {
      cwd: project(head, {'src/content.js': 'const = broken(\n'}),
      timeoutMs: 60_000
    })

    expect(run.signal).toBeNull()
    expect(run.status).toBe(1)
  })

  it('hands a reader that starts late every byte of a frame larger than a pipe holds', async () => {
    // Names that look secret earn one warning that lists them all.
    const names = Array.from(
      {length: 4000},
      (_unused, index) => `EXTENSION_PUBLIC_SERVICE_${index}_API_TOKEN`
    )
    const session = startCli(['build', '--output', 'json'], {
      cwd: project(OPEN_HANDLES[0][1], {
        '.env': names.map((name) => `${name}=value\n`).join('')
      })
    })

    // Nothing is read for a while, so the CLI has to wait on a full pipe.
    session.child.stdout?.pause()
    session.child.stderr?.pause()
    await new Promise((resolve) => setTimeout(resolve, 4000))
    session.child.stdout?.resume()
    session.child.stderr?.resume()

    const ended = await Promise.race([
      session.closed,
      new Promise<undefined>((resolve) =>
        setTimeout(() => resolve(undefined), 60_000)
      )
    ])

    if (!ended) session.killGroup()

    const {stdout} = session.read()
    const [frame] = framesIn<{ok: boolean; warnings: string[]}>(stdout)

    expect(ended?.status).toBe(0)
    expect(stdout.length).toBeGreaterThan(200_000)
    expect(stdout.endsWith('}\n')).toBe(true)
    expect(frame.ok).toBe(true)
    expect(JSON.stringify(frame.warnings)).toContain(names[names.length - 1])
  })

  it('still reports the run to a collector slower than the wait for output', async () => {
    const events: string[] = []
    const server = http.createServer((request, response) => {
      let body = ''

      request.on('data', (chunk) => {
        body += chunk
      })

      request.on('end', () => {
        // Longer than the half second an exit gives its own last send.
        setTimeout(() => {
          const {batch = []} = JSON.parse(body) as {
            batch?: Array<{event: string}>
          }

          events.push(...batch.map((row) => row.event))
          response.end('{"status":1}')
        }, 900)
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))

    try {
      const run = await runCli(['build'], {
        cwd: project(OPEN_HANDLES[0][1]),
        timeoutMs: 60_000,
        telemetry: true,
        home: freshCliHome(),
        env: {
          POSTHOG_HOST: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
          POSTHOG_KEY: 'phc_build_ends',
          EXTENSION_TELEMETRY: '1',
          EXTENSION_TELEMETRY_SAMPLE_RATE: '1',
          EXTENSION_TELEMETRY_TIMEOUT_MS: '5000'
        }
      })

      expect(run.status, run.output).toBe(0)
      expect(events).toEqual(['command_executed'])
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
