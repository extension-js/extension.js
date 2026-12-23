import * as fs from 'node:fs'
import * as path from 'node:path'
import type {Compilation} from '@rspack/core'
import {hasPrivateFileName} from '../lib/public-private-files'

interface PublicPageMisses {
  // The page as the project holds it, folder name first.
  page: string
  // Each script or stylesheet as written, beside the output path it asks for.
  refs: Array<{written: string; output: string}>
}

const HTML_COMMENT = /<!--[\s\S]*?-->/g
const SCRIPT_TAG = /<script\b[^>]*>/gi
const LINK_TAG = /<link\b[^>]*>/gi
const SRC = /\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const HREF = /\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i
const STYLESHEET_REL = /\srel\s*=\s*["']?[^"'>]*\bstylesheet\b/i
// A scheme, a protocol-relative address or a fragment is not a packaged file.
const NOT_A_PACKAGED_FILE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#|$)/i

function htmlFilesUnder(publicDir: string): string[] {
  const found: string[] = []

  const walk = (dir: string) => {
    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(dir, {withFileTypes: true})
    } catch {
      return
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name)

      if (entry.name === 'node_modules' || hasPrivateFileName(entry.name)) {
        continue
      }

      if (entry.isDirectory()) walk(full)
      else if (entry.isFile() && /\.html?$/i.test(entry.name)) found.push(full)
    }
  }

  walk(publicDir)

  return found.sort()
}

function loadedFilesOf(html: string): string[] {
  // Removing one comment can join the halves of another, so read it again.
  let markup = html

  for (let before = ''; before !== markup; ) {
    before = markup
    markup = markup.replace(HTML_COMMENT, '')
  }

  const written: string[] = []

  for (const [tag] of markup.matchAll(SCRIPT_TAG)) {
    const match = SRC.exec(tag)
    if (match) written.push(match[1] ?? match[2] ?? match[3] ?? '')
  }

  for (const [tag] of markup.matchAll(LINK_TAG)) {
    const match = STYLESHEET_REL.test(tag) ? HREF.exec(tag) : null
    if (match) written.push(match[1] ?? match[2] ?? match[3] ?? '')
  }

  return [...new Set(written.map((ref) => ref.trim()))]
}

function isFile(candidate: string): boolean {
  try {
    return fs.statSync(candidate).isFile()
  } catch {
    return false
  }
}

// A public/ page is copied as written, so nothing compiles what it loads.
// A script or stylesheet it names that no file ships is a 404 in the browser.
export function publicPageRefsMissing(
  compilation: Compilation,
  publicDir: string
): PublicPageMisses[] {
  const misses: PublicPageMisses[] = []

  for (const file of htmlFilesUnder(publicDir)) {
    let html: string

    try {
      html = fs.readFileSync(file, 'utf8')
    } catch {
      continue
    }

    // A base element moves what a relative path means.
    if (/<base\s/i.test(html)) continue

    const pageOutput = path.relative(publicDir, file).split(path.sep).join('/')
    const refs: PublicPageMisses['refs'] = []

    for (const written of loadedFilesOf(html)) {
      if (NOT_A_PACKAGED_FILE.test(written)) continue

      const asked = written.split(/[?#]/)[0]
      const output = asked.startsWith('/')
        ? path.posix.normalize(asked.slice(1))
        : path.posix.join(path.posix.dirname(pageOutput), asked)

      if (!output || output === '.' || output.startsWith('..')) continue
      if (isFile(path.join(publicDir, output))) continue
      if (compilation.getAsset(output)) continue

      refs.push({written, output})
    }

    if (refs.length > 0) {
      misses.push({
        page: path.posix.join(path.basename(publicDir), pageOutput),
        refs
      })
    }
  }

  return misses
}
