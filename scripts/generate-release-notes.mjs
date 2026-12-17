#!/usr/bin/env node

// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'

const DEFAULT_REPO_URL = 'https://github.com/extension-js/extension.js'
const DEFAULT_HIGHLIGHTS_FILE = 'RELEASE_HIGHLIGHTS.md'

function getArg(flag) {
  const index = process.argv.indexOf(flag)
  if (index === -1) return undefined

  return process.argv[index + 1]
}

function git(args) {
  return execFileSync('git', args, {encoding: 'utf8'}).trim()
}

function gitOrEmpty(args) {
  try {
    return git(args)
  } catch {
    return ''
  }
}

// Both subject styles stay listed so anchors still resolve against the history
// written before the release commits moved to the house style.
const RELEASE_MACHINERY_GREP = [
  '--grep=^release\\((stable|next|canary)\\): v[0-9]',
  '--grep=^chore\\(release\\): move changelog to v[0-9]',
  '--grep=^Release (stable|next|canary) v[0-9]',
  '--grep=^Move the changelog to v[0-9]'
]

function findAnchor(toRef, currentVersion) {
  const log = gitOrEmpty([
    'log',
    toRef,
    '-E',
    ...RELEASE_MACHINERY_GREP,
    '--format=%H%x09%s',
    '-n',
    '50'
  ])
  if (!log) return ''

  const currentTag = currentVersion ? `v${currentVersion}` : ''

  for (const line of log.split('\n')) {
    const [sha, subject = ''] = line.split('\t')
    if (!sha) continue
    if (currentTag && subject.includes(`${currentTag} `)) continue
    if (currentTag && subject.endsWith(currentTag)) continue

    return sha
  }

  return ''
}

function resolveRange(currentVersion, fromRef, toRef) {
  if (fromRef) return `${fromRef}..${toRef}`

  const anchor = findAnchor(toRef, currentVersion)

  return anchor ? `${anchor}..${toRef}` : toRef
}

// Commit collection

const RECORD = '\x1e'

/** @typedef {{path: string, before: any, after: any}} Manifest */
/** @typedef {{full: string, short: string, subject: string, files?: string[], manifests?: Manifest[]}} Commit */

function readJsonAt(ref, file) {
  try {
    return JSON.parse(git(['show', `${ref}:${file}`]))
  } catch {
    return null
  }
}

/** @returns {Commit[]} */
function getCommits(range) {
  const output = gitOrEmpty([
    'log',
    range,
    '--no-merges',
    '-E',
    '--invert-grep',
    ...RELEASE_MACHINERY_GREP,
    '--name-only',
    `--pretty=format:${RECORD}%H\t%h\t%s`
  ])

  if (!output) return []

  return output
    .split(RECORD)
    .map((record) => {
      const [head = '', ...rest] = record.split('\n')
      const [full, short, ...subjectParts] = head.split('\t')
      const files = rest.map((line) => line.trim()).filter(Boolean)
      const manifests = files.filter(isPublishedManifest).map((file) => ({
        path: file,
        before: readJsonAt(`${full}^`, file),
        after: readJsonAt(full, file)
      }))

      return {
        full,
        short,
        subject: subjectParts.join('\t').trim(),
        files,
        manifests
      }
    })
    .filter((commit) => commit.short && commit.subject)
}

// What reaches a user

// The four npm packages, and the two extensions built into extension-develop.
const SHIPPED_ROOTS = [
  'programs/extension/',
  'programs/develop/',
  'programs/create/',
  'programs/install/',
  'extensions/extension-js-devtools/',
  'extensions/extension-js-theme/'
]

const NOT_SHIPPED = [
  /(^|\/)__spec__\//,
  /(^|\/)__fixtures__\//,
  /(^|\/)fixtures\//,
  /\.(spec|test)\.[cm]?[jt]sx?$/,
  /(^|\/)vitest\.config\.[cm]?[jt]s$/,
  /(^|\/)rslib\.config\.[cm]?[jt]s$/,
  /(^|\/)tsconfig[^/]*\.json$/,
  /(^|\/)turbo\.json$/,
  /(^|\/)package\.json$/,
  /\.md$/
]

// The contract files are copied into extension-develop as they are.
const SHIPPED_ANYWAY = /^programs\/extension\/__spec__\/contract\/.+(?<!\.ts)$/

const DEPENDENCY_FIELDS = [
  'dependencies',
  'optionalDependencies',
  'peerDependencies'
]

const SURFACE_FIELDS = ['bin', 'exports', 'main', 'types', 'files', 'engines']

function isPublishedManifest(file) {
  return /^programs\/(extension|develop|create|install)\/package\.json$/.test(
    file
  )
}

function shipsInAPackage(file) {
  if (SHIPPED_ANYWAY.test(file)) return true
  if (!SHIPPED_ROOTS.some((root) => file.startsWith(root))) return false

  return !NOT_SHIPPED.some((pattern) => pattern.test(file))
}

function sameJson(a, b) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
}

/** @param {Manifest} manifest */
function dependencyMoves(manifest) {
  const moves = []

  for (const field of DEPENDENCY_FIELDS) {
    const before = manifest.before?.[field] || {}
    const after = manifest.after?.[field] || {}

    for (const name of new Set([
      ...Object.keys(before),
      ...Object.keys(after)
    ])) {
      if (before[name] === after[name]) continue
      // A sibling package moves with every release, which the version says.
      if (/^workspace:/.test(before[name] || after[name])) continue

      moves.push({name, from: before[name], to: after[name]})
    }
  }

  return moves
}

/** @param {Manifest} manifest */
function surfaceMoved(manifest) {
  return SURFACE_FIELDS.some(
    (field) => !sameJson(manifest.before?.[field], manifest.after?.[field])
  )
}

// shipped: a published package holds different code or a different surface.
// dependency: the only change is what a published package installs.
// internal: nothing a user installs or runs is different.
/** @param {Commit} commit */
function classify(commit) {
  const manifests = commit.manifests || []

  if (
    (commit.files || []).some(shipsInAPackage) ||
    manifests.some(surfaceMoved)
  ) {
    return 'shipped'
  }

  return manifests.some((manifest) => dependencyMoves(manifest).length > 0)
    ? 'dependency'
    : 'internal'
}

function plainRange(range) {
  return String(range).replace(/^[\^~]/, '')
}

// One entry per package over the whole range, oldest version to newest.
/** @param {Commit[]} commits newest first, as git log prints them */
function dependencyChanges(commits) {
  /** @type {Map<string, {from?: string, to?: string}>} */
  const byName = new Map()

  for (const commit of [...commits].reverse()) {
    for (const manifest of commit.manifests || []) {
      for (const move of dependencyMoves(manifest)) {
        const seen = byName.get(move.name)

        byName.set(move.name, {
          from: seen ? seen.from : move.from,
          to: move.to
        })
      }
    }
  }

  return [...byName.entries()]
    .filter(([, move]) => move.from !== move.to)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, move]) => {
      if (!move.from) return `added ${name} ${plainRange(move.to)}`
      if (!move.to) return `removed ${name}`

      return `${name} ${plainRange(move.from)} to ${plainRange(move.to)}`
    })
}

function anchorVersion(toRef, currentVersion) {
  const anchor = findAnchor(toRef, currentVersion)
  if (!anchor) return ''

  const subject = gitOrEmpty(['log', '-1', '--format=%s', anchor])
  const match = subject.match(/v(\d+\.\d+\.\d+[^\s]*)$/)

  return match ? match[1] : ''
}

// Removing one comment can join the text around it into a new marker
// (`<!-<!-- x -->-`), so scan again from the start until none is left.
export function stripHtmlComments(text) {
  const opener = '<!--'
  const closer = '-->'
  let rest = text

  for (;;) {
    const open = rest.indexOf(opener)
    if (open === -1) return rest

    const close = rest.indexOf(closer, open + opener.length)
    // An opener that never closes loses only its marker, the text stays.
    const end = close === -1 ? open + opener.length : close + closer.length

    rest = rest.slice(0, open) + rest.slice(end)
  }
}

// An opener with no closer swallows every heading after it, so the release
// would ship without them. That stops the release before it is tagged.
export function assertCommentsClosed(text, file = 'the highlights file') {
  let from = 0

  for (;;) {
    const open = text.indexOf('<!--', from)
    if (open === -1) return

    const close = text.indexOf('-->', open + 4)

    if (close === -1) {
      const line = text.slice(0, open).split('\n').length

      throw new Error(
        `${file} opens a comment on line ${line} that is never closed with -->, so the sections after it would be left out of the notes`
      )
    }

    from = close + 3
  }
}

function readSection(file, title) {
  if (!file || !existsSync(file)) return []

  const text = readFileSync(file, 'utf8')
  assertCommentsClosed(text, file)
  const raw = stripHtmlComments(text)
  const lines = raw.split('\n')
  const heading = new RegExp(`^##\\s+${title}\\s*$`, 'i')
  const start = lines.findIndex((line) => heading.test(line))

  if (start === -1) return []

  const highlights = []

  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^##\s+/.test(line)) break

    const match = line.match(/^\s*[-*]\s+(.*\S)\s*$/)
    if (match) highlights.push(match[1].trim())
  }

  return highlights
}

function readHighlights(file) {
  return readSection(file, 'Highlights')
}

const UPGRADE_TITLE = 'Upgrade notes'
const HIGHLIGHTS_TITLE = 'Highlights'

// The long tail of a release is printed folded, so the top of the notes stays
// a short list. Upgrade notes are printed first and open.
function readFolded(file, version = '') {
  return [
    {
      title: version ? `Also in ${version}` : 'Also in this release',
      items: readSection(file, 'Also')
    },
    {title: UPGRADE_TITLE, items: readSection(file, UPGRADE_TITLE)}
  ].filter((group) => group.items.length > 0)
}

const NOTHING = '- No user-facing changes.'

// A reader that drops raw HTML, such as a Dependabot pull request, shows the
// list with no fold, so the title is a heading and not the fold's label.
function details(title, items) {
  const body = items.map((item) => `- ${item}`).join('\n')
  const count = `${items.length} more ${items.length === 1 ? 'change' : 'changes'}`

  return `### ${title}\n\n<details>\n<summary>${count}</summary>\n\n${body}\n\n</details>`
}

// The reader is someone weighing a version bump: what to do first, what is
// new, what they now install. The commit trail stays one link away.
/** @param {{highlights: string[], folded?: {title: string, items: string[]}[], commits?: Commit[], dependencies?: string[], compare?: {url: string, from: string}}} options */
function formatMarkdown({
  highlights,
  folded = [],
  commits = [],
  dependencies = [],
  compare
}) {
  const sections = []
  const upgrade = folded.find((group) => group.title === UPGRADE_TITLE)
  const rest = folded.filter((group) => group.title !== UPGRADE_TITLE)
  const curated = highlights.length > 0 || folded.length > 0

  if (upgrade) {
    sections.push(
      `### ${UPGRADE_TITLE}\n\n${upgrade.items.map((item) => `- ${item}`).join('\n')}`
    )
  }

  // Under its own heading, or Markdown joins it to the upgrade notes list.
  if (highlights.length > 0) {
    sections.push(
      `### ${HIGHLIGHTS_TITLE}\n\n${highlights.map((h) => `- ${h}`).join('\n')}`
    )
  }

  for (const group of rest) sections.push(details(group.title, group.items))

  // Nobody wrote this release up, so the commits that ship stand in.
  if (!curated) {
    const shipped = commits.filter((commit) => classify(commit) === 'shipped')

    if (shipped.length > 0) {
      sections.push(shipped.map((commit) => `- ${commit.subject}`).join('\n'))
    }
  }

  if (dependencies.length > 0) {
    sections.push(`Dependencies: ${dependencies.join(', ')}.`)
  }

  if (sections.length === 0) return NOTHING

  if (compare) {
    sections.push(`[All commits since ${compare.from}](${compare.url})`)
  }

  return sections.join('\n\n')
}

/** @param {{highlights: string[], also?: string[], upgradeNotes?: string[], commits?: Commit[], notesUrl?: string}} options */
function formatDiscord({
  highlights,
  also = [],
  upgradeNotes = [],
  commits = [],
  notesUrl
}) {
  const parts = []
  const shipped = commits
    .filter((commit) => classify(commit) === 'shipped')
    .map((commit) => commit.subject)
  const lead =
    highlights.length > 0
      ? highlights
      : (also.length > 0 ? also : shipped).slice(0, 3)

  if (lead.length > 0) parts.push(lead.map((line) => `- ${line}`).join('\n'))

  if (upgradeNotes.length > 0) {
    parts.push('Read the upgrade notes before you update.')
  }

  if (notesUrl) parts.push(`[Full release notes](${notesUrl})`)

  return parts.length > 0 ? parts.join('\n\n') : 'No user-facing changes.'
}

// A headline too long for the post ends at a whole word, and never inside a
// quoted phrase: a cut that leaves `"Failed to l...` reads as a typo.
/**
 * @param {string} text
 * @param {number} limit
 */
function cutAtWord(text, limit) {
  if (text.length <= limit) return text

  let cut = text.slice(0, limit - 3)
  const space = cut.lastIndexOf(' ')

  // A word the limit split is dropped whole.
  if (space > 0 && /\S/.test(text[limit - 3])) cut = cut.slice(0, space)

  if ((cut.match(/"/g) || []).length % 2 === 1) {
    cut = cut.slice(0, cut.lastIndexOf('"'))
  }

  return `${cut.replace(/[\s,;:.(-]+$/, '')}...`
}

// Empty when nobody wrote a line for the release, and the post is skipped.
/** @param {{version: string, highlights: string[], also?: string[], notesUrl?: string}} options */
function buildTweet({version, highlights, also = [], notesUrl}) {
  const headline = highlights[0] || also[0]
  if (!headline) return ''

  // Strip markdown emphasis/links for plain-text platforms.
  const plain = headline
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[`*_]/g, '')
    .trim()
  const lead = `Extension.js v${version} is out!`
  const body = cutAtWord(plain, 180)
  const url = notesUrl ? `\n\n${notesUrl}` : ''

  return `${lead}\n\n${body}${url}`
}

/**
 * @param {{currentVersion?: string, fromRef?: string, toRef?: string, format?: string, repoUrl?: string, notesUrl?: string, highlightsFile?: string}} [options]
 */
export function generate({
  currentVersion = '',
  fromRef,
  toRef = 'HEAD',
  format = 'markdown',
  repoUrl = DEFAULT_REPO_URL,
  notesUrl,
  highlightsFile
} = {}) {
  const resolvedNotesUrl =
    notesUrl ||
    (currentVersion ? `${repoUrl}/releases/tag/v${currentVersion}` : '')
  const range = resolveRange(currentVersion, fromRef, toRef)
  const commits = getCommits(range)
  const highlights = readHighlights(highlightsFile)
  const folded = readFolded(highlightsFile, currentVersion)
  const also = readSection(highlightsFile, 'Also')
  const upgradeNotes = readSection(highlightsFile, UPGRADE_TITLE)
  const dependencies = dependencyChanges(commits)
  const previous = fromRef ? '' : anchorVersion(toRef, currentVersion)
  const compare =
    previous && currentVersion
      ? {
          from: previous,
          url: `${repoUrl}/compare/v${previous}...v${currentVersion}`
        }
      : undefined
  const tweet = buildTweet({
    version: currentVersion,
    highlights,
    also,
    notesUrl: resolvedNotesUrl
  })

  if (format === 'json') {
    return JSON.stringify(
      {
        version: currentVersion || null,
        range,
        notesUrl: resolvedNotesUrl || null,
        compareUrl: compare?.url || null,
        highlights,
        also,
        upgradeNotes,
        dependencies,
        commits: commits.map((commit) => ({
          short: commit.short,
          subject: commit.subject,
          class: classify(commit)
        })),
        tweet
      },
      null,
      2
    )
  }

  if (format === 'discord') {
    return formatDiscord({
      highlights,
      also,
      upgradeNotes,
      commits,
      notesUrl: resolvedNotesUrl
    })
  }

  if (format === 'tweet') return tweet

  return formatMarkdown({highlights, folded, commits, dependencies, compare})
}

function main() {
  const currentVersion = getArg('--current-version') || ''
  const highlightsFile =
    getArg('--highlights') ||
    (existsSync(DEFAULT_HIGHLIGHTS_FILE) ? DEFAULT_HIGHLIGHTS_FILE : undefined)
  process.stdout.write(
    generate({
      currentVersion,
      fromRef: getArg('--from'),
      toRef: getArg('--to') || 'HEAD',
      format: getArg('--format') || 'markdown',
      repoUrl: getArg('--repo-url') || DEFAULT_REPO_URL,
      notesUrl: getArg('--notes-url'),
      highlightsFile
    })
  )
}

export {
  findAnchor,
  resolveRange,
  getCommits,
  classify,
  dependencyChanges,
  readHighlights,
  readFolded,
  formatMarkdown,
  formatDiscord,
  buildTweet,
  cutAtWord
}

const invokedDirectly =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (invokedDirectly) main()
