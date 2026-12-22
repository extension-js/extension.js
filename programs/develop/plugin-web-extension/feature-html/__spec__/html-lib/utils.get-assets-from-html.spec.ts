import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterAll, describe, expect, it} from 'vitest'
import {getAssetsFromHtml} from '../../html-lib/utils'

describe('getAssetsFromHtml', () => {
  const created = fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-html-utils-'))
  const tmp = fs.realpathSync(created)

  afterAll(() => {
    fs.rmSync(created, {recursive: true, force: true})
  })

  it('throws when the HTML file is missing instead of reporting an empty page', () => {
    expect(() => getAssetsFromHtml(path.join(tmp, 'missing.html'))).toThrow()
  })

  it('does not throw for missing files when inline content is provided', () => {
    const res = getAssetsFromHtml(
      path.join(tmp, 'missing-inline.html'),
      '<html><body><script src="a.js"></script></body></html>'
    )
    expect(res.js).toEqual([path.join(tmp, 'a.js')])
  })

  it('serves the cached parse for an unchanged mtime and size, and reads again once either moves', () => {
    const dir = path.join(tmp, 'cache-key')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')

    // Same byte length and a pinned whole-second mtime on both writes so the
    // mtimeMs:size cache key collides on purpose
    const pinned = new Date(Math.floor(Date.now() / 1000) * 1000 - 5000)
    fs.writeFileSync(htmlPath, '<script src="a.js"></script>', 'utf8')
    fs.utimesSync(htmlPath, pinned, pinned)

    const first = getAssetsFromHtml(htmlPath)
    expect(first.js).toEqual([path.join(dir, 'a.js')])

    fs.writeFileSync(htmlPath, '<script src="b.js"></script>', 'utf8')
    fs.utimesSync(htmlPath, pinned, pinned)

    const cached = getAssetsFromHtml(htmlPath)
    expect(cached.js).toEqual([path.join(dir, 'a.js')])

    const later = new Date(pinned.getTime() + 2000)
    fs.utimesSync(htmlPath, later, later)

    const fresh = getAssetsFromHtml(htmlPath)
    expect(fresh.js).toEqual([path.join(dir, 'b.js')])
  })

  it('reports <script type="module"> sources in moduleJs (case-insensitive)', () => {
    const html = `
		<html>
		<body>
		  <script type="module" src="main.js"></script>
		  <script type="Module" src="upper.js"></script>
		  <script src="classic.js"></script>
		  <script type="text/javascript" src="legacy.js"></script>
		</body>
		</html>
		`
    const dir = path.join(tmp, 'modulejs')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    // The order the browser runs them in: a module waits for the document.
    expect(res.js).toEqual([
      path.join(dir, 'classic.js'),
      path.join(dir, 'legacy.js'),
      path.join(dir, 'main.js'),
      path.join(dir, 'upper.js')
    ])

    expect(res.moduleJs).toEqual([
      path.join(dir, 'main.js'),
      path.join(dir, 'upper.js')
    ])
  })

  it('treats icon-family rel token lists as static assets, not stylesheets', () => {
    const html = `
		<html>
		<head>
		  <link rel="shortcut icon" href="logo.png">
		  <link rel="SHORTCUT ICON" href="upper.png">
		  <link rel="apple-touch-icon" href="touch.png">
		  <link rel="mask-icon" href="mask.svg">
		  <link rel="stylesheet" href="styles.css">
		</head>
		<body></body>
		</html>
		`
    const dir = path.join(tmp, 'rel-tokens')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'logo.png'),
      path.join(dir, 'upper.png'),
      path.join(dir, 'touch.png'),
      path.join(dir, 'mask.svg')
    ])

    expect(res.css).toEqual([path.join(dir, 'styles.css')])
  })

  it('extracts js, css, and static with base href and preserves public-root', () => {
    const html = `
		<html>
		<head>
		  <base href="/root/">
		  <link rel="stylesheet" href="styles.css">
		  <link rel="icon" href="/public/favicon.png">
		</head>
		<body>
		  <script src="main.js"></script>
		  <img src="/public/logo.png">
		</body>
		</html>
		`
    const htmlPath = path.join(tmp, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    const baseDir = path.join(tmp, 'root')
    expect(res.js).toEqual([path.join(baseDir, 'main.js')])
    expect(res.css).toEqual([path.join(baseDir, 'styles.css')])
    expect(res.static).toEqual(['/public/favicon.png', '/public/logo.png'])
  })

  it('collects <link> imagesrcset candidates as static assets', () => {
    const html = `
		<html>
		<head>
		  <link rel="preload" as="image" imagesrcset="hero.png 1x, hero-2x.png 2x">
		</head>
		<body></body>
		</html>
		`
    const dir = path.join(tmp, 'imgset')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'hero.png'),
      path.join(dir, 'hero-2x.png')
    ])
  })

  it('collects video src and poster as distinct static assets', () => {
    const html = `
		<html>
		<body>
		  <video src="intro.mp4" poster="poster.jpg"></video>
		</body>
		</html>
		`
    const dir = path.join(tmp, 'video-poster')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'intro.mp4'),
      path.join(dir, 'poster.jpg')
    ])
  })

  it('collects video poster when the movie is a child <source>', () => {
    const html = `
		<html>
		<body>
		  <video poster="poster.jpg">
		    <source src="intro.mp4" type="video/mp4">
		  </video>
		</body>
		</html>
		`
    const dir = path.join(tmp, 'video-source')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'poster.jpg'),
      path.join(dir, 'intro.mp4')
    ])
  })

  it('collects img src plus every srcset candidate', () => {
    const html = `
		<html>
		<body>
		  <img src="hero.png" srcset="hero.png 1x, hero-2x.png 2x">
		</body>
		</html>
		`
    const dir = path.join(tmp, 'srcset')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'hero.png'),
      path.join(dir, 'hero.png'),
      path.join(dir, 'hero-2x.png')
    ])
  })

  it('collects <source srcset> inside <picture> when there is no src', () => {
    const html = `
		<html>
		<body>
		  <picture>
		    <source type="image/webp" srcset="hero.webp">
		    <img src="hero.jpg">
		  </picture>
		</body>
		</html>
		`
    const dir = path.join(tmp, 'picture')
    fs.mkdirSync(dir, {recursive: true})
    const htmlPath = path.join(dir, 'index.html')
    fs.writeFileSync(htmlPath, html, 'utf8')
    const res = getAssetsFromHtml(htmlPath)
    expect(res.static).toEqual([
      path.join(dir, 'hero.webp'),
      path.join(dir, 'hero.jpg')
    ])
  })

  it('collects the local files a style block and a style attribute name by url()', () => {
    const dir = path.join(tmp, 'inline-styles')
    const htmlPath = path.join(dir, 'popup.html')
    const res = getAssetsFromHtml(
      htmlPath,
      [
        '<html><head><style>',
        '/* url(old/commented.png) */',
        '@import url("sheets/imported.css");',
        '.a{background: URL( "img/sprite.svg#a" )}',
        ".b{background: url('img/sprite.svg#b')}",
        '.c{background: url(img/plain.png?v=2), url(img/plain.png?v=2)}',
        '.d{background: url(data:image/png;base64,AAAA)}',
        '.e{background: url(https://example.com/remote.png)}',
        '.f{background: url(//example.com/host.png)}',
        '.g{fill: url(#gradient)}',
        '.h{background: url()}',
        '</style></head>',
        `<body style='background:url("img/body.png")'>`,
        '<p style="background-image: url(img/p.png)">p</p>',
        '<script>const s = "url(img/in-script.png)"</script>',
        '</body></html>'
      ].join('\n')
    )

    expect(res.static).toEqual([
      path.join(dir, 'img/sprite.svg'),
      path.join(dir, 'img/sprite.svg'),
      path.join(dir, 'img/plain.png'),
      path.join(dir, 'img/body.png'),
      path.join(dir, 'img/p.png')
    ])

    expect(res.css).toEqual([])
    expect(res.js).toEqual([])
    expect(res.imports).toEqual([path.join(dir, 'sheets/imported.css')])
  })

  it('collects the local sheets a style block imports, apart from the files it compiles', () => {
    const dir = path.join(tmp, 'inline-imports')
    const res = getAssetsFromHtml(
      path.join(dir, 'popup.html'),
      [
        '<html><head><link rel="stylesheet" href="linked.css"><style>',
        '/* @import "commented.css"; */',
        '@import url("a.css") screen;',
        "@import 'my sheet.css';",
        '@import url(bare.css);',
        '@import "a.css";',
        '@import url(https://example.com/remote.css);',
        '@import "//example.com/host.css";',
        '</style></head><body></body></html>'
      ].join('\n')
    )

    expect(res.imports).toEqual([
      path.join(dir, 'a.css'),
      path.join(dir, 'my sheet.css'),
      path.join(dir, 'bare.css')
    ])

    expect(res.css).toEqual([path.join(dir, 'linked.css')])
    expect(res.static).toEqual([])
  })
})
