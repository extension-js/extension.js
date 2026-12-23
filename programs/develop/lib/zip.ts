// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {createHash} from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {unzipSync} from 'fflate'
import {type CodedError, codedError} from './coded-error'
import * as messages from './messages'
import {CODES, type ErrorCode, humanLine} from './messaging'
import {tokenExpiry} from './remote-archive'
import {renameSyncWithRetry} from './rename-with-retry'
import {sessionArtifactsRootDir} from './session-paths'

function isZipBuffer(buffer: Buffer): boolean {
  if (buffer.length < 4) return false
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b) return false

  const third = buffer[2]
  const fourth = buffer[3]

  return (
    (third === 0x03 && fourth === 0x04) ||
    (third === 0x05 && fourth === 0x06) ||
    (third === 0x07 && fourth === 0x08)
  )
}

type ZipEntries = Record<string, Uint8Array>

function escapesRoot(root: string, name: string): boolean {
  const target = path.resolve(root, name.replace(/\\/g, '/'))
  const relative = path.relative(root, target)

  return !relative || relative.startsWith('..') || path.isAbsolute(relative)
}

function outsideDestination(name: string): Error {
  return new Error(
    `Refusing to extract zip entry outside the destination: ${name}`
  )
}

// Read and vetted apart from the write, so an archive that will not unpack,
// or would unpack outside its folder, is told from an unwritable destination.
function readEntries(
  zipBuffer: Buffer,
  unreadable: (cause: unknown) => CodedError,
  outside: (entry: string) => CodedError
): ZipEntries {
  let entries: ZipEntries

  try {
    entries = unzipSync(new Uint8Array(zipBuffer))
  } catch (cause) {
    throw unreadable(cause)
  }

  const probeRoot = path.resolve(path.sep, 'extension-archive-root')

  for (const name of Object.keys(entries)) {
    if (escapesRoot(probeRoot, name)) throw outside(name)
  }

  return entries
}

// A zip-slip guard: entries naming absolute paths or escaping the destination
// throw, and symlink entries are never materialized as symlinks.
function writeEntries(entries: ZipEntries, root: string): void {
  fs.mkdirSync(root, {recursive: true})

  for (const [name, data] of Object.entries(entries)) {
    const normalized = name.replace(/\\/g, '/')
    const target = path.resolve(root, normalized)

    if (escapesRoot(root, name)) throw outsideDestination(name)

    if (normalized.endsWith('/')) {
      fs.mkdirSync(target, {recursive: true})
      continue
    }

    fs.mkdirSync(path.dirname(target), {recursive: true})
    fs.writeFileSync(target, data)
  }
}

// The session root holds the managed profile and the last session's logs,
// which the archive never carried, so a re-extract keeps them in place.
function moveSessionArtifacts(from: string, to: string): void {
  const kept = sessionArtifactsRootDir(from)

  if (!fs.existsSync(kept)) return

  const target = sessionArtifactsRootDir(to)

  fs.rmSync(target, {recursive: true, force: true})
  fs.mkdirSync(path.dirname(target), {recursive: true})
  renameSyncWithRetry(kept, target)
}

// An extraction replaces the destination instead of merging into it, so a
// file the archive dropped stops shipping and a failed extract leaves nothing.
function extractBuffer(entries: ZipEntries, destinationPath: string): void {
  humanLine(messages.unpackagingExtension(destinationPath))

  const root = path.resolve(destinationPath)
  const staging = `${root}.extension-staging-${process.pid.toString(36)}-${Date.now().toString(36)}`

  try {
    writeEntries(entries, staging)
  } catch (error) {
    fs.rmSync(staging, {recursive: true, force: true})

    throw error
  }

  try {
    moveSessionArtifacts(root, staging)
    fs.rmSync(root, {recursive: true, force: true})
    fs.mkdirSync(path.dirname(root), {recursive: true})

    try {
      renameSyncWithRetry(staging, root)
    } catch {
      // The staging directory is a sibling, so a rename only fails on a file
      // system that refuses it outright. Copy, then drop the staged tree.
      fs.cpSync(staging, root, {recursive: true})
      fs.rmSync(staging, {recursive: true, force: true})
    }
  } catch (error) {
    try {
      moveSessionArtifacts(staging, root)
    } catch {
      // Best effort: the extract failure below is the error worth reporting.
    }

    fs.rmSync(staging, {recursive: true, force: true})

    throw error
  }

  humanLine(messages.unpackagedSuccessfully())
}

// The message IS the printable block and the CLI prints the message of the
// error it catches. Printing here as well is what showed every failure twice.
function asZipError(
  error: unknown,
  code: ErrorCode,
  frame: (error: unknown) => string
): CodedError {
  const known = Object.values(CODES) as string[]

  // A refusal raised with its own code is already the block to print.
  if (error instanceof Error && known.includes((error as CodedError).code)) {
    return error as CodedError
  }

  return codedError(code, frame(error))
}

// Marks a tree as fetched by this tool from one source, which is what tells
// it apart from a stranger's folder that happens to carry the same name.
export const REMOTE_SOURCE_PROVENANCE_FILE = '.extension-source.json'

// One url is one source however many slashes trail it.
export function sourceKey(source: string): string {
  let end = source.length

  while (end > 0 && source[end - 1] === '/') end--

  return source.slice(0, end)
}

export function readRemoteSource(directory: string): string | undefined {
  try {
    const raw = fs.readFileSync(
      path.join(directory, REMOTE_SOURCE_PROVENANCE_FILE),
      'utf-8'
    )
    const parsed = JSON.parse(raw) as {source?: unknown} | null
    const source = parsed?.source

    return typeof source === 'string' ? sourceKey(source) : undefined
  } catch {
    return undefined
  }
}

// What tells a later run whether the archive at the same address changed.
interface RemoteCopyStamp {
  sha256?: string
  etag?: string
  lastModified?: string
}

function readRemoteStamp(directory: string): RemoteCopyStamp {
  try {
    const parsed = JSON.parse(
      fs.readFileSync(
        path.join(directory, REMOTE_SOURCE_PROVENANCE_FILE),
        'utf-8'
      )
    ) as RemoteCopyStamp | null
    const text = (value: unknown) =>
      typeof value === 'string' && value ? value : undefined

    return {
      sha256: text(parsed?.sha256),
      etag: text(parsed?.etag),
      lastModified: text(parsed?.lastModified)
    }
  } catch {
    return {}
  }
}

// An address that carries a build hash names one archive for good.
function namesOneBuild(url: string): boolean {
  try {
    return /\/(?:[0-9a-f]{12,64}|builds\/[0-9a-f]{7,64})(?=[/.]|$)/i.test(
      new URL(url).pathname
    )
  } catch {
    return false
  }
}

const REMOTE_CHECK_TIMEOUT_MS = 8000

type RemoteCopyState = 'current' | 'changed' | {unchecked: string}

// The cheapest answer first: the digest a host publishes beside the
// archive, then the validators of a HEAD. No answer at all keeps the copy.
async function remoteCopyState(
  url: string,
  stamp: RemoteCopyStamp
): Promise<RemoteCopyState> {
  const ask = (
    target: string,
    method: 'GET' | 'HEAD',
    headers: Record<string, string> = {}
  ) =>
    fetch(target, {
      method,
      headers,
      redirect: 'follow',
      signal: AbortSignal.timeout(REMOTE_CHECK_TIMEOUT_MS)
    })

  try {
    if (stamp.sha256) {
      // A host takes a token in the address only for the archive itself,
      // so beside it the same token travels as a header.
      const beside = new URL(url)
      const token = beside.searchParams.get('t')

      beside.searchParams.delete('t')
      beside.pathname += '.sha256'

      const digest = await ask(
        beside.href,
        'GET',
        token ? {authorization: `Bearer ${token}`} : {}
      )
      const published = digest.ok
        ? (await digest.text()).trim().split(/\s+/)[0]?.toLowerCase()
        : undefined

      if (published && /^[0-9a-f]{64}$/.test(published)) {
        return published === stamp.sha256 ? 'current' : 'changed'
      }
    }

    const head = await ask(url, 'HEAD')
    if (!head.ok) return {unchecked: `HTTP ${head.status}`}

    const etag = head.headers.get('etag')
    const lastModified = head.headers.get('last-modified')

    if (etag && stamp.etag) return etag === stamp.etag ? 'current' : 'changed'

    if (lastModified && stamp.lastModified) {
      return lastModified === stamp.lastModified ? 'current' : 'changed'
    }

    // Nothing to compare: the bytes themselves answer, on a fresh fetch.
    return 'changed'
  } catch (error) {
    return {unchecked: String((error as Error)?.message || error)}
  }
}

export function writeRemoteSource(
  directory: string,
  source: string,
  stamp: RemoteCopyStamp = {}
): void {
  const record = {
    source: sourceKey(source),
    fetchedAt: new Date().toISOString(),
    ...stamp
  }

  try {
    fs.writeFileSync(
      path.join(directory, REMOTE_SOURCE_PROVENANCE_FILE),
      `${JSON.stringify(record, null, 2)}\n`
    )
  } catch {
    // Advisory: a tree we could not stamp is still the tree this run fetched.
    // The next run just has to fetch again instead of recognizing it.
  }
}

// Where a remote archive url lands under targetPath. Exported so a caller can
// vet the destination before anything is downloaded into it.
function remoteZipDestination(url: string, targetPath: string): string {
  const urlNoSearchParams = url.split('?')[0]
  const extname = path.extname(urlNoSearchParams)

  return path.join(targetPath, path.basename(urlNoSearchParams, extname))
}

// A destination this tool did not record as coming from this source is not
// ours to adopt or write over. Its name says nothing about what it holds.
export function assertDestinationIsOurs(
  destinationPath: string,
  source: string
): void {
  if (!fs.existsSync(destinationPath)) return

  let entries: string[] = []

  try {
    entries = fs.readdirSync(destinationPath)
  } catch {
    // Unreadable: leave it alone rather than guess what it holds.
    throw codedError(
      CODES.E_DESTINATION_NOT_EMPTY,
      messages.remoteSourceDestinationTaken(destinationPath, source)
    )
  }

  // An empty folder is what a previous interrupted run leaves behind.
  if (entries.length === 0) return
  if (readRemoteSource(destinationPath) === sourceKey(source)) return

  throw codedError(
    CODES.E_DESTINATION_NOT_EMPTY,
    messages.remoteSourceDestinationTaken(destinationPath, source)
  )
}

interface RemoteArchiveOptions {
  // Unpack here instead of under targetPath/<archive name>.
  destination?: string
  // Keep the copy this tool fetched from the same url path before, instead
  // of fetching it again. The query string, where a share token lives, is
  // not part of that identity and is never written to disk.
  reuse?: boolean
}

export async function downloadAndExtractZip(
  url: string,
  targetPath: string,
  options: RemoteArchiveOptions = {}
): Promise<string> {
  const urlNoSearchParams = url.split('?')[0]
  const destinationPath =
    options.destination ?? remoteZipDestination(url, targetPath)
  const source = options.reuse ? urlNoSearchParams : url

  try {
    assertDestinationIsOurs(destinationPath, source)

    const cached =
      options.reuse && readRemoteSource(destinationPath) === sourceKey(source)
    const stamp = cached ? readRemoteStamp(destinationPath) : {}

    if (cached) {
      const state = namesOneBuild(urlNoSearchParams)
        ? 'current'
        : await remoteCopyState(url, stamp)

      if (state !== 'changed') {
        humanLine(
          state === 'current'
            ? messages.reusingDownloadedProject(
                destinationPath,
                urlNoSearchParams
              )
            : messages.reusingUncheckedDownload(
                destinationPath,
                urlNoSearchParams,
                state.unchecked
              )
        )

        return destinationPath
      }
    }

    let res: Response

    try {
      res = await fetch(url, {redirect: 'follow'})

      // A copy on disk outlives a link that stopped answering.
      if (cached && !res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      if (!cached) throw error

      humanLine(
        messages.reusingUncheckedDownload(
          destinationPath,
          urlNoSearchParams,
          String((error as Error)?.message || error)
        )
      )

      return destinationPath
    }

    const sha256 = (buffer: Buffer) =>
      createHash('sha256').update(buffer).digest('hex')

    if (res.status === 401 || res.status === 403) {
      throw codedError(
        CODES.E_REMOTE_ACCESS_DENIED,
        messages.remoteZipAccessRefused(
          urlNoSearchParams,
          res.status,
          tokenExpiry(url)
        )
      )
    }

    if (!res.ok || !res.body) {
      throw new Error(`HTTP ${res.status} ${res.statusText}`)
    }

    const contentType = String(res.headers.get('content-type') || '')
    const isZipExt = path.extname(urlNoSearchParams).toLowerCase() === '.zip'
    const isZipType = /zip|octet-stream/i.test(contentType)

    // The server answered, with something that is not an archive. That is
    // the URL to fix, so it keeps its own block and never the download one.
    if (!isZipExt && !isZipType) {
      throw codedError(
        CODES.E_REMOTE_ZIP_INVALID,
        messages.invalidRemoteZip(urlNoSearchParams, contentType)
      )
    }

    const arrayBuffer = await res.arrayBuffer()
    const zipBuffer = Buffer.from(arrayBuffer)
    const fetched: RemoteCopyStamp = {
      sha256: sha256(zipBuffer),
      etag: res.headers.get('etag') || undefined,
      lastModified: res.headers.get('last-modified') || undefined
    }

    // The same bytes again: the copy stands, with what the host said now.
    if (cached && stamp.sha256 === fetched.sha256) {
      writeRemoteSource(destinationPath, source, fetched)
      humanLine(
        messages.reusingDownloadedProject(destinationPath, urlNoSearchParams)
      )

      return destinationPath
    }

    humanLine(
      cached
        ? messages.updatingDownloadedProject(urlNoSearchParams)
        : messages.downloadingText(urlNoSearchParams)
    )

    if (!isZipBuffer(zipBuffer)) {
      throw codedError(
        CODES.E_REMOTE_ZIP_INVALID,
        messages.notAZipArchive(urlNoSearchParams, contentType)
      )
    }

    const entries = readEntries(
      zipBuffer,
      (cause) =>
        codedError(
          CODES.E_REMOTE_ZIP_INVALID,
          messages.remoteZipDamaged(urlNoSearchParams, cause)
        ),
      (entry) =>
        codedError(
          CODES.E_REMOTE_ZIP_INVALID,
          messages.zipEntryOutsideFolder({url: urlNoSearchParams}, entry)
        )
    )

    extractBuffer(entries, destinationPath)
    writeRemoteSource(destinationPath, source, fetched)

    return destinationPath
  } catch (error) {
    throw asZipError(
      error,
      CODES.E_REMOTE_DOWNLOAD,
      messages.failedToDownloadOrWriteZIPFileError
    )
  }
}

export async function extractLocalZip(
  zipFilePath: string,
  targetPath: string
): Promise<string> {
  try {
    if (!fs.existsSync(zipFilePath) || !fs.statSync(zipFilePath).isFile()) {
      throw codedError(
        CODES.E_LOCAL_ZIP_NOT_FOUND,
        messages.localZipNotFound(zipFilePath)
      )
    }

    const extname = path.extname(zipFilePath)
    const basename = path.basename(zipFilePath, extname)
    const destinationPath = path.join(targetPath, basename)
    const source = path.resolve(zipFilePath)

    // The extraction replaces the destination, so a folder that merely
    // shares the archive's name is refused exactly like a remote one.
    assertDestinationIsOurs(destinationPath, source)

    const zipBuffer = fs.readFileSync(zipFilePath)

    if (!isZipBuffer(zipBuffer)) {
      throw codedError(
        CODES.E_LOCAL_ZIP_NOT_FOUND,
        messages.localZipUnreadable(zipFilePath)
      )
    }

    const entries = readEntries(
      zipBuffer,
      (cause) =>
        codedError(
          CODES.E_LOCAL_ZIP_NOT_FOUND,
          messages.localZipUnreadable(zipFilePath, cause)
        ),
      (entry) =>
        codedError(
          CODES.E_LOCAL_ZIP_NOT_FOUND,
          messages.zipEntryOutsideFolder({path: zipFilePath}, entry)
        )
    )

    extractBuffer(entries, destinationPath)
    writeRemoteSource(destinationPath, source)

    return destinationPath
  } catch (error) {
    throw asZipError(
      error,
      CODES.E_LOCAL_ZIP_NOT_FOUND,
      messages.failedToWriteZIPFileError
    )
  }
}
