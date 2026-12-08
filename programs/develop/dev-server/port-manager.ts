// ██████╗ ███████╗██╗   ██╗      ███████╗███████╗██████╗ ██╗   ██╗███████╗██████╗
// ██╔══██╗██╔════╝██║   ██║      ██╔════╝██╔════╝██╔══██╗██║   ██║██╔════╝██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗███████╗█████╗  ██████╔╝██║   ██║█████╗  ██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝╚════╝╚════██║██╔══╝  ██╔══██╗╚██╗ ██╔╝██╔══╝  ██╔══██╗
// ██████╔╝███████╗ ╚████╔╝       ███████║███████╗██║  ██║ ╚████╔╝ ███████╗██║  ██║
// ╚═════╝ ╚══════╝  ╚═══╝        ╚══════╝╚══════╝╚═╝  ╚═╝  ╚═══╝  ╚══════╝╚═╝  ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as crypto from 'node:crypto'
import * as net from 'node:net'
import {codedError} from '../lib/coded-error'
import {CODES} from '../lib/messaging'
import * as messages from './messages'

export interface PortReservation {
  port: number
  host: string
  server: net.Server
  release(): Promise<void>
}

function closeReservation(server: net.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve())
  })
}

// Why a bind failed travels with the refusal, so only a port another
// process holds reads as taken.
type BindOutcome = {server: net.Server} | {code: string}

function bindPort(port: number, host: string): Promise<BindOutcome> {
  return new Promise((resolve) => {
    const server = net.createServer()
    const failed = (error: unknown) =>
      resolve({code: String((error as {code?: unknown})?.code || '')})
    server.once('error', failed)
    server.once('listening', () => resolve({server}))
    // A reservation is not a server: dropping whatever dials it keeps close()
    // prompt and never answers a request meant for the dev server.
    server.on('connection', (socket) => socket.destroy())

    // A candidate past the last valid port throws before it can emit 'error',
    // and that is still a port this session cannot have.
    try {
      server.listen(port, host)
    } catch (error) {
      failed(error)
    }
  })
}

async function reserve(port: number, host: string): Promise<net.Server | null> {
  const outcome = await bindPort(port, host)

  return 'server' in outcome ? outcome.server : null
}

function toReservation(
  server: net.Server,
  port: number,
  host: string
): PortReservation {
  const address = server.address() as net.AddressInfo | null
  // The reservation must never be the reason the process stays alive.
  server.unref()

  return {
    port: address?.port ?? port,
    host,
    server,
    release: () => closeReservation(server)
  }
}

// The listener stays bound until the dev server is about to take the port.
// Probing by binding and closing made the number advisory, so everything
// between the probe and the real bind was a window for a second session to
// be handed the same port.
async function reservePortNear(
  startPort: number,
  maxAttempts: number = 20,
  host: string = '127.0.0.1'
): Promise<PortReservation> {
  // Port 0 means "let the OS pick a free port". We must read the actual
  // assigned port from server.address() instead of returning 0.
  const attempts = startPort === 0 ? 1 : maxAttempts
  let candidate = startPort

  for (let i = 0; i < attempts; i++) {
    const server = await reserve(candidate, host)

    if (server) return toReservation(server, candidate, host)

    candidate += 1
  }

  throw codedError(
    CODES.E_PORT_UNAVAILABLE,
    `Could not find an available port near ${startPort} after ${attempts} attempts`
  )
}

// A proxy, a tunnel or a redirect URL names the port somewhere this session
// cannot edit, so a neighbor port would start a server nothing reaches.
async function reserveExactPort(
  port: number,
  host: string = '127.0.0.1'
): Promise<PortReservation> {
  const outcome = await bindPort(port, host)

  if ('server' in outcome) return toReservation(outcome.server, port, host)

  if (outcome.code === 'EADDRINUSE') {
    throw codedError(CODES.E_PORT_TAKEN, messages.strictPortTaken(port))
  }

  throw codedError(
    CODES.E_PORT_UNAVAILABLE,
    outcome.code === 'EACCES'
      ? messages.strictPortDenied(port)
      : messages.strictPortUnbindable(port, host, outcome.code)
  )
}

// A restart closes the old server and holds the port in the same tick, so the
// next server can listen on the hold instead of racing other sessions for it.
export function holdPortNow(
  port: number,
  host: string,
  bindHost: string = host
): PortReservation {
  const server = net.createServer()
  server.on('error', () => {})
  server.on('connection', (socket) => socket.destroy())
  server.unref()

  try {
    server.listen(port, bindHost)
  } catch {
    // Ignore
  }

  return {port, host, server, release: () => closeReservation(server)}
}

interface PortAllocation {
  port: number
  instanceId: string
}

// Minimal local representation; no global registry. The dev server multiplexes
// the HMR websocket onto the HTTP port (path `/ws/<instance id>`), so a single
// port suffices.
interface LocalInstanceInfo {
  instanceId: string
  port: number
  instanceExplicit: boolean
}

function resolveInstanceIdOverride(): string | undefined {
  const raw =
    process.env.EXTENSION_INSTANCE_ID ||
    process.env.EXTENSION_DEV_INSTANCE_ID ||
    process.env.EXTJS_INSTANCE_ID ||
    ''
  const value = String(raw).trim()

  if (!value) return undefined

  return value.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64) || undefined
}

export class PortManager {
  private readonly basePort: number
  private currentInstance: LocalInstanceInfo | null = null
  private reservation: PortReservation | null = null
  private holdOnClose = false

  constructor(basePort: number = 8080) {
    this.basePort = basePort
  }

  async allocatePorts(
    requestedPort?: number,
    host?: string,
    {exact = false}: {exact?: boolean} = {}
  ): Promise<PortAllocation> {
    const isValidRequested =
      typeof requestedPort === 'number' &&
      requestedPort >= 0 &&
      requestedPort < 65536
    const base = isValidRequested ? requestedPort : this.basePort
    await this.releaseReservedPort()
    const reservation = exact
      ? await reserveExactPort(base, host)
      : await reservePortNear(base, undefined, host)
    this.reservation = reservation
    const port = reservation.port
    // Read the override before anything exports a resolved id back into the
    // environment, or every later session would look user-pinned.
    const override = resolveInstanceIdOverride()
    const instanceId = override || crypto.randomBytes(8).toString('hex')

    this.currentInstance = {
      instanceId,
      port,
      instanceExplicit: override !== undefined
    }

    return {port, instanceId}
  }

  getCurrentInstance(): LocalInstanceInfo | null {
    return this.currentInstance
  }

  // The dev server listens on the reservation's own socket, so no other
  // session can take the port between the probe and the real bind.
  takeReservation(): PortReservation | null {
    const reservation = this.reservation
    this.reservation = null

    return reservation
  }

  holdPortAcrossRestart(): void {
    this.holdOnClose = true
  }

  shouldHoldPortOnClose(): boolean {
    return this.holdOnClose
  }

  adoptHeldPort(reservation: PortReservation): void {
    const previous = this.reservation
    this.holdOnClose = false
    this.reservation = reservation

    if (previous) void previous.release()
  }

  endRestartHold(): void {
    this.holdOnClose = false
  }

  async releaseReservedPort(): Promise<void> {
    const reservation = this.reservation
    this.reservation = null

    if (reservation) await reservation.release()
  }

  async terminateCurrentInstance(): Promise<void> {
    this.currentInstance = null
    await this.releaseReservedPort()
  }
}
