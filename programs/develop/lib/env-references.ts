// ██████╗ ███████╗██╗   ██╗███████╗██╗      ██████╗ ██████╗
// ██╔══██╗██╔════╝██║   ██║██╔════╝██║     ██╔═══██╗██╔══██╗
// ██║  ██║█████╗  ██║   ██║█████╗  ██║     ██║   ██║██████╔╝
// ██║  ██║██╔══╝  ╚██╗ ██╔╝██╔══╝  ██║     ██║   ██║██╔═══╝
// ██████╔╝███████╗ ╚████╔╝ ███████╗███████╗╚██████╔╝██║
// ╚═════╝ ╚══════╝  ╚═══╝  ╚══════╝╚══════╝ ╚═════╝ ╚═╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

import dotenv from 'dotenv'

// One variable of an env file. A single-quoted value is taken as written,
// so a dollar sign in it never starts a reference.
export interface EnvFileEntry {
  value: string
  literal: boolean
}

// The line grammar dotenv parses with, kept to learn which quote a value had.
const ENV_LINE =
  /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm

export function parseEnvFile(
  source: Buffer | string
): Record<string, EnvFileEntry> {
  const entries: Record<string, EnvFileEntry> = {}
  const singleQuoted = new Set<string>()
  const text = source.toString().replace(/\r\n?/g, '\n')

  for (const match of text.matchAll(ENV_LINE)) {
    const written = (match[2] || '').trim()

    // The last line of a name wins, the way its value does.
    if (/^'[\s\S]*'$/.test(written)) singleQuoted.add(match[1])
    else singleQuoted.delete(match[1])
  }

  for (const [key, value] of Object.entries(dotenv.parse(source))) {
    entries[key] = {value, literal: singleQuoted.has(key)}
  }

  return entries
}

interface ExpandedEnv {
  values: Record<string, string>
  // Every name a variable took a value from, directly or through another.
  referenced: Map<string, Set<string>>
  // Every name a variable refers to that nothing sets, kept as written.
  unset: Map<string, Set<string>>
  // Variables that refer to each other in a loop, each kept as written.
  cycles: string[][]
}

const NAME_START = /[A-Za-z_]/
const NAME_REST = /[A-Za-z0-9_]/

interface Reference {
  name: string
  // The text after :- or -, used when the name is unset (or empty for :-).
  fallback?: string
  emptyCounts: boolean
  end: number
}

// Reads the reference that starts at a dollar sign, or nothing when the
// text there is not one and the dollar sign is only a character.
function readReference(text: string, at: number): Reference | undefined {
  let index = at + 1

  if (text[index] !== '{') {
    if (!NAME_START.test(text[index] || '')) return undefined

    while (NAME_REST.test(text[index] || '')) index++

    return {name: text.slice(at + 1, index), emptyCounts: false, end: index}
  }

  const nameStart = ++index

  if (!NAME_START.test(text[index] || '')) return undefined

  while (NAME_REST.test(text[index] || '')) index++

  const name = text.slice(nameStart, index)

  if (text[index] === '}') return {name, emptyCounts: false, end: index + 1}

  const emptyCounts = text[index] === ':'

  if (emptyCounts) index++
  if (text[index] !== '-') return undefined

  const fallbackStart = ++index
  let depth = 1

  for (; index < text.length; index++) {
    if (text[index] === '\\') index++
    else if (text[index] === '$' && text[index + 1] === '{') depth++
    else if (text[index] === '}' && --depth === 0) break
  }

  if (depth !== 0) return undefined

  return {
    name,
    fallback: text.slice(fallbackStart, index),
    emptyCounts,
    end: index + 1
  }
}

// Fills ${NAME}, $NAME and ${NAME:-fallback} in every file value. A name the
// real environment sets reads from there, since that value wins in the end.
export function expandEnvReferences(
  entries: Record<string, EnvFileEntry>,
  outer: Record<string, string | undefined> = {}
): ExpandedEnv {
  const has = (record: object, key: string) =>
    Object.prototype.hasOwnProperty.call(record, key)
  const fromOuter = (name: string) =>
    has(outer, name) && outer[name] !== undefined
  const cyclic = new Set<string>()
  const cycles: string[][] = []

  // Each pass can only find a loop no earlier pass saw, so the passes end.
  for (;;) {
    const values: Record<string, string> = {}
    const referenced = new Map<string, Set<string>>()
    const unset = new Map<string, Set<string>>()
    const resolving: string[] = []
    let foundCycle = false

    const resolve = (name: string): string => {
      if (has(values, name)) return values[name]

      const entry = entries[name]

      if (entry.literal || cyclic.has(name)) {
        values[name] = entry.value

        return entry.value
      }

      resolving.push(name)
      referenced.set(name, new Set())
      unset.set(name, new Set())

      const value = expand(entry.value, name)

      resolving.pop()
      values[name] = value

      return value
    }

    const expand = (text: string, owner: string): string => {
      let expanded = ''

      for (let index = 0; index < text.length; ) {
        if (text[index] === '\\' && text[index + 1] === '$') {
          expanded += '$'
          index += 2

          continue
        }

        const reference =
          text[index] === '$' ? readReference(text, index) : undefined

        if (!reference) {
          expanded += text[index++]

          continue
        }

        const written = text.slice(index, reference.end)
        const {name} = reference

        index = reference.end

        let value: string | undefined

        if (fromOuter(name)) {
          value = outer[name]
        } else if (has(entries, name)) {
          if (resolving.includes(name)) {
            const loop = resolving.slice(resolving.indexOf(name))

            for (const member of loop) cyclic.add(member)

            cycles.push(loop)
            foundCycle = true
          } else {
            value = resolve(name)

            for (const inner of referenced.get(name) || []) {
              referenced.get(owner)?.add(inner)
            }

            for (const inner of unset.get(name) || []) {
              unset.get(owner)?.add(inner)
            }
          }
        }

        const missing =
          value === undefined || (reference.emptyCounts && value === '')

        if (!missing) {
          referenced.get(owner)?.add(name)
          expanded += value
        } else if (reference.fallback !== undefined) {
          expanded += expand(reference.fallback, owner)
        } else {
          if (!cyclic.has(name)) unset.get(owner)?.add(name)

          expanded += written
        }
      }

      return expanded
    }

    for (const name of Object.keys(entries)) resolve(name)

    if (!foundCycle) return {values, referenced, unset, cycles}
  }
}
