import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {createServer, type Server} from 'node:net'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, describe, expect, it} from 'vitest'
import {
  type CliSession,
  everyLineAsFrame,
  startCli,
  stripAnsi
} from '../helpers/run-cli'

interface Frame {
  ok: boolean
  command: string
  status: string
  error: {code: string; message: string} | null
  hint?: string
}

function sleep(ms: number) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, ms))
}

function holdPort(): Promise<{server: Server; port: number}> {
  return new Promise((resolvePromise, rejectPromise) => {
    const server = createServer()
    server.once('error', rejectPromise)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      resolvePromise({server, port})
    })
  })
}

function project(work: string): string {
  const projectDir = join(work, 'project')
  mkdirSync(projectDir, {recursive: true})
  writeFileSync(
    join(projectDir, 'manifest.json'),
    JSON.stringify({
      manifest_version: 3,
      name: 'Strict Port Probe',
      version: '1.0.0'
    })
  )

  return projectDir
}

describe('dev --strict-port with the port held by another process', () => {
  const leftovers: string[] = []
  const sessions: CliSession[] = []
  const holders: Server[] = []

  afterEach(async () => {
    for (const session of sessions.splice(0)) {
      await session.stop('SIGTERM', 15_000)
    }

    for (const holder of holders.splice(0)) {
      await new Promise((resolvePromise) => holder.close(resolvePromise))
    }

    for (const dir of leftovers.splice(0)) {
      rmSync(dir, {recursive: true, force: true, maxRetries: 5})
    }
  })

  async function runDev(extraArgs: string[]) {
    const work = mkdtempSync(join(tmpdir(), 'extjs-strict-port-'))
    leftovers.push(work)
    const held = await holdPort()
    holders.push(held.server)

    const session = startCli([
      'dev',
      project(work),
      '--browser',
      'chrome',
      '--no-browser',
      '--port',
      String(held.port),
      '--strict-port',
      ...extraArgs
    ])
    sessions.push(session)

    const status = await Promise.race([
      session.closed.then((exit) => exit.status),
      sleep(60_000).then(() => 'timeout' as const)
    ])

    return {status, port: held.port, ...session.read()}
  }

  it('ends with one E_PORT_TAKEN frame that names the port and the way out', async () => {
    const run = await runDev(['--output', 'json'])

    expect(run.status, run.stderr).toBe(1)

    const frames = everyLineAsFrame<Frame>(run.stdout)
    expect(frames).toHaveLength(1)
    expect(frames[0]).toMatchObject({
      ok: false,
      command: 'dev',
      status: 'failed',
      error: {code: 'E_PORT_TAKEN'}
    })

    expect(frames[0].error?.message).toContain(`Port ${run.port} is in use`)
    expect(frames[0].hint).toContain('--strict-port')
  }, 120_000)

  it('says so in words and exits 1 without moving to another port', async () => {
    const run = await runDev([])
    const printed = stripAnsi(run.stdout + run.stderr)

    expect(run.status, printed).toBe(1)
    expect(printed).toContain(`Port ${run.port} is in use`)
    expect(printed).toContain('--strict-port')
    expect(printed).not.toContain('listens on port')
  }, 120_000)
})
