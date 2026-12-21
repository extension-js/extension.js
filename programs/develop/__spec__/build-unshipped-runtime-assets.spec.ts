import * as fs from 'node:fs'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {buildProject} from './helpers/build-project'
import {trackTempFolders} from './helpers/temp-folders'

const tempFolder = trackTempFolders()
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

function write(root: string, rel: string, contents: string | Buffer) {
  const file = path.join(root, rel)
  fs.mkdirSync(path.dirname(file), {recursive: true})
  fs.writeFileSync(file, contents)
}

function project(popupScript: string, files: Record<string, string | Buffer>) {
  const root = tempFolder('extjs-runtime-assets-')

  write(
    root,
    'package.json',
    JSON.stringify({private: true, name: 'runtime-assets', version: '0.0.0'})
  )

  write(
    root,
    'manifest.json',
    JSON.stringify({
      manifest_version: 3,
      name: 'runtime-assets',
      version: '1.0.0',
      action: {default_popup: 'popup.html'}
    })
  )

  write(
    root,
    'popup.html',
    '<!doctype html><html><body><script src="./popup.js"></script></body></html>'
  )

  write(root, 'popup.js', popupScript)

  for (const [rel, contents] of Object.entries(files)) {
    write(root, rel, contents)
  }

  return root
}

async function build(root: string) {
  return buildProject(root, {
    mode: 'production'
  })
}

function unshipped(summary: {warnings?: string[]}) {
  return (summary.warnings || []).filter((text) =>
    /at runtime, but \d+ files? in /.test(text)
  )
}

describe('runtime paths whose files are not in the build', () => {
  it('ships the files held as string constants', async () => {
    const root = project(
      [
        'const providers = [',
        "  {name: 'chatgpt', icon: '/icons/providers/chatgpt.png'},",
        "  {name: 'claude', icon: '/icons/providers/claude.png'}",
        ']',
        'for (const p of providers) {',
        "  const img = document.createElement('img')",
        '  img.src = p.icon',
        '  document.body.append(img)',
        '}'
      ].join('\n'),
      {
        'icons/providers/chatgpt.png': PNG,
        'icons/providers/claude.png': PNG
      }
    )

    const summary = await build(root)

    // Each constant names one file, so there is nothing left to warn about.
    expect(unshipped(summary)).toEqual([])

    for (const name of ['chatgpt.png', 'claude.png']) {
      expect(
        fs.existsSync(
          path.join(root, 'dist', 'chrome', 'icons', 'providers', name)
        ),
        name
      ).toBe(true)
    }
  }, 120_000)

  it('ships a root file held as a string constant', async () => {
    const root = project(
      [
        "const table = {remote: 'https://example.com/logo.png', local: 'logo.png'}",
        "const img = document.createElement('img')",
        'img.src = table[location.hash.slice(1)] || table.local',
        'document.body.append(img)'
      ].join('\n'),
      {'logo.png': PNG}
    )

    const summary = await build(root)
    const dist = path.join(root, 'dist', 'chrome')

    expect(unshipped(summary)).toEqual([])
    // The moved popup asks from its own folder, so the file is there too.
    expect(fs.existsSync(path.join(dist, 'logo.png'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'action', 'logo.png'))).toBe(true)
  }, 120_000)

  it('ships the root files a service worker names through a helper', async () => {
    const root = project('console.log("popup")\n', {
      'background.js': [
        "const DICT_FILE = 'bundled-dictionary.json'",
        "const META_FILE = 'dict-version.json'",
        'const read = (file) => fetch(chrome.runtime.getURL(file)).then((r) => r.json())',
        'Promise.all([read(DICT_FILE), read(META_FILE)]).then(console.log)'
      ].join('\n'),
      'bundled-dictionary.json': '{"a":"b"}',
      'dict-version.json': '{"version":"1"}'
    })

    write(
      root,
      'manifest.json',
      JSON.stringify({
        manifest_version: 3,
        name: 'runtime-assets',
        version: '1.0.0',
        action: {default_popup: 'popup.html'},
        background: {service_worker: 'background.js'}
      })
    )

    const summary = await build(root)
    const dist = path.join(root, 'dist', 'chrome')

    expect(unshipped(summary)).toEqual([])

    for (const file of ['bundled-dictionary.json', 'dict-version.json']) {
      expect(fs.readFileSync(path.join(dist, file), 'utf-8'), file).toBe(
        fs.readFileSync(path.join(root, file), 'utf-8')
      )
    }
  }, 120_000)

  it('leaves a project tool file at the root out of the build', async () => {
    const root = project(
      [
        "const names = ['package.json', 'tsconfig.json', 'vite.config.json']",
        'console.log(names)'
      ].join('\n'),
      {'tsconfig.json': '{}', 'vite.config.json': '{}'}
    )

    const summary = await build(root)
    const dist = path.join(root, 'dist', 'chrome')

    expect(unshipped(summary)).toEqual([])

    for (const file of ['package.json', 'tsconfig.json', 'vite.config.json']) {
      expect(fs.existsSync(path.join(dist, file)), file).toBe(false)
      expect(fs.existsSync(path.join(dist, 'action', file)), file).toBe(false)
    }
  }, 120_000)

  it('ships at the root the files of a folder a getURL prefix names', async () => {
    const root = project(
      [
        "const name = location.hash.slice(1) || 'kimi'",
        "const img = document.createElement('img')",
        "img.src = chrome.runtime.getURL('icons/providers/' + name + '.png')",
        'document.body.append(img)'
      ].join('\n'),
      {'icons/providers/kimi.png': PNG}
    )

    expect(unshipped(await build(root))).toEqual([])

    const dist = path.join(root, 'dist', 'chrome')

    expect(fs.existsSync(path.join(dist, 'icons/providers/kimi.png'))).toBe(
      true
    )

    expect(fs.existsSync(path.join(dist, 'action/icons'))).toBe(false)
  }, 120_000)

  it('ships the files a template head names where the moved page reads them', async () => {
    const root = project(
      [
        "const theme = location.hash.slice(1) || 'dark'",
        "const img = document.createElement('img')",
        'img.src = `assets/images/\u0024{theme}.png`',
        'document.body.append(img)'
      ].join('\n'),
      {'assets/images/dark.png': PNG, 'assets/images/light.png': PNG}
    )

    expect(unshipped(await build(root))).toEqual([])

    const dist = path.join(root, 'dist', 'chrome')

    for (const name of ['dark.png', 'light.png']) {
      expect(fs.existsSync(path.join(dist, 'action/assets/images', name))).toBe(
        true
      )
    }
  }, 120_000)

  it('ships one copy of a file set as an element address, beside the page', async () => {
    const root = project(
      [
        "const img = document.createElement('img')",
        "img.src = './assets/code.png'",
        'document.body.append(img)'
      ].join('\n'),
      {'assets/code.png': PNG}
    )

    await build(root)

    const dist = path.join(root, 'dist', 'chrome')

    expect(fs.existsSync(path.join(dist, 'action/assets/code.png'))).toBe(true)
    expect(fs.existsSync(path.join(dist, 'assets/code.png'))).toBe(false)
  }, 120_000)

  it('ships one copy of each file a prefix set as an element address names', async () => {
    const root = project(
      [
        "const name = location.hash.slice(1) || 'kimi'",
        "const img = document.createElement('img')",
        "img.src = 'apps/' + name + '.png'",
        'document.body.append(img)'
      ].join('\n'),
      {'apps/kimi.png': PNG, 'apps/moon.png': PNG}
    )

    expect(unshipped(await build(root))).toEqual([])

    const dist = path.join(root, 'dist', 'chrome')

    expect(fs.readdirSync(path.join(dist, 'action/apps')).sort()).toEqual([
      'kimi.png',
      'moon.png'
    ])

    expect(fs.existsSync(path.join(dist, 'apps'))).toBe(false)
  }, 120_000)

  it('says nothing of two copies it made of one large file', async () => {
    const big = Buffer.alloc(300 * 1024, 7)
    const script = (names: string[]) =>
      [
        `const files = ${JSON.stringify(names)}`,
        'for (const file of files) show(file)',
        'function show(file) {',
        "  const img = document.createElement('img')",
        '  img.src = file',
        '  document.body.append(img)',
        '}'
      ].join('\n')
    const same = (summary: {warnings?: string[]}) =>
      (summary.warnings || []).filter((text) => text.includes('byte for byte'))

    // One file the author keeps, read from either of two addresses.
    const one = project(script(['./assets/code.png']), {'assets/code.png': big})

    expect(same(await build(one))).toEqual([])
    expect(
      fs.existsSync(path.join(one, 'dist/chrome/action/assets/code.png'))
    ).toBe(true)

    // Two files of the author's with one content are still theirs to drop.
    const two = project(script(['./assets/code.png', './assets/copy.png']), {
      'assets/code.png': big,
      'assets/copy.png': big
    })
    const warnings = same(await build(two))

    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toContain('carries that file twice')
  }, 240_000)

  it('ships beside a moved page what its script in another folder names', async () => {
    const script = [
      "const img = document.createElement('img')",
      "img.addEventListener('error', function () {",
      "  this.src = 'images/blank.png'",
      '})',
      "img.src = 'icons/' + (location.hash.slice(1) || 'kimi') + '.png'",
      'document.body.append(img)'
    ].join('\n')

    for (const folder of ['js', 'scripts']) {
      // The page sits at the root and its script one folder down, so the
      // paths are read against the page and not against the script.
      const root = project('', {
        'popup.html': `<!doctype html><html><body><script src="${folder}/popup.js"></script></body></html>`,
        [`${folder}/popup.js`]: script,
        'images/blank.png': PNG,
        'icons/kimi.png': PNG
      })
      const summary = await build(root)
      const dist = path.join(root, 'dist', 'chrome')

      expect(unshipped(summary), folder).toEqual([])
      expect(
        fs.existsSync(path.join(dist, 'action/images/blank.png')),
        folder
      ).toBe(true)

      expect(
        fs.existsSync(path.join(dist, 'action/icons/kimi.png')),
        folder
      ).toBe(true)

      expect(
        (summary.warnings || []).filter((text) =>
          text.includes('the build moves the page')
        ),
        folder
      ).toEqual([])
    }
  }, 240_000)

  it('stays quiet when the folder is in public/', async () => {
    const root = project(
      [
        "const name = location.hash.slice(1) || 'kimi'",
        "const img = document.createElement('img')",
        "img.src = '/icons/providers/' + name + '.png'",
        'document.body.append(img)'
      ].join('\n'),
      {'public/icons/providers/kimi.png': PNG}
    )

    const summary = await build(root)

    expect(unshipped(summary)).toEqual([])
    expect(
      fs.existsSync(
        path.join(root, 'dist', 'chrome', 'icons', 'providers', 'kimi.png')
      )
    ).toBe(true)
  }, 120_000)

  it('says nothing of a path left in a comment, and ships nothing for it', async () => {
    const root = project(
      [
        "// const icon = '../images/popupicon.png'",
        "/* fetch('images/popupicon.png') */",
        "document.body.dataset.ready = '1'"
      ].join('\n'),
      {
        'popup.html':
          '<!doctype html><html><body>' +
          '<!-- <img src="images/popupicon.png" alt="logo"> -->' +
          '<script src="./popup.js"></script></body></html>',
        'images/popupicon.png': PNG
      }
    )

    const summary = await build(root)

    expect(unshipped(summary)).toEqual([])
    expect(fs.existsSync(path.join(root, 'dist/chrome/images'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'dist/chrome/action/images'))).toBe(
      false
    )
  }, 120_000)

  it('ships a file under a folder whose name holds a space', async () => {
    const root = project(
      [
        'const tables = [',
        "  './data/item price table/stats.min.json',",
        "  './data/pct%20files/pct.json',",
        "  './data/query.json'",
        ']',
        "const pack = './data/lang packs/' + (location.hash.slice(1) || 'en') + '_stats.json'",
        'for (const table of [...tables, pack]) load(table)',
        'function load(url) {',
        '  return window.fetch(url).then((res) => res.json())',
        '}',
        'document.body.innerHTML = \'<img src="img/my icons/logo.png">\''
      ].join('\n'),
      {
        'data/item price table/stats.min.json': '{}',
        'data/pct files/pct.json': '{}',
        'data/query.json': '{}',
        'data/lang packs/en_stats.json': '{}',
        'data/lang packs/ru_stats.json': '{}',
        'img/my icons/logo.png': PNG
      }
    )

    const summary = await build(root)
    const dist = path.join(root, 'dist', 'chrome')

    expect(unshipped(summary)).toEqual([])

    // Each one sits where its plain sibling does, beside the moved page.
    for (const file of [
      'data/query.json',
      'data/item price table/stats.min.json',
      'data/pct files/pct.json',
      'data/lang packs/en_stats.json',
      'data/lang packs/ru_stats.json',
      'img/my icons/logo.png'
    ]) {
      expect(fs.existsSync(path.join(dist, 'action', file)), file).toBe(true)
    }
  }, 120_000)

  it('stays quiet for an imported asset and a literal getURL', async () => {
    const root = project(
      [
        "import logo from './images/logo.png'",
        "const a = document.createElement('img')",
        'a.src = logo',
        "const b = document.createElement('img')",
        "b.src = chrome.runtime.getURL('icons/badge.png')",
        'document.body.append(a, b)'
      ].join('\n'),
      {'images/logo.png': PNG, 'icons/badge.png': PNG}
    )

    expect(unshipped(await build(root))).toEqual([])
  }, 120_000)
})
