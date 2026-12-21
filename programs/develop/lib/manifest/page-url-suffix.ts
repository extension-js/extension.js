// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

type Fields = Record<string, unknown>

function isFields(value: unknown): value is Fields {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

// A value with a scheme or a protocol-relative prefix is an address, and its
// query and fragment belong to that address. One letter is a Windows drive.
function isAddress(value: string): boolean {
  const trimmed = value.trim()

  return /^[a-z][a-z0-9+.-]+:/i.test(trimmed) || trimmed.startsWith('//')
}

// The browser cuts a page reference at the first ? or # before it reads the
// file, so a file literally named index.html#popup can never be the page.
export function splitPageUrlSuffix(ref: string): {
  path: string
  suffix: string
} {
  if (isAddress(ref)) return {path: ref, suffix: ''}

  const at = ref.search(/[?#]/)

  // A reference that is only a suffix names no file to split it from.
  if (at <= 0) return {path: ref, suffix: ''}

  return {path: ref.slice(0, at), suffix: ref.slice(at)}
}

export function withoutPageUrlSuffix(ref: string): string {
  return splitPageUrlSuffix(ref).path
}

// Every manifest key whose value is an HTML page of the extension. Each
// entry is the owner key and the property that holds the page.
const PAGE_PROPERTIES: ReadonlyArray<readonly [string, string]> = [
  ['action', 'default_popup'],
  ['browser_action', 'default_popup'],
  ['page_action', 'default_popup'],
  ['options_ui', 'page'],
  ['side_panel', 'default_path'],
  ['sidebar_action', 'default_panel'],
  ['background', 'page']
]

const PAGE_KEYS = ['options_page', 'devtools_page'] as const

const PAGE_LISTS: ReadonlyArray<readonly [string, string]> = [
  ['sandbox', 'pages'],
  ['chrome_settings_overrides', 'startup_pages']
]

type PageRefEdit = (ref: string, field: string) => string

// Runs every page reference of a manifest through one edit. A manifest the
// edit leaves alone comes back as the same object, so caches keyed on it hold.
function editPageRefs<T>(manifest: T, edit: PageRefEdit): T {
  if (!isFields(manifest)) return manifest

  let next: Fields | undefined

  const write = (key: string, value: unknown) => {
    next ??= {...manifest}
    next[key] = value
  }

  const edited = (value: unknown, field: string): string | undefined => {
    if (typeof value !== 'string') return undefined

    const result = edit(value, field)

    return result === value ? undefined : result
  }

  for (const [key, property] of PAGE_PROPERTIES) {
    const owner = manifest[key]
    if (!isFields(owner)) continue

    const result = edited(owner[property], `${key}.${property}`)
    if (result !== undefined) write(key, {...owner, [property]: result})
  }

  for (const key of PAGE_KEYS) {
    const result = edited(manifest[key], key)
    if (result !== undefined) write(key, result)
  }

  const overrides = manifest.chrome_url_overrides

  if (isFields(overrides)) {
    let pages: Fields | undefined

    for (const [key, value] of Object.entries(overrides)) {
      const result = edited(value, `chrome_url_overrides.${key}`)

      if (result !== undefined) {
        pages ??= {...overrides}
        pages[key] = result
      }
    }

    if (pages) write('chrome_url_overrides', pages)
  }

  for (const [key, property] of PAGE_LISTS) {
    const owner = manifest[key]
    if (!isFields(owner) || !Array.isArray(owner[property])) continue

    const list = owner[property] as unknown[]
    let changed = false
    const pages = list.map((page, index) => {
      const result = edited(page, `${key}.${property}[${index}]`)
      if (result === undefined) return page

      changed = true

      return result
    })

    if (changed) write(key, {...owner, [property]: pages})
  }

  return (next ?? manifest) as T
}

// The manifest with every page reference cut down to the file it names, for
// a reader that looks the file up, watches it or names an entry after it.
export function stripPageUrlSuffixes<T>(manifest: T): T {
  return editPageRefs(manifest, withoutPageUrlSuffix)
}

// Writes each suffix the author wrote back on the same key of a manifest
// built from the stripped one, whatever path the build gave the page.
export function restorePageUrlSuffixes<T>(built: T, authored: unknown): T {
  const suffixes = new Map<string, string>()

  editPageRefs(authored, (ref, field) => {
    const {suffix} = splitPageUrlSuffix(ref)
    if (suffix) suffixes.set(field, suffix)

    return ref
  })

  if (suffixes.size === 0) return built

  return editPageRefs(built, (ref, field) => {
    const suffix = suffixes.get(field)

    return suffix && !splitPageUrlSuffix(ref).suffix ? `${ref}${suffix}` : ref
  })
}
