//  ██████╗██████╗ ███████╗ █████╗ ████████╗███████╗
// ██╔════╝██╔══██╗██╔════╝██╔══██╗╚══██╔══╝██╔════╝
// ██║     ██████╔╝█████╗  ███████║   ██║   █████╗
// ██║     ██╔══██╗██╔══╝  ██╔══██║   ██║   ██╔══╝
// ╚██████╗██║  ██║███████╗██║  ██║   ██║   ███████╗
//  ╚═════╝╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝   ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as http from 'node:http'
import * as https from 'node:https'
import type {Socket} from 'node:net'
import * as tls from 'node:tls'

export interface DownloadConfig {
  headers?: Record<string, string>
  maxRedirects?: number
  // Milliseconds a socket may stay silent.
  timeout?: number
  signal?: AbortSignal
  // Throws to refuse the address a redirect names.
  beforeRedirect?: (target: {protocol: string; href: string}) => void
}

export interface DownloadReply {
  data: Buffer
  headers: http.IncomingHttpHeaders
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])

function coded(message: string, code: string): Error {
  return Object.assign(new Error(message), {code})
}

function readEnv(name: string): string {
  return String(process.env[name] || process.env[name.toUpperCase()] || '')
}

function bypassesProxy(url: URL): boolean {
  const host = url.hostname.toLowerCase()
  const port = url.port || (url.protocol === 'https:' ? '443' : '80')

  return readEnv('no_proxy')
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean)
    .some((entry) => {
      if (entry === '*') return true

      const [, name, onlyPort] = /^(.*?)(?::(\d+))?$/.exec(entry) || []
      if (!name || (onlyPort && onlyPort !== port)) return false

      const suffix = name.replace(/^\*?\./, '')

      return host === suffix || host.endsWith(`.${suffix}`)
    })
}

export function proxyFor(url: URL): URL | undefined {
  const value =
    readEnv(url.protocol === 'https:' ? 'https_proxy' : 'http_proxy') ||
    readEnv('all_proxy')
  if (!value || bypassesProxy(url)) return undefined

  const proxy = new URL(
    /^[a-z][a-z\d+.-]*:\/\//i.test(value) ? value : `http://${value}`
  )

  if (!/^https?:$/.test(proxy.protocol)) {
    throw coded(
      `the proxy ${proxy.protocol}//${proxy.host} is not an HTTP proxy`,
      'ERR_PROXY_PROTOCOL'
    )
  }

  return proxy
}

function proxyHeaders(proxy: URL): Record<string, string> {
  if (!proxy.username) return {}

  const login = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`

  return {
    'Proxy-Authorization': `Basic ${Buffer.from(login).toString('base64')}`
  }
}

function bareHost(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '')
}

function openTunnel(
  url: URL,
  proxy: URL,
  config: DownloadConfig
): Promise<Socket> {
  const target = `${url.hostname}:${url.port || 443}`
  const client = proxy.protocol === 'https:' ? https : http

  return new Promise((resolve, reject) => {
    const request = client.request({
      host: bareHost(proxy),
      port: proxy.port || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: target,
      headers: {Host: target, ...proxyHeaders(proxy)},
      agent: false,
      signal: config.signal
    })

    request.setTimeout(config.timeout ?? 0, () =>
      request.destroy(
        coded(
          `the proxy gave no answer within ${config.timeout}ms`,
          'ECONNABORTED'
        )
      )
    )

    request.once('error', reject)
    request.once('connect', (response, socket) => {
      if (response.statusCode === 200) {
        socket.setTimeout(0)
        resolve(socket)

        return
      }

      socket.destroy()
      reject(
        coded(
          `the proxy ${proxy.host} answered ${response.statusCode} for ${target}`,
          'ERR_PROXY_TUNNEL'
        )
      )
    })

    request.end()
  })
}

async function send(
  url: URL,
  config: DownloadConfig
): Promise<http.IncomingMessage> {
  const proxy = proxyFor(url)
  const secure = url.protocol === 'https:'
  const options: https.RequestOptions = {
    host: bareHost(url),
    port: url.port || (secure ? 443 : 80),
    path: `${url.pathname}${url.search}`,
    headers: {...config.headers, Host: url.host},
    agent: false,
    signal: config.signal
  }

  if (url.username) {
    options.auth = `${decodeURIComponent(url.username)}:${decodeURIComponent(url.password)}`
  }

  if (proxy && secure) {
    const socket = await openTunnel(url, proxy, config)

    // Node reads createConnection only where no agent is named.
    delete options.agent
    options.createConnection = () =>
      tls.connect({socket, servername: bareHost(url)})
  } else if (proxy) {
    options.host = bareHost(proxy)
    options.port = proxy.port || (proxy.protocol === 'https:' ? 443 : 80)
    options.path = `${url.origin}${url.pathname}${url.search}`
    options.headers = {...options.headers, ...proxyHeaders(proxy)}
  }

  const overTls = secure || proxy?.protocol === 'https:'

  return new Promise((resolve, reject) => {
    const request = (overTls ? https : http).request(options, resolve)

    request.setTimeout(config.timeout ?? 0, () =>
      request.destroy(
        coded(`no data within ${config.timeout}ms`, 'ECONNABORTED')
      )
    )

    request.once('error', reject)
    request.end()
  })
}

async function readBody(response: http.IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []

  for await (const chunk of response) chunks.push(chunk as Buffer)

  return Buffer.concat(chunks)
}

// Downloads one file over http or https, redirects and proxy variables
// included. An error status rejects with `response.status` on the error.
export async function download(
  address: string,
  config: DownloadConfig = {}
): Promise<DownloadReply> {
  let url = new URL(address)
  let redirects = config.maxRedirects ?? 5

  for (;;) {
    if (!/^https?:$/.test(url.protocol)) {
      throw coded(`${url.protocol} is not http or https`, 'ERR_BAD_PROTOCOL')
    }

    const response = await send(url, config)
    const status = response.statusCode ?? 0
    const {location} = response.headers

    if (REDIRECTS.has(status) && location) {
      response.destroy()

      if (redirects-- <= 0) {
        throw coded('too many redirects', 'ERR_FR_TOO_MANY_REDIRECTS')
      }

      const next = new URL(location, url)
      config.beforeRedirect?.({protocol: next.protocol, href: next.href})
      url = next
      continue
    }

    if (status < 200 || status >= 300) {
      response.destroy()

      throw Object.assign(
        new Error(`Request failed with status code ${status}`),
        {
          code: status >= 500 ? 'ERR_BAD_RESPONSE' : 'ERR_BAD_REQUEST',
          response: {status}
        }
      )
    }

    return {data: await readBody(response), headers: response.headers}
  }
}
