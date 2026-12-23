import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as http from 'node:http'
import os from 'node:os'
import * as path from 'node:path'
import {strToU8, zipSync} from 'fflate'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {downloadAndExtractZip, extractLocalZip} from '../zip'

const created: string[] = []
const servers: http.Server[] = []

function makeTempDir(prefix: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix))
  created.push(dir)

  return dir
}

// Serves whatever the current handler returns on 127.0.0.1, so nothing in
// these specs leaves the process or writes outside the temp dir.
async function serve(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void
): Promise<string> {
  const server = http.createServer(handler)
  servers.push(server)

  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', resolve)
  })

  const address = server.address() as {port: number}

  return `http://127.0.0.1:${address.port}`
}

function sendZip(res: http.ServerResponse, files: Record<string, string>) {
  const body = Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(files).map(([name, content]) => [name, strToU8(content)])
      )
    )
  )

  res.writeHead(200, {'content-type': 'application/zip'})
  res.end(body)
}

let logSpy: ReturnType<typeof vi.spyOn>
let errorSpy: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(async () => {
  for (const server of servers) {
    await new Promise<void>((resolve) => {
      server.close(() => resolve())
    })
  }

  servers.length = 0
})

afterEach(() => {
  vi.restoreAllMocks()

  for (const d of created) {
    try {
      fs.rmSync(d, {recursive: true, force: true})
    } catch {
      // Ignore
    }
  }

  created.length = 0
})

describe('extractLocalZip', () => {
  it('extracts a real local .zip into <target>/<basename>', async () => {
    const root = makeTempDir('extjs-zip-ok-')
    const zipPath = path.join(root, 'my-extension.zip')
    fs.writeFileSync(
      zipPath,
      Buffer.from(zipSync({'manifest.json': strToU8('{"name":"x"}')}))
    )

    const target = makeTempDir('extjs-zip-out-')
    const dest = await extractLocalZip(zipPath, target)

    expect(dest).toBe(path.join(target, 'my-extension'))
    expect(fs.existsSync(path.join(dest, 'manifest.json'))).toBe(true)
  })

  it('rejects an HTML login page disguised as a .zip with a clear message', async () => {
    const root = makeTempDir('extjs-zip-html-')
    const zipPath = path.join(root, 'login.zip')
    fs.writeFileSync(zipPath, '<!DOCTYPE html><html>Sign in to Slack</html>')

    const target = makeTempDir('extjs-zip-html-out-')
    await expect(extractLocalZip(zipPath, target)).rejects.toThrow(
      /isn't a ZIP archive/i
    )
  })

  it('replaces its own earlier extraction of the same archive', async () => {
    const root = makeTempDir('extjs-zip-again-')
    const zipPath = path.join(root, 'my-extension.zip')
    const target = makeTempDir('extjs-zip-again-out-')

    fs.writeFileSync(zipPath, Buffer.from(zipSync({'old.js': strToU8('1')})))
    await extractLocalZip(zipPath, target)

    fs.writeFileSync(zipPath, Buffer.from(zipSync({'new.js': strToU8('2')})))
    const dest = await extractLocalZip(zipPath, target)

    expect(fs.existsSync(path.join(dest, 'new.js'))).toBe(true)
    expect(fs.existsSync(path.join(dest, 'old.js'))).toBe(false)
  })

  // The extraction replaces its destination, so a folder that only shares
  // the archive's name has to survive it untouched.
  it('refuses a same-named folder it did not extract', async () => {
    const root = makeTempDir('extjs-zip-local-stranger-')
    const zipPath = path.join(root, 'my-extension.zip')
    fs.writeFileSync(
      zipPath,
      Buffer.from(zipSync({'manifest.json': strToU8('{"name":"x"}')}))
    )

    const target = makeTempDir('extjs-zip-local-stranger-out-')
    const stranger = path.join(target, 'my-extension')
    fs.mkdirSync(stranger)
    fs.writeFileSync(path.join(stranger, 'keep-me.txt'), 'local work')

    const error = await extractLocalZip(zipPath, target).then(
      () => undefined,
      (reason: Error) => reason
    )

    expect(error?.message).toMatch(/wasn't extracted from this ZIP file/i)
    expect(error?.message).not.toMatch(/Couldn't download the ZIP file/i)
    expect(fs.readdirSync(stranger)).toEqual(['keep-me.txt'])
  })

  it('rejects a missing file', async () => {
    const target = makeTempDir('extjs-zip-missing-')
    await expect(
      extractLocalZip(path.join(target, 'nope.zip'), target)
    ).rejects.toThrow(/not found/i)
  })
})

// The refresh policy for an archive-shaped source: a .zip url names a single
// artifact, so it is refetched every run and the tree is replaced, which is
// also the only way a file deleted upstream stops shipping.
describe('downloadAndExtractZip', () => {
  it('replaces the previous extraction instead of merging into it', async () => {
    const target = makeTempDir('extjs-zip-refetch-')
    let version = 1
    const origin = await serve((_req, res) => {
      if (version === 1) {
        sendZip(res, {
          'manifest.json': '{"version":"1.0.0"}',
          'public/leaked.txt': 'deleted upstream',
          'gone.js': 'export const gone = true'
        })

        return
      }

      sendZip(res, {'manifest.json': '{"version":"2.0.0"}'})
    })

    // The same url twice: provenance is url-keyed, so this is one source
    // whose content changed, which is exactly the case that leaked files.
    const url = `${origin}/examples.zip`
    const first = await downloadAndExtractZip(url, target)
    expect(fs.existsSync(path.join(first, 'public', 'leaked.txt'))).toBe(true)

    version = 2
    const second = await downloadAndExtractZip(url, target)

    expect(second).toBe(first)
    expect(fs.readFileSync(path.join(second, 'manifest.json'), 'utf-8')).toBe(
      '{"version":"2.0.0"}'
    )

    expect(fs.existsSync(path.join(second, 'public', 'leaked.txt'))).toBe(false)
    expect(fs.existsSync(path.join(second, 'gone.js'))).toBe(false)
  })

  it('keeps the session root of the previous extraction while dropping its files', async () => {
    const target = makeTempDir('extjs-zip-session-root-')
    let version = 1
    const origin = await serve((_req, res) => {
      if (version === 1) {
        sendZip(res, {
          'manifest.json': '{"version":"1.0.0"}',
          'gone.js': 'export const gone = true'
        })

        return
      }

      sendZip(res, {'manifest.json': '{"version":"2.0.0"}'})
    })

    const url = `${origin}/examples.zip`
    const first = await downloadAndExtractZip(url, target)
    const sessionRoot = path.join(first, 'dist', 'extension-js')
    const readyFile = path.join(sessionRoot, 'chromium', 'ready.json')
    const profileFile = path.join(
      sessionRoot,
      'profiles',
      'chromium-profile',
      'dev',
      'Local State'
    )

    fs.mkdirSync(path.dirname(readyFile), {recursive: true})
    fs.writeFileSync(readyFile, '{"runId":"session-root-first-run"}')
    fs.mkdirSync(path.dirname(profileFile), {recursive: true})
    fs.writeFileSync(profileFile, 'profile-bytes-session-root')
    fs.mkdirSync(path.join(first, 'dist', 'chromium'), {recursive: true})
    fs.writeFileSync(path.join(first, 'dist', 'chromium', 'stale.js'), '')

    version = 2
    const second = await downloadAndExtractZip(url, target)

    expect(second).toBe(first)
    expect(fs.readFileSync(readyFile, 'utf-8')).toBe(
      '{"runId":"session-root-first-run"}'
    )

    expect(fs.readFileSync(profileFile, 'utf-8')).toBe(
      'profile-bytes-session-root'
    )

    expect(fs.existsSync(path.join(second, 'gone.js'))).toBe(false)
    expect(fs.existsSync(path.join(second, 'dist', 'chromium'))).toBe(false)
    expect(fs.readdirSync(target)).toEqual(['examples'])
  })

  it('refuses an archive with an entry outside its folder and writes nothing', async () => {
    const target = makeTempDir('extjs-zip-partial-')
    const origin = await serve((_req, res) => {
      // The second entry escapes, after a first one that is fine: nothing of
      // the archive may land, and the refusal is the archive's, not the network's.
      sendZip(res, {
        'written-first.txt': 'landed',
        '../escapes.txt': 'hostile'
      })
    })

    const url = `${origin}/examples.zip`
    const error = await downloadAndExtractZip(url, target).then(
      () => undefined,
      (reason: Error & {code?: string}) => reason
    )

    expect(error?.code).toBe('E_REMOTE_ZIP_INVALID')
    // A retry fetches the same archive, so this is no damaged download.
    expect(error?.message).toContain(
      'The ZIP archive at the remote URL contains a path outside its folder, so it was refused. Nothing was written.'
    )

    expect(error?.message).toContain('ENTRY ../escapes.txt')
    expect(error?.message).not.toMatch(/damaged|try again/i)
    expect(error?.message).not.toMatch(/Couldn't download the ZIP file/i)

    expect(fs.existsSync(path.join(target, 'examples'))).toBe(false)
    expect(fs.readdirSync(target)).toEqual([])
  })

  it('refuses a destination it never recorded as this url download', async () => {
    const target = makeTempDir('extjs-zip-stranger-')
    const stranger = path.join(target, 'examples')
    fs.mkdirSync(stranger, {recursive: true})
    fs.writeFileSync(path.join(stranger, 'keep-me.txt'), 'local work')

    const origin = await serve((_req, res) => {
      sendZip(res, {'manifest.json': '{}'})
    })

    const error = await downloadAndExtractZip(
      `${origin}/examples.zip`,
      target
    ).then(
      () => undefined,
      (reason: Error) => reason
    )

    // The refusal is its own block, not the reason line of a download failure.
    expect(error?.message).toMatch(/isn't a download from this URL/i)
    expect(error?.message).not.toMatch(/Couldn't download the ZIP file/i)
    expect(fs.readdirSync(stranger)).toEqual(['keep-me.txt'])
  })

  it('renders a failure block exactly once', async () => {
    const target = makeTempDir('extjs-zip-once-')
    const origin = await serve((_req, res) => {
      res.writeHead(404, {'content-type': 'text/plain'})
      res.end('nope')
    })

    let thrown: unknown

    try {
      await downloadAndExtractZip(`${origin}/examples.zip`, target)
    } catch (error) {
      thrown = error
    }

    expect(thrown).toBeInstanceOf(Error)

    const printedByTheCli = (thrown as Error).message
    const printedHere = [...logSpy.mock.calls, ...errorSpy.mock.calls]
      .map((call) => String(call[0]))
      .join('\n')

    const needle = "Couldn't download the ZIP file or write it to disk."
    const haystack = `${printedHere}\n${printedByTheCli}`

    expect(haystack.split(needle).length - 1).toBe(1)
  })
})

describe('a remote archive sent to one folder', () => {
  it('lands in the named destination instead of under the target', async () => {
    const target = makeTempDir('extjs-zip-destination-')
    const destination = path.join(target, 'elsewhere', 'copy')
    const origin = await serve((_req, res) => {
      sendZip(res, {'manifest.json': '{"version":"1.0.0"}'})
    })

    const landed = await downloadAndExtractZip(
      `${origin}/examples.zip`,
      target,
      {destination}
    )

    expect(landed).toBe(destination)
    expect(fs.existsSync(path.join(target, 'examples'))).toBe(false)
    expect(fs.existsSync(path.join(destination, 'manifest.json'))).toBe(true)
  })

  it('reuses its own copy of the url path and never stores the token', async () => {
    const target = makeTempDir('extjs-zip-reuse-')
    const destination = path.join(target, 'cached')
    let hits = 0
    const origin = await serve((req, res) => {
      if (req.url?.includes('.sha256')) {
        res.writeHead(404)
        res.end()

        return
      }

      if (req.method === 'HEAD') {
        res.writeHead(200, {etag: '"one"'})
        res.end()

        return
      }

      hits += 1
      res.setHeader('etag', '"one"')
      sendZip(res, {'manifest.json': '{"version":"1.0.0"}'})
    })

    const first = await downloadAndExtractZip(
      `${origin}/chrome.zip?t=first-token`,
      target,
      {destination, reuse: true}
    )
    const second = await downloadAndExtractZip(
      `${origin}/chrome.zip?t=second-token`,
      target,
      {destination, reuse: true}
    )

    expect(second).toBe(first)
    expect(hits).toBe(1)

    const stamp = fs.readFileSync(
      path.join(destination, '.extension-source.json'),
      'utf-8'
    )

    expect(stamp).toContain(`${origin}/chrome.zip`)
    expect(stamp).not.toContain('token')

    const printed = logSpy.mock.calls
      .map((call: unknown[]) => String(call[0]))
      .join('\n')
    expect(printed).toContain('Using the extension already downloaded here')
    expect(printed).not.toContain('first-token')
  })

  // A channel link keeps its address while the archive behind it changes.
  function channel(options: {digest: boolean}) {
    const state = {version: '1.0.0', fetches: 0, down: false}
    const body = () =>
      Buffer.from(
        zipSync({
          'manifest.json': strToU8(`{"version":"${state.version}"}`),
          [`only-in-${state.version}.txt`]: strToU8('x')
        })
      )

    const handler = (req: http.IncomingMessage, res: http.ServerResponse) => {
      if (state.down) {
        res.writeHead(503)
        res.end()

        return
      }

      const digest = createHash('sha256').update(body()).digest('hex')

      if (req.url?.includes('.sha256')) {
        // The token rides the address for the archive alone.
        const allowed =
          options.digest &&
          !req.url.includes('t=') &&
          req.headers.authorization === 'Bearer token'

        res.writeHead(allowed ? 200 : 400)
        res.end(allowed ? `${digest}  chrome.zip\n` : '')

        return
      }

      if (req.method === 'HEAD') {
        res.writeHead(200, options.digest ? {} : {etag: `"${digest}"`})
        res.end()

        return
      }

      state.fetches += 1
      res.writeHead(200, {
        'content-type': 'application/zip',
        ...(options.digest ? {} : {etag: `"${digest}"`})
      })

      res.end(body())
    }

    return {state, handler}
  }

  const printed = () =>
    logSpy.mock.calls.map((call: unknown[]) => String(call[0])).join('\n')

  it.each([
    ['the digest beside the archive', true],
    ['the ETag of the archive', false]
  ])('keeps an unchanged copy and refetches a changed one, by %s', async (_, digest) => {
    const target = makeTempDir('extjs-zip-channel-')
    const destination = path.join(target, 'cached')
    const {state, handler} = channel({digest})
    const url = `${await serve(handler)}/channels/main/chrome.zip?t=token`
    const run = () =>
      downloadAndExtractZip(url, target, {destination, reuse: true})
    const version = () =>
      JSON.parse(
        fs.readFileSync(path.join(destination, 'manifest.json'), 'utf-8')
      ).version

    await run()
    await run()

    expect(state.fetches).toBe(1)
    expect(printed()).toContain('which is up to date')

    state.version = '2.0.0'
    await run()

    expect(state.fetches).toBe(2)
    expect(version()).toBe('2.0.0')
    expect(fs.existsSync(path.join(destination, 'only-in-1.0.0.txt'))).toBe(
      false
    )

    expect(printed()).toContain('updating to the newest version')
    expect(printed()).not.toContain('token')
  })

  it('keeps the copy, and says it could not check, when the host does not answer', async () => {
    const target = makeTempDir('extjs-zip-channel-down-')
    const destination = path.join(target, 'cached')
    const {state, handler} = channel({digest: true})
    const url = `${await serve(handler)}/channels/main/chrome.zip?t=token`
    const run = () =>
      downloadAndExtractZip(url, target, {destination, reuse: true})

    await run()
    state.version = '2.0.0'
    state.down = true

    expect(await run()).toBe(destination)
    expect(state.fetches).toBe(1)
    expect(printed()).toContain(
      'Could not check for a newer version (HTTP 503)'
    )

    expect(
      fs.readFileSync(path.join(destination, 'manifest.json'), 'utf-8')
    ).toContain('1.0.0')
  })

  it('never asks about an address that names one build', async () => {
    const target = makeTempDir('extjs-zip-build-')
    const destination = path.join(target, 'cached')
    let requests = 0
    const origin = await serve((_req, res) => {
      requests += 1
      sendZip(res, {'manifest.json': '{"version":"1.0.0"}'})
    })
    const url = `${origin}/builds/0a1b2c3/chrome.zip`

    await downloadAndExtractZip(url, target, {destination, reuse: true})
    await downloadAndExtractZip(url, target, {destination, reuse: true})

    expect(requests).toBe(1)
  })

  it('fetches again without reuse, even into its own folder', async () => {
    const target = makeTempDir('extjs-zip-no-reuse-')
    const destination = path.join(target, 'copy')
    let hits = 0
    const origin = await serve((_req, res) => {
      hits += 1
      sendZip(res, {'manifest.json': `{"version":"${hits}.0.0"}`})
    })

    await downloadAndExtractZip(`${origin}/chrome.zip`, target, {destination})
    await downloadAndExtractZip(`${origin}/chrome.zip`, target, {destination})

    expect(hits).toBe(2)
    expect(
      fs.readFileSync(path.join(destination, 'manifest.json'), 'utf-8')
    ).toBe('{"version":"2.0.0"}')
  })

  it('refuses a stranger folder at the destination', async () => {
    const target = makeTempDir('extjs-zip-dest-stranger-')
    const destination = path.join(target, 'taken')
    fs.mkdirSync(destination, {recursive: true})
    fs.writeFileSync(path.join(destination, 'keep-me.txt'), 'local work')
    const origin = await serve((_req, res) => {
      sendZip(res, {'manifest.json': '{}'})
    })

    const error = await downloadAndExtractZip(`${origin}/chrome.zip`, target, {
      destination,
      reuse: true
    }).then(
      () => undefined,
      (reason: Error & {code?: string}) => reason
    )

    expect(error?.code).toBe('E_DESTINATION_NOT_EMPTY')
    expect(fs.readdirSync(destination)).toEqual(['keep-me.txt'])
  })
})

// One cause, one code: a reply that is not an archive and an archive that
// will not unpack are the URL's to fix, a failed transport is not.
describe('the code a remote archive failure carries', () => {
  const damaged = Buffer.concat([
    Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    Buffer.from('cut short on the way down '.repeat(8))
  ])

  async function failure(
    handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
    name = 'examples.zip'
  ) {
    const origin = await serve(handler)
    const target = makeTempDir('extjs-zip-code-')
    const error = await downloadAndExtractZip(`${origin}/${name}`, target).then(
      () => undefined,
      (reason: Error & {code?: string}) => reason
    )

    expect(fs.readdirSync(target)).toEqual([])

    return {code: error?.code, message: String(error?.message)}
  }

  it.each([
    [
      'a page behind a .zip name',
      'examples.zip',
      'text/html; charset=utf-8',
      Buffer.from('<!doctype html><html>Sign in</html>'),
      /isn't a ZIP archive/
    ],
    [
      'a page with no ZIP name or type',
      'download',
      'text/html',
      Buffer.from('<html>Sign in</html>'),
      /doesn't point to a ZIP archive/
    ],
    [
      'an archive that will not unpack',
      'examples.zip',
      'application/zip',
      damaged,
      /The ZIP archive at the remote URL is damaged\.[\s\S]*invalid zip data/
    ]
  ])('is E_REMOTE_ZIP_INVALID for %s, as its own block', async (_label, name, type, body, sentence) => {
    const {code, message} = await failure((_req, res) => {
      res.writeHead(200, {'content-type': type})
      res.end(body)
    }, name)

    expect(code).toBe('E_REMOTE_ZIP_INVALID')
    expect(message).toMatch(sentence)
    expect(message).not.toMatch(/Couldn't download the ZIP file/)
    expect(message.match(/⏵⏵⏵/g)).toHaveLength(1)
  })

  it('stays E_REMOTE_DOWNLOAD when the server answers 404', async () => {
    const {code, message} = await failure((_req, res) => {
      res.writeHead(404)
      res.end('nope')
    })

    expect(code).toBe('E_REMOTE_DOWNLOAD')
    // Unpacking is never this code's, so its message names only the two
    // things it covers.
    expect(message).toMatch(
      /Couldn't download the ZIP file or write it to disk\./
    )

    expect(message).not.toMatch(/extract|unpack/i)
  })

  it.each([
    401, 403
  ])('is E_REMOTE_ACCESS_DENIED for a %s, as its own block', async (status) => {
    const {code, message} = await failure((_req, res) => {
      res.writeHead(status)
      res.end('no')
    }, 'chrome.zip?t=secret-token')

    expect(code).toBe('E_REMOTE_ACCESS_DENIED')
    expect(message).toMatch(
      new RegExp(`refused access to this link \\(HTTP ${status}\\)`)
    )

    expect(message).toMatch(
      /expired, been revoked, or been changed while copying/
    )

    expect(message).toMatch(/on one line/)
    expect(message).not.toMatch(/Couldn't download the ZIP file/)
    expect(message).not.toMatch(/secret-token/)
    expect(message.match(/⏵⏵⏵/g)).toHaveLength(1)
  })

  it('names the expiry a refused token carries', async () => {
    const exp = Math.floor(Date.UTC(2026, 0, 2) / 1000)
    const token = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({exp})).toString('base64url')}.sig`
    const {code, message} = await failure((_req, res) => {
      res.writeHead(401)
      res.end('no')
    }, `chrome.zip?t=${token}`)

    expect(code).toBe('E_REMOTE_ACCESS_DENIED')
    expect(message).toMatch(/EXPIRED 2026-01-02T00:00:00\.000Z/)
  })

  it('refuses a local file with an entry outside its folder in its own words', async () => {
    const root = makeTempDir('extjs-zip-local-outside-')
    const zipPath = path.join(root, 'hostile.zip')
    fs.writeFileSync(
      zipPath,
      Buffer.from(
        zipSync({
          'manifest.json': strToU8('{}'),
          '../escapes.txt': strToU8('hostile')
        })
      )
    )

    const target = makeTempDir('extjs-zip-local-outside-out-')
    const error = await extractLocalZip(zipPath, target).then(
      () => undefined,
      (reason: Error & {code?: string}) => reason
    )

    expect(error?.code).toBe('E_LOCAL_ZIP_NOT_FOUND')
    expect(error?.message).toContain(
      'The ZIP file contains a path outside its folder, so it was refused. Nothing was written.'
    )

    expect(error?.message).toContain('ENTRY ../escapes.txt')
    expect(error?.message).not.toMatch(/isn't a ZIP archive|try again/i)
    expect(fs.readdirSync(target)).toEqual([])
  })

  it('gives a local file that will not unpack its own block, with no URL advice', async () => {
    const root = makeTempDir('extjs-zip-local-')
    const zipPath = path.join(root, 'cut.zip')
    fs.writeFileSync(zipPath, damaged)

    const error = await extractLocalZip(
      zipPath,
      makeTempDir('extjs-zip-local-out-')
    ).then(
      () => undefined,
      (reason: Error & {code?: string}) => reason
    )

    expect(error?.code).toBe('E_LOCAL_ZIP_NOT_FOUND')
    expect(error?.message).toMatch(/isn't a ZIP archive that can be unpacked/)
    expect(error?.message).toContain('invalid zip data')
    expect(error?.message).not.toMatch(/network|login page/i)
  })
})

// stdout is the machine's under json, so the lines about the download move
// to stderr there and stay on stdout for a person.
describe('the human lines around a remote fetch', () => {
  const priorOutput = process.env.EXTENSION_OUTPUT

  afterEach(() => {
    if (priorOutput === undefined) delete process.env.EXTENSION_OUTPUT
    else process.env.EXTENSION_OUTPUT = priorOutput
  })

  async function fetchOnce() {
    const origin = await serve((_req, res) => {
      sendZip(res, {'manifest.json': '{}'})
    })

    await downloadAndExtractZip(
      `${origin}/examples.zip`,
      makeTempDir('extjs-zip-lines-')
    )
  }

  it('go to stderr in machine mode and leave stdout alone', async () => {
    process.env.EXTENSION_OUTPUT = 'json'
    const stderr = vi
      .spyOn(process.stderr, 'write')
      .mockImplementation(() => true)
    const stdout = vi
      .spyOn(process.stdout, 'write')
      .mockImplementation(() => true)

    await fetchOnce()

    const written = stderr.mock.calls.map((call) => String(call[0])).join('')
    expect(written).toContain('Downloading the browser extension')
    expect(written).toContain('Unpackaging the browser extension')
    expect(written).toContain('Extension unpackaged.')
    expect(stdout).not.toHaveBeenCalled()
    expect(logSpy).not.toHaveBeenCalled()
  })

  it('stay on stdout for a person', async () => {
    delete process.env.EXTENSION_OUTPUT

    await fetchOnce()

    const printed = logSpy.mock.calls
      .map((call: unknown[]) => String(call[0]))
      .join('\n')
    expect(printed).toContain('Downloading the browser extension')
    expect(printed).toContain('Extension unpackaged.')
  })
})
