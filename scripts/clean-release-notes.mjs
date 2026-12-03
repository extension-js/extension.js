#!/usr/bin/env node

// ███████╗ ██████╗██████╗ ██╗██████╗ ████████╗███████╗
// ██╔════╝██╔════╝██╔══██╗██║██╔══██╗╚══██╔══╝██╔════╝
// ███████╗██║     ██████╔╝██║██████╔╝   ██║   ███████╗
// ╚════██║██║     ██╔══██╗██║██╔═══╝    ██║   ╚════██║
// ███████║╚██████╗██║  ██║██║██║        ██║   ███████║
// ╚══════╝ ╚═════╝╚═╝  ╚═╝╚═╝╚═╝        ╚═╝   ╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import {execSync} from 'node:child_process'
import {readFileSync, realpathSync, unlinkSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const DRY_RUN = process.argv.includes('--dry-run')

const EXCLUDE_PATTERNS = [
  /^\s*-\s*chore\(release\):/,
  /^\s*-\s*release\([^)]*\):/,
  // House style, written by publish-release.yml.
  /^\s*-\s*Release (stable|next|canary) v[0-9]/,
  /^\s*-\s*Move the changelog to v[0-9]/
]

export function cleanBody(body) {
  if (!body || typeof body !== 'string') return body

  const lines = body.split('\n')
  const filtered = lines.filter((line) => {
    return !EXCLUDE_PATTERNS.some((re) => re.test(line))
  })

  return filtered
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// The changelog section of a version is the release body, word for word. A
// tag such as v4.4.2 reads "## 4.4.2 (date)", and older tags have no section.
export function bodyFromChangelog(changelog, tag) {
  const version = String(tag).replace(/^v/, '')
  const lines = String(changelog || '').split('\n')
  const start = lines.findIndex(
    (line) => line === `## ${version}` || line.startsWith(`## ${version} (`)
  )

  if (start === -1) return null

  let end = lines.findIndex((line, i) => i > start && line.startsWith('## '))
  if (end === -1) end = lines.length

  return (
    lines
      .slice(start + 1, end)
      .join('\n')
      .trim() || null
  )
}

function getReleases() {
  const out = execSync('gh release list --limit 500', {encoding: 'utf8'})

  return out
    .split('\n')
    .map((line) => {
      const match = line.match(/^[^\t]+\t[^\t]*\t(v[^\t]+)/)

      return match ? match[1] : null
    })
    .filter(Boolean)
}

function getReleaseBody(tag) {
  try {
    return execSync(`gh release view ${tag} --json body -q .body`, {
      encoding: 'utf8'
    })
  } catch {
    return null
  }
}

function updateReleaseNotes(tag, notes) {
  const tmp = join(
    tmpdir(),
    `release-notes-${tag.replace(/[^a-z0-9.-]/gi, '_')}.md`
  )
  writeFileSync(tmp, notes, 'utf8')

  try {
    execSync(`gh release edit ${tag} --notes-file ${tmp}`, {stdio: 'inherit'})

    return true
  } catch (/** @type {any} */ err) {
    console.error(`  → failed: ${err.message || err}`)

    return false
  } finally {
    try {
      unlinkSync(tmp)
    } catch {}
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function main() {
  console.log(
    DRY_RUN
      ? '[DRY RUN] Would update the following releases:\n'
      : 'Cleaning release notes...\n'
  )

  const tags = getReleases()
  const changelog = readFileSync(
    join(fileURLToPath(new URL('..', import.meta.url)), 'CHANGELOG.md'),
    'utf8'
  )
  let updated = 0

  for (const tag of tags) {
    const original = getReleaseBody(tag)
    const cleaned = bodyFromChangelog(changelog, tag) || cleanBody(original)

    if (cleaned !== (original || '').trim()) {
      console.log(`${tag}: differs from its cleaned notes`)

      if (!DRY_RUN) {
        if (updateReleaseNotes(tag, cleaned || '- No user-facing changes.')) {
          console.log(`  → updated`)
          updated++
        }

        await sleep(500)
      }
    }
  }

  console.log(
    DRY_RUN
      ? `\nWould update releases. Run without --dry-run to apply.`
      : `\nUpdated ${updated} release(s).`
  )
}

const invokedPath = process.argv[1] ? realpathSync(process.argv[1]) : ''

if (invokedPath === fileURLToPath(import.meta.url)) {
  main()
}
