import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {describe, expect, it} from 'vitest'
import {asCompiler, type TapCallback} from '../../__spec__/helpers/rspack-fakes'
import {runtimeAssetFolderNotShipped} from '../messages'
import {liveMarkup, withoutHtmlComments} from '../steps/source-literals'
import {
  extractPathLiterals,
  findUnshippedFolders,
  toRuntimePathReference,
  WarnUnshippedRuntimeAssets
} from '../steps/warn-unshipped-runtime-assets'

describe('path literals in emitted code', () => {
  it('reads quoted strings and template heads', () => {
    expect(
      extractPathLiterals(
        `a="icons/providers/";b='assets/x.svg';c=\`assets/images/\${t}.svg\``
      )
    ).toEqual(['icons/providers/', 'assets/x.svg', 'assets/images/'])
  })

  it('reads the string written after a template with an interpolation', () => {
    // The backtick that closes one template once opened the next, and the
    // quoted path between the two was read as template text.
    expect(
      extractPathLiterals(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text
        'const U={a:{remote:`${B}/a.config`,local:"../config/a.config"},b:{remote:`${B}/b.config`,local:"../config/b.config"}}'
      )
    ).toEqual(['../config/a.config', '../config/b.config'])
  })

  it('reads a string inside an interpolation and past an escaped quote', () => {
    expect(
      extractPathLiterals(
        // biome-ignore lint/suspicious/noTemplateCurlyInString: fixture source text
        'a=`${dark?"icons/dark.png":"icons/light.png"}`;b="say \\"hi\\"";c="img/a.png"'
      )
    ).toEqual(['icons/dark.png', 'icons/light.png', 'img/a.png'])
  })

  it('does not let an apostrophe in markup text swallow an attribute', () => {
    expect(
      extractPathLiterals("<p>Don't</p>\n<img src='img/a.png'>\n<p>it's</p>")
    ).toEqual(['img/a.png'])
  })

  it('reads attribute values in markup', () => {
    expect(
      extractPathLiterals(
        '<option data-icon-path="assets/images/site-search/tile-gpt.png">'
      )
    ).toEqual(['assets/images/site-search/tile-gpt.png'])
  })
})

describe('runtime path references', () => {
  it('splits a file path into its folder', () => {
    expect(toRuntimePathReference('/icons/providers/chatgpt.png')).toEqual({
      literal: '/icons/providers/chatgpt.png',
      folder: 'icons/providers',
      namePrefix: 'chatgpt.png',
      file: 'icons/providers/chatgpt.png'
    })
  })

  it('keeps the name prefix of a template head', () => {
    expect(toRuntimePathReference('assets/images/newtab-')).toEqual({
      literal: 'assets/images/newtab-',
      folder: 'assets/images',
      namePrefix: 'newtab-'
    })
  })

  it('anchors a page-relative path at the root', () => {
    expect(toRuntimePathReference('../../assets/images/dark.svg')?.file).toBe(
      'assets/images/dark.svg'
    )
  })

  it('takes any data file inside a folder, and no code or root name', () => {
    expect(toRuntimePathReference('../config/sites.config')?.file).toBe(
      'config/sites.config'
    )

    expect(toRuntimePathReference('config/colors.drconf')?.file).toBe(
      'config/colors.drconf'
    )

    expect(toRuntimePathReference('lib/helper.js')?.file).toBeUndefined()
    expect(toRuntimePathReference('pages/about.html')?.file).toBeUndefined()
    expect(toRuntimePathReference('sites.config')).toBeUndefined()
    expect(toRuntimePathReference('logo.png')?.file).toBe('logo.png')
  })

  it('leaves urls, prose and package folders alone', () => {
    expect(toRuntimePathReference('https://example.com/a.png')).toBeUndefined()
    expect(toRuntimePathReference('and / or more')).toBeUndefined()
    expect(toRuntimePathReference('see img/a.png for more: ok')).toBeUndefined()
    expect(toRuntimePathReference('node_modules/x/y.png')).toBeUndefined()
    expect(toRuntimePathReference('public/icon.png')).toBeUndefined()
    expect(toRuntimePathReference('react')).toBeUndefined()
    expect(toRuntimePathReference('text/plain')?.file).toBeUndefined()
  })
})

describe('a path with a space in a name', () => {
  it('reads a folder and a file name that hold a space', () => {
    expect(
      toRuntimePathReference('./data/item price table/stats.min.json')
    ).toEqual({
      literal: './data/item price table/stats.min.json',
      folder: 'data/item price table',
      namePrefix: 'stats.min.json',
      file: 'data/item price table/stats.min.json'
    })

    expect(toRuntimePathReference('img/my icon.png')?.file).toBe(
      'img/my icon.png'
    )
  })

  it('reads the start of a name the script finishes at runtime', () => {
    expect(toRuntimePathReference('data/lang packs/')).toEqual({
      literal: 'data/lang packs/',
      folder: 'data/lang packs',
      namePrefix: ''
    })

    expect(toRuntimePathReference('img/photo of ')?.namePrefix).toBe(
      'photo of '
    )
  })

  it('reads an escaped space as the browser does', () => {
    expect(toRuntimePathReference('data/pct%20files/a.json')).toEqual({
      literal: 'data/pct%20files/a.json',
      folder: 'data/pct files',
      namePrefix: 'a.json',
      file: 'data/pct files/a.json'
    })
  })

  it('takes no name that starts or ends on a space, and no broken escape', () => {
    expect(toRuntimePathReference('data /a.json')).toBeUndefined()
    expect(toRuntimePathReference('data/ a.json')).toBeUndefined()
    expect(toRuntimePathReference(' data/a.json')).toBeUndefined()
    expect(toRuntimePathReference('data/50%/a.json')).toBeUndefined()
    expect(toRuntimePathReference('data/a%3Fb/a.json')).toBeUndefined()
  })

  it('names nothing for prose, which resolves to no file of the project', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-spaced-'))

    try {
      fs.mkdirSync(path.join(root, 'data', 'held files'), {recursive: true})
      fs.writeFileSync(path.join(root, 'data', 'held files', 'a.json'), '{}')

      const folders = findUnshippedFolders({
        extensionRoot: root,
        sources: [
          {
            assetName: 'popup.js',
            text: "x='and/or more';y='Loading data/a.json now';z='data/held files/a.json'"
          }
        ],
        isShipped: () => false,
        isBundled: () => false
      })

      expect(folders.map((folder) => folder.missing)).toEqual([
        ['data/held files/a.json']
      ])
    } finally {
      fs.rmSync(root, {recursive: true, force: true})
    }
  })
})

describe('markup read without its comments', () => {
  it('removes a comment, and one that two halves form once another is gone', () => {
    expect(withoutHtmlComments('a<!-- <img src="x/y.png"> -->b')).toBe('ab')
    expect(
      withoutHtmlComments('a<!-<!-- x -->- <img src="x/y.png"> -->b')
    ).toBe('ab')
  })

  it('removes the comments of an inline script and keeps its strings', () => {
    const live = liveMarkup(
      '<script>// fetch("img/old.png")\nfetch("img/new.png") /* "img/gone.png" */</script>'
    )

    expect(extractPathLiterals(live)).toEqual(['img/new.png'])
  })

  function warningsFor(html: string) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-comment-'))

    try {
      fs.mkdirSync(path.join(root, 'images'))
      fs.writeFileSync(path.join(root, 'images', 'popupicon.png'), '')
      fs.writeFileSync(path.join(root, 'manifest.json'), '{}')

      const compilation = {
        warnings: [] as Error[],
        fileDependencies: new Set<string>(),
        modules: [],
        getAssets: () => [
          {name: 'action/index.html', source: {source: () => html}}
        ],
        hooks: {
          afterProcessAssets: {tap: (_name: string, fn: TapCallback) => fn()}
        }
      }

      new WarnUnshippedRuntimeAssets({
        manifestPath: path.join(root, 'manifest.json')
      }).apply(
        asCompiler({
          hooks: {
            thisCompilation: {
              tap: (_name: string, fn: TapCallback) => fn(compilation)
            }
          }
        })
      )

      return compilation.warnings.map((warning) => warning.message)
    } finally {
      fs.rmSync(root, {recursive: true, force: true})
    }
  }

  it('warns for a tag the page shows and not for one left in a comment', () => {
    const shown = warningsFor(
      '<body><img src="../images/popupicon.png" alt="logo"></body>'
    )

    expect(shown).toHaveLength(1)
    expect(shown[0]).toContain('images/popupicon.png')

    expect(
      warningsFor(
        '<body><!-- <img src="../images/popupicon.png" alt="logo"> --></body>'
      )
    ).toEqual([])

    expect(
      warningsFor(
        '<body><script>// "../images/popupicon.png"\n</script></body>'
      )
    ).toEqual([])
  })
})

describe('folders reported for one build', () => {
  it('reports a subfolder inside the folder above it', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-fold-'))

    try {
      fs.mkdirSync(path.join(root, 'icons', 'providers', 'dark'), {
        recursive: true
      })

      fs.writeFileSync(path.join(root, 'icons', 'providers', 'a.png'), '')
      fs.writeFileSync(
        path.join(root, 'icons', 'providers', 'dark', 'a.png'),
        ''
      )

      const folders = findUnshippedFolders({
        extensionRoot: root,
        sources: [
          {
            assetName: 'popup.js',
            text: "x='/icons/providers/a.png';y='/icons/providers/dark/a.png'"
          }
        ],
        isShipped: () => false,
        isBundled: () => false
      })

      expect(folders).toHaveLength(1)
      expect(folders[0].folder).toBe('icons/providers')
      expect(folders[0].missing).toEqual([
        'icons/providers/a.png',
        'icons/providers/dark/a.png'
      ])
    } finally {
      fs.rmSync(root, {recursive: true, force: true})
    }
  })

  it('skips files the build ships or bundles', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-fold-'))

    try {
      fs.mkdirSync(path.join(root, 'img'), {recursive: true})
      fs.writeFileSync(path.join(root, 'img', 'shipped.png'), '')
      fs.writeFileSync(path.join(root, 'img', 'bundled.png'), '')

      const folders = findUnshippedFolders({
        extensionRoot: root,
        sources: [{assetName: 'popup.js', text: "x='img/'"}],
        isShipped: (rel) => rel === 'img/shipped.png',
        isBundled: (abs) => abs.endsWith(`${path.sep}bundled.png`)
      })

      expect(folders).toEqual([])
    } finally {
      fs.rmSync(root, {recursive: true, force: true})
    }
  })
})

describe('what the warning says to move', () => {
  const lastLine = (folder: string, missing: string[]) =>
    runtimeAssetFolderNotShipped('popup.js', 'x', folder, missing)
      .replace(/\u001b\[[0-9;]*m/g, '')
      .split('\n')
      .pop()

  it('says folder for a folder', () => {
    expect(lastLine('icons/providers', ['icons/providers/a.png'])).toBe(
      'Move the folder to public/icons/providers/ at the project root so it ships at the same path.'
    )
  })

  it('says file for one file at the root', () => {
    expect(lastLine('', ['logo.png'])).toBe(
      'Move the file to public/ at the project root so it ships at the same path.'
    )
  })

  it('says files for several files at the root', () => {
    expect(lastLine('', ['logo.png', 'mark.png'])).toBe(
      'Move the files to public/ at the project root so they ship at the same path.'
    )
  })
})
