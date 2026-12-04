import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {crc32, listFiles, writeXpi} from '../../run-firefox/firefox-android/xpi'

// Reads an archive back through its central directory, the way a browser
// does, so the test does not trust the writer's own bookkeeping.
function readArchive(file: string): Record<string, Buffer> {
  const bytes = fs.readFileSync(file)
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]))
  const count = bytes.readUInt16LE(end + 10)
  let cursor = bytes.readUInt32LE(end + 16)
  const files: Record<string, Buffer> = {}

  for (let i = 0; i < count; i++) {
    expect(bytes.readUInt32LE(cursor)).toBe(0x02014b50)

    const method = bytes.readUInt16LE(cursor + 10)
    const crc = bytes.readUInt32LE(cursor + 16)
    const storedSize = bytes.readUInt32LE(cursor + 20)
    const size = bytes.readUInt32LE(cursor + 24)
    const nameLength = bytes.readUInt16LE(cursor + 28)
    const local = bytes.readUInt32LE(cursor + 42)
    const name = bytes
      .subarray(cursor + 46, cursor + 46 + nameLength)
      .toString('utf8')
    const dataStart =
      local +
      30 +
      bytes.readUInt16LE(local + 26) +
      bytes.readUInt16LE(local + 28)
    const stored = bytes.subarray(dataStart, dataStart + storedSize)
    const data = method === 8 ? zlib.inflateRawSync(stored) : stored

    expect(data.length).toBe(size)
    expect(crc32(data)).toBe(crc)
    files[name] = Buffer.from(data)
    cursor += 46 + nameLength
  }

  return files
}

describe('the add-on packed for a device', () => {
  let root: string

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'ext-xpi-'))
    fs.mkdirSync(path.join(root, 'src', 'icons', 'deep'), {recursive: true})
    fs.writeFileSync(
      path.join(root, 'src', 'manifest.json'),
      JSON.stringify({manifest_version: 3, name: 'análise', version: '1.0.0'})
    )

    fs.writeFileSync(path.join(root, 'src', 'background.js'), 'a'.repeat(4000))
    fs.writeFileSync(path.join(root, 'src', 'empty.css'), '')
    fs.writeFileSync(
      path.join(root, 'src', 'icons', 'deep', 'noise.bin'),
      Buffer.from(Array.from({length: 600}, (_, i) => (i * 131 + 17) % 256))
    )
  })

  afterEach(() => {
    fs.rmSync(root, {recursive: true, force: true})
  })

  it('lists every file with forward slashes in a stable order', () => {
    expect(listFiles(path.join(root, 'src'))).toEqual([
      'background.js',
      'empty.css',
      'icons/deep/noise.bin',
      'manifest.json'
    ])
  })

  it('holds every file byte for byte, with the manifest at the top level', () => {
    const xpi = path.join(root, 'out', 'nested', 'addon.xpi')

    expect(writeXpi(path.join(root, 'src'), xpi)).toBe(4)

    const files = readArchive(xpi)

    expect(Object.keys(files).sort()).toEqual([
      'background.js',
      'empty.css',
      'icons/deep/noise.bin',
      'manifest.json'
    ])

    for (const name of Object.keys(files)) {
      expect(
        files[name].equals(
          fs.readFileSync(path.join(root, 'src', ...name.split('/')))
        )
      ).toBe(true)
    }
  })

  it('packs the same build to the same bytes', () => {
    const first = path.join(root, 'a.xpi')
    const second = path.join(root, 'b.xpi')

    writeXpi(path.join(root, 'src'), first)
    writeXpi(path.join(root, 'src'), second)

    expect(fs.readFileSync(first).equals(fs.readFileSync(second))).toBe(true)
  })

  it('computes the standard checksum', () => {
    expect(crc32(Buffer.from('123456789'))).toBe(0xcbf43926)
    expect(crc32(Buffer.alloc(0))).toBe(0)
  })
})
