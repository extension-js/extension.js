//  ██████╗██╗     ██╗
// ██╔════╝██║     ██║
// ██║     ██║     ██║
// ██║     ██║     ██║
// ╚██████╗███████╗██║
//  ╚═════╝╚══════╝╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {createHash} from 'node:crypto'

export const DOCS_SOURCE_URL = 'https://extension.js.org/llms-full.txt'
export const DOCS_FOLDER = '.extension-js-docs'
export const DOCS_STAMP_FILE = 'docs.json'
export const DOCS_STAMP_SCHEMA = 1
export const DOCS_GENERATOR = 'extension docs'
export const AGENTS_FILE = 'AGENTS.md'
export const AGENTS_BLOCK_START = '<!-- extension-js-docs:start -->'
export const AGENTS_BLOCK_END = '<!-- extension-js-docs:end -->'

export interface DocsPage {
  title: string
  source: string
  // Posix path under the docs folder, such as commands/build.md.
  file: string
  body: string
}

export interface DocsSnapshot {
  // The site's own opening lines for agents, kept at the top of the index.
  preamble: string
  pages: DocsPage[]
}

export interface DocsStamp {
  generator: typeof DOCS_GENERATOR
  schemaVersion: number
  cliVersion: string
  source: string
  fetchedAt: string
  pages: number
  sha256: string
}

const SOURCE_LINE = /^Source: (https?:\/\/\S+)\s*$/
const SAFE_SEGMENT = /^[a-z0-9][a-z0-9._-]*$/i

// Only the reference under /docs is saved. A segment that is not a plain
// name is refused, so a served path can never write outside the folder.
export function pageFileFor(source: string): string | undefined {
  let pathname: string

  try {
    pathname = new URL(source).pathname
  } catch {
    return undefined
  }

  const segments = pathname.split('/').filter(Boolean)

  if (segments[0] !== 'docs' || segments.length < 2) return undefined

  const rest = segments.slice(1)

  if (!rest.every((segment) => SAFE_SEGMENT.test(segment))) return undefined
  if (rest.some((segment) => segment.startsWith('.'))) return undefined

  return `${rest.join('/')}.md`
}

// A page opens with "# Title" and a "Source: <url>" line right under it.
export function splitDocsPages(text: string): DocsSnapshot {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const starts: number[] = []

  for (let index = 0; index < lines.length - 1; index += 1) {
    if (lines[index].startsWith('# ') && SOURCE_LINE.test(lines[index + 1])) {
      starts.push(index)
    }
  }

  const preamble = lines
    .slice(0, starts[0] ?? lines.length)
    .filter((line) => !/^# /.test(line))
    .filter((line) => !line.includes('may be truncated'))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  const pages: DocsPage[] = []
  const taken = new Set<string>()

  starts.forEach((start, position) => {
    const end = starts[position + 1] ?? lines.length
    const source = SOURCE_LINE.exec(lines[start + 1])?.[1] ?? ''
    const file = pageFileFor(source)

    if (!file || taken.has(file)) return

    taken.add(file)
    pages.push({
      title: lines[start].slice(2).trim(),
      source,
      file,
      body: `${lines.slice(start, end).join('\n').trimEnd()}\n`
    })
  })

  pages.sort((a, b) => a.file.localeCompare(b.file))

  return {preamble, pages}
}

export function docsStamp(
  text: string,
  snapshot: DocsSnapshot,
  context: {cliVersion: string; source: string; fetchedAt: string}
): DocsStamp {
  return {
    generator: DOCS_GENERATOR,
    schemaVersion: DOCS_STAMP_SCHEMA,
    cliVersion: context.cliVersion,
    source: context.source,
    fetchedAt: context.fetchedAt,
    pages: snapshot.pages.length,
    sha256: createHash('sha256').update(text).digest('hex')
  }
}

export function readDocsStamp(raw: string): DocsStamp | undefined {
  try {
    const parsed = JSON.parse(raw) as Partial<DocsStamp>

    return parsed?.generator === DOCS_GENERATOR
      ? (parsed as DocsStamp)
      : undefined
  } catch {
    return undefined
  }
}

function sectionOf(file: string): string {
  const slash = file.indexOf('/')

  return slash === -1 ? 'overview' : file.slice(0, slash)
}

export function renderDocsIndex(
  snapshot: DocsSnapshot,
  stamp: DocsStamp
): string {
  const sections = new Map<string, DocsPage[]>()

  for (const page of snapshot.pages) {
    const section = sectionOf(page.file)

    sections.set(section, [...(sections.get(section) ?? []), page])
  }

  const lines = [
    '# Extension.js docs, saved for this project',
    '',
    `Saved by \`extension docs\` with Extension.js ${stamp.cliVersion} on ${stamp.fetchedAt.slice(0, 10)}, from ${stamp.source}.`,
    'The site documents the latest release. Run `extension docs` again after an upgrade to refresh this folder.',
    'These files are a copy. Edits here are replaced on the next run.',
    ''
  ]

  if (snapshot.preamble) lines.push(snapshot.preamble, '')

  for (const [section, pages] of [...sections].sort(([a], [b]) =>
    a.localeCompare(b)
  )) {
    lines.push(`## ${section}`, '')

    for (const page of pages) lines.push(`- [${page.title}](${page.file})`)

    lines.push('')
  }

  return `${lines.join('\n').trimEnd()}\n`
}

export function renderAgentsBlock(folder: string, cliVersion: string): string {
  return [
    AGENTS_BLOCK_START,
    '## Extension.js docs',
    '',
    `This project builds a browser extension with Extension.js ${cliVersion}. Its docs are saved in \`${folder}/\`, and \`${folder}/README.md\` lists every page.`,
    'Read the matching page before you change the manifest, `extension.config.js` or a build, dev or publish command.',
    'Run `extension docs` to refresh the folder after an upgrade.',
    AGENTS_BLOCK_END
  ].join('\n')
}

export type AgentsFileChange = 'created' | 'updated' | 'unchanged'

// A start marker with no end marker before the next start is a stray one,
// not a block. Replacing from it would take the owner's text with it.
function findAgentsBlock(
  text: string
): {start: number; end: number} | undefined {
  let start = text.indexOf(AGENTS_BLOCK_START)

  while (start !== -1) {
    const end = text.indexOf(AGENTS_BLOCK_END, start)

    if (end === -1) return undefined

    const next = text.indexOf(AGENTS_BLOCK_START, start + 1)

    if (next === -1 || next > end) return {start, end}

    start = next
  }

  return undefined
}

// Only the marked block is ours. Every other byte of the file stays.
export function mergeAgentsFile(
  existing: string | undefined,
  block: string
): {content: string; change: AgentsFileChange} {
  if (existing === undefined) {
    return {content: `${block}\n`, change: 'created'}
  }

  const held = findAgentsBlock(existing)

  if (held) {
    const content =
      existing.slice(0, held.start) +
      block +
      existing.slice(held.end + AGENTS_BLOCK_END.length)

    return {content, change: content === existing ? 'unchanged' : 'updated'}
  }

  const gap = existing.length === 0 || existing.endsWith('\n\n') ? '' : '\n'
  const newline = existing.length > 0 && !existing.endsWith('\n') ? '\n' : ''

  return {content: `${existing}${newline}${gap}${block}\n`, change: 'updated'}
}
