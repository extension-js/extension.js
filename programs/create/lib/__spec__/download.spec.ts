import * as http from 'node:http'
import type * as net from 'node:net'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {download, proxyFor} from '../download'

const PROXY_VARIABLES = ['http_proxy', 'https_proxy', 'all_proxy', 'no_proxy']
const closers: Array<() => void> = []
let savedEnv: NodeJS.ProcessEnv

beforeEach(() => {
  savedEnv = {...process.env}

  for (const name of PROXY_VARIABLES) {
    delete process.env[name]
    delete process.env[name.toUpperCase()]
  }
})

afterEach(() => {
  process.env = savedEnv
  for (const close of closers.splice(0)) close()
})

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  closers.push(() => {
    server.closeAllConnections()
    server.close()
  })

  return `127.0.0.1:${(server.address() as net.AddressInfo).port}`
}

function serve(handler: http.RequestListener) {
  return listen(http.createServer(handler))
}

describe('download', () => {
  it('answers the bytes and the headers, and sends the headers asked for', async () => {
    const host = await serve((request, response) => {
      response.setHeader('content-type', 'application/zip')
      response.end(`agent=${request.headers['user-agent']} ${request.url}`)
    })
    const reply = await download(`http://${host}/a.zip?x=1`, {
      headers: {'User-Agent': 'spec'}
    })

    expect(reply.data.toString()).toBe('agent=spec /a.zip?x=1')
    expect(reply.headers['content-type']).toBe('application/zip')
  })

  it('follows a relative redirect, names each target, and stops at the limit', async () => {
    const host = await serve((request, response) => {
      if (request.url === '/done') return response.end('done')

      response.writeHead(302, {
        location: request.url === '/start' ? '/done' : '/loop'
      })

      response.end()
    })
    const targets: string[] = []
    const reply = await download(`http://${host}/start`, {
      beforeRedirect: ({href}) => targets.push(href)
    })

    expect(reply.data.toString()).toBe('done')
    expect(targets).toEqual([`http://${host}/done`])
    await expect(
      download(`http://${host}/loop`, {maxRedirects: 2})
    ).rejects.toMatchObject({code: 'ERR_FR_TOO_MANY_REDIRECTS'})
  })

  it('never requests the target a redirect check refuses', async () => {
    const asked: string[] = []
    const host = await serve((request, response) => {
      asked.push(String(request.url))
      response.writeHead(302, {location: '/next'})
      response.end()
    })

    await expect(
      download(`http://${host}/start`, {
        beforeRedirect: () => {
          throw new Error('refused')
        }
      })
    ).rejects.toThrow('refused')

    expect(asked).toEqual(['/start'])
  })

  it.each([404, 429, 503])('rejects a %i with its status', async (status) => {
    const host = await serve((_request, response) => {
      response.writeHead(status)
      response.end('no')
    })

    await expect(download(`http://${host}/`)).rejects.toMatchObject({
      message: `Request failed with status code ${status}`,
      response: {status}
    })
  })

  it('ends a server that never answers, by the timeout and by the signal', async () => {
    const host = await serve(() => {})

    await expect(
      download(`http://${host}/`, {timeout: 50})
    ).rejects.toMatchObject({code: 'ECONNABORTED'})

    await expect(
      download(`http://${host}/`, {signal: AbortSignal.timeout(50)})
    ).rejects.toThrow()
  })

  it('rejects a reply cut off before its end', async () => {
    const host = await serve((request, response) => {
      response.writeHead(200, {'content-length': '100'})
      response.write('part')
      setTimeout(() => request.socket.destroy(), 20)
    })

    await expect(download(`http://${host}/`)).rejects.toThrow()
  })

  it('refuses an address that is not http or https', async () => {
    await expect(download('ftp://example.com/a.zip')).rejects.toMatchObject({
      code: 'ERR_BAD_PROTOCOL'
    })
  })
})

describe('download behind a proxy', () => {
  it('sends an http request through the proxy with its login', async () => {
    const seen: Array<string | undefined> = []
    const proxy = await serve((request, response) => {
      seen.push(request.url, request.headers['proxy-authorization'])
      response.end('from the proxy')
    })
    process.env.HTTP_PROXY = `http://me:p%40ss@${proxy}`
    const reply = await download('http://templates.invalid/a.zip')

    expect(reply.data.toString()).toBe('from the proxy')
    expect(seen).toEqual([
      'http://templates.invalid/a.zip',
      `Basic ${Buffer.from('me:p@ss').toString('base64')}`
    ])
  })

  it('opens a tunnel for https and starts TLS inside it', async () => {
    const server = http.createServer()
    const tunnel = new Promise<{target?: string; first: number}>((resolve) => {
      server.on('connect', (request, socket) => {
        socket.on('error', () => {})
        socket.write('HTTP/1.1 200 OK\r\n\r\n')
        socket.once('data', (chunk: Buffer) => {
          resolve({target: request.url, first: chunk[0]})
          socket.destroy()
        })
      })
    })
    process.env.HTTPS_PROXY = `http://${await listen(server)}`
    const asked = download('https://templates.invalid/a.zip')

    await expect(asked).rejects.toThrow()
    expect(await tunnel).toEqual({target: 'templates.invalid:443', first: 0x16})
  })

  it('says what a proxy that refuses the tunnel answered', async () => {
    const server = http.createServer()
    server.on('connect', (_request, socket) => {
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
    })

    process.env.HTTPS_PROXY = await listen(server)

    await expect(
      download('https://templates.invalid/a.zip')
    ).rejects.toMatchObject({
      code: 'ERR_PROXY_TUNNEL',
      message: expect.stringContaining('answered 407')
    })
  })

  it.each([
    ['templates.invalid', undefined],
    ['.invalid', undefined],
    ['*', undefined],
    ['other.com, templates.invalid:443', undefined],
    ['templates.invalid:8443', 'proxy.invalid:3128'],
    ['lates.invalid', 'proxy.invalid:3128']
  ])('with NO_PROXY=%s goes through %s', (noProxy, host) => {
    process.env.HTTPS_PROXY = 'http://proxy.invalid:3128'
    process.env.NO_PROXY = noProxy

    expect(proxyFor(new URL('https://templates.invalid/a.zip'))?.host).toBe(
      host
    )
  })
})
