// ███████╗██╗  ██╗ █████╗ ██████╗ ███████╗██████╗
// ██╔════╝██║  ██║██╔══██╗██╔══██╗██╔════╝██╔══██╗
// ███████╗███████║███████║██████╔╝█████╗  ██║  ██║
// ╚════██║██╔══██║██╔══██║██╔══██╗██╔══╝  ██║  ██║
// ███████║██║  ██║██║  ██║██║  ██║███████╗██████╔╝
// ╚══════╝╚═╝  ╚═╝╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝╚═════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import * as fs from 'node:fs'
import * as path from 'node:path'
import {getManifestFieldsData} from 'browser-extension-manifest-fields'
import {
  findUnbuildablePageRefs,
  splitPageUrlSuffix,
  stripPageUrlSuffixes,
  withoutUnbuildablePageRefs
} from '../../lib/manifest/page-url-suffix'
import {readManifest} from '../../lib/manifest/source-manifest'
import {filterKeysForThisBrowser} from '../../lib/manifest-utils'
import type {DevOptions, Manifest} from '../../types'
import {
  dropWebkitUnsupportedKeys,
  omitWebkitDroppedEntries
} from '../feature-manifest/manifest-lib/filter-keys-safari'
import {findMistypedManifestFields} from '../feature-manifest/manifest-lib/sanitize-fatal-shapes'
import {applyIndependentHtmlSurfaces} from './html-surfaces'

type ManifestFieldsView = ReturnType<typeof getManifestFieldsData>

function readManifestForBrowser(options: {
  manifestPath: string
  browser?: DevOptions['browser']
}): Manifest | undefined {
  try {
    return filterKeysForThisBrowser(
      readManifest(options.manifestPath, {emptyAsObject: true}),
      options.browser || 'chrome'
    ) as Manifest
  } catch {
    return undefined
  }
}

const packageViews = new WeakMap<object, Map<string, ManifestFieldsView>>()

// The fields package reads the manifest file itself on every call. Its view
// follows the manifest, the browser and the names under _locales only.
function readPackageFieldsView(options: {
  manifestPath: string
  browser?: DevOptions['browser']
}): ManifestFieldsView {
  const fromPackage = () =>
    getManifestFieldsData({
      manifestPath: options.manifestPath,
      browser: options.browser
    })
  let source: unknown
  let locales: string

  try {
    source = readManifest(options.manifestPath, {emptyAsObject: true})
    locales = fs
      .readdirSync(path.join(path.dirname(options.manifestPath), '_locales'), {
        recursive: true
      })
      .join('\n')
  } catch {
    locales = ''
  }

  if (!source || typeof source !== 'object') return fromPackage()

  const views = packageViews.get(source) ?? new Map()
  packageViews.set(source, views)

  const key = `${options.browser || 'chrome'}\n${locales}`
  if (!views.has(key)) views.set(key, fromPackage())

  return structuredClone(views.get(key) as ManifestFieldsView)
}

// A mistyped list field would throw a TypeError inside the fields package
// before any compilation exists; an empty view lets the manifest step refuse it.
function emptyManifestFieldsView(): ManifestFieldsView {
  return {
    html: {},
    icons: {},
    json: {},
    locales: undefined,
    scripts: {},
    web_accessible_resources: undefined,
    theme: undefined,
    semantic: undefined
  } as unknown as ManifestFieldsView
}

type HtmlView = Record<string, string | undefined>

// The fields package joins a page reference to the manifest folder whole, so
// a slot whose reference carried a query or a fragment is joined again bare.
function resolveBesideManifest(context: string, ref: string): string {
  const unix = ref.replace(/\\/g, '/')
  const hosted = unix.match(/^(?:\/|(?:\.\/)?)public\/(.*)$/i)

  if (hosted) return path.join(context, 'public', hosted[1])

  return path.join(context, unix.replace(/^\//, ''))
}

function pageSlotRefs(manifest: Manifest): Record<string, unknown> {
  const fields = manifest as Record<string, unknown>
  const overrides = (fields.chrome_url_overrides || {}) as Record<
    string,
    unknown
  >
  const sandboxed = (fields.sandbox as {pages?: unknown} | undefined)?.pages
  const slots: Record<string, unknown> = {
    'devtools/index': fields.devtools_page,
    'background/index': (fields.background as {page?: unknown} | undefined)
      ?.page
  }

  for (const key of ['history', 'newtab', 'bookmarks']) {
    slots[`chrome_url_overrides/${key}`] = overrides[key]
  }

  if (Array.isArray(sandboxed)) {
    sandboxed.forEach((page, index) => {
      slots[`sandbox/page-${index}`] = page
    })
  }

  return slots
}

function withoutPageUrlSuffixes(
  html: HtmlView,
  authored: Manifest,
  context: string
): HtmlView {
  const next = {...html}

  for (const [slot, ref] of Object.entries(pageSlotRefs(authored))) {
    if (typeof ref !== 'string' || !next[slot]) continue

    const page = splitPageUrlSuffix(ref)
    if (page.suffix) next[slot] = resolveBesideManifest(context, page.path)
  }

  return next
}

// The fields package joins an icon's query or fragment to its file name.
// The browser reads the file before it, so the file check does too.
function withoutIconUrlSuffixes<T>(icons: T): T {
  if (typeof icons === 'string') {
    const {path: file, suffix} = splitPageUrlSuffix(icons)

    return (suffix && !fs.existsSync(icons) ? file : icons) as T
  }

  if (Array.isArray(icons)) return icons.map(withoutIconUrlSuffixes) as T

  if (icons && typeof icons === 'object') {
    return Object.fromEntries(
      Object.entries(icons).map(([key, value]) => [
        key,
        withoutIconUrlSuffixes(value)
      ])
    ) as T
  }

  return icons
}

// The fields package joins an address or a bare query to the manifest folder
// as if it were a file, so those slots leave the view before anyone reads it.
function withoutUnbuildableSlots(html: HtmlView, authored: Manifest): HtmlView {
  const unbuildable = findUnbuildablePageRefs(authored)
  if (unbuildable.length === 0) return html

  const values = new Set(unbuildable.map((ref) => ref.value))
  const next = {...html}

  for (const [slot, ref] of Object.entries(pageSlotRefs(authored))) {
    if (typeof ref === 'string' && values.has(ref)) delete next[slot]
  }

  // The surface resolver puts the slot back when the other options key
  // names a file.
  if (unbuildable.some((ref) => ref.field.startsWith('options'))) {
    delete next['options/index']
  }

  return next
}

// One view of the manifest fields for every consumer: the fields package
// output with the html surfaces the package folds together split back out.
export function getResolvedManifestFieldsData(options: {
  manifestPath: string
  browser?: DevOptions['browser']
  projectPath?: string
}) {
  const authored = readManifestForBrowser(options)
  const data =
    authored && findMistypedManifestFields(authored).length > 0
      ? emptyManifestFieldsView()
      : readPackageFieldsView(options)

  // An unreadable manifest keeps the fields package view.
  if (!authored) return data

  try {
    // Every consumer of this view looks a page up, watches it or names an
    // entry after it, so the page references lose their query and fragment here.
    const manifest = withoutUnbuildablePageRefs(stripPageUrlSuffixes(authored))
    const context = path.dirname(options.manifestPath)

    // Safari ships none of the keys its filter drops, so the entries are read
    // from the manifest that filter leaves behind.
    const webkit = dropWebkitUnsupportedKeys(
      manifest,
      options.browser || 'chrome'
    )

    return {
      ...data,
      html: omitWebkitDroppedEntries(
        applyIndependentHtmlSurfaces(
          withoutUnbuildableSlots(
            withoutPageUrlSuffixes(
              (data.html || {}) as HtmlView,
              authored,
              context
            ),
            authored
          ),
          webkit.manifest,
          context,
          options.browser,
          options.projectPath
        ),
        webkit.dropped
      ),
      icons: omitWebkitDroppedEntries(
        withoutIconUrlSuffixes(data.icons),
        webkit.dropped
      ),
      json: omitWebkitDroppedEntries(data.json, webkit.dropped),
      scripts: omitWebkitDroppedEntries(data.scripts, webkit.dropped)
    }
  } catch {
    return data
  }
}
