import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {type Compiler, rspack, type Stats} from '@rspack/core'
import {afterEach, describe, expect, it} from 'vitest'
import {ageProjectFiles} from '../../../__spec__/helpers/dev-watch-session'
import {writeProjectFiles} from '../../../__spec__/helpers/extension-project'
import {watchBuilds} from '../../../__spec__/helpers/watch-builds'
import {TraceRuntimeLoadedFiles} from '../steps/trace-runtime-loaded-files'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()
    if (dir) fs.rmSync(dir, {recursive: true, force: true})
  }
})

const WORKER =
  "self.open = () => chrome.runtime.getURL('panel/panel.html')\n" +
  "self.icon = () => chrome.runtime.getURL('icons/dot.svg')\n"

type Step = {write?: Record<string, string>; remove?: string[]}

// A watch session as dev runs it: the output folder is never cleaned, and
// each rebuild reports through `done` once its files are on disk.
async function watchProject(files: Record<string, string>, steps: Step[]) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), 'extjs-trace-prune-'))
  )
  tempDirs.push(root)

  writeProjectFiles(root, {
    'manifest.json': JSON.stringify({
      manifest_version: 3,
      name: 'fixture',
      version: '1.0',
      background: {service_worker: 'background.js'}
    }),
    'background.js': WORKER,
    'panel/panel.html': '<!doctype html><p>panel</p>\n',
    'icons/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>\n',
    ...files
  })

  // A fixture as new as the first build makes the watcher build once more.
  ageProjectFiles(root)

  const outputPath = path.join(root, 'dist')
  const compiler: Compiler = rspack({
    context: root,
    mode: 'development',
    entry: {'background/service_worker': './background.js'},
    target: 'webworker',
    devtool: false,
    stats: false,
    infrastructureLogging: {level: 'none'},
    output: {path: outputPath, filename: '[name].js', clean: false},
    plugins: [
      new TraceRuntimeLoadedFiles({
        manifestPath: path.join(root, 'manifest.json'),
        browser: 'chrome'
      })
    ]
  })

  const listed = () =>
    ['panel/panel.html', 'icons/dot.svg', 'kept/mine.txt'].filter((name) =>
      fs.existsSync(path.join(outputPath, name))
    )
  const snapshots: string[][] = []
  const errors: string[] = []

  const record = (stats: Stats) => {
    errors.push(
      ...(stats.toJson({errors: true}).errors || []).map((e) => e.message)
    )

    snapshots.push(listed())
  }

  const watch = watchBuilds(compiler, {aggregateTimeout: 50, poll: 100})

  try {
    record(await watch.first)
    // A polling watcher misses a delete made before its first reading.
    await new Promise((resolve) => setTimeout(resolve, 1500))

    for (const step of steps) {
      const touched = [...Object.keys(step.write || {}), ...(step.remove || [])]

      record(
        await watch.after(touched, () => {
          for (const [name, text] of Object.entries(step.write || {})) {
            fs.mkdirSync(path.dirname(path.join(root, name)), {recursive: true})
            fs.writeFileSync(path.join(root, name), text)
          }

          for (const name of step.remove || []) {
            fs.rmSync(path.join(root, name), {force: true})
          }
        })
      )
    }
  } finally {
    await watch.close()
  }

  return {snapshots, errors, outputPath}
}

describe('a dev session and the copies the trace wrote', () => {
  it('removes the copy of a deleted file and brings back a restored one', async () => {
    const {snapshots, errors} = await watchProject({}, [
      {remove: ['panel/panel.html']},
      {write: {'panel/panel.html': '<!doctype html><p>again</p>\n'}}
    ])

    expect(errors).toEqual([])
    expect(snapshots).toEqual([
      ['panel/panel.html', 'icons/dot.svg'],
      ['icons/dot.svg'],
      ['panel/panel.html', 'icons/dot.svg']
    ])
  }, 60000)

  it('removes the copy of a file no code names any more', async () => {
    const {snapshots} = await watchProject({}, [
      {
        write: {
          'background.js':
            "self.icon = () => chrome.runtime.getURL('icons/dot.svg')\n"
        }
      }
    ])

    expect(snapshots).toEqual([
      ['panel/panel.html', 'icons/dot.svg'],
      ['icons/dot.svg']
    ])
  }, 60000)

  it('keeps every copy through an edit that touches none of them', async () => {
    const {snapshots} = await watchProject({}, [
      {write: {'background.js': `${WORKER}self.more = 1\n`}}
    ])

    expect(snapshots[1]).toEqual(['panel/panel.html', 'icons/dot.svg'])
  }, 60000)

  it('leaves a file it did not write in the output', async () => {
    const {snapshots} = await watchProject(
      {'dist/kept/mine.txt': 'not ours\n'},
      [{remove: ['panel/panel.html']}]
    )

    expect(snapshots[1]).toEqual(['icons/dot.svg', 'kept/mine.txt'])
  }, 60000)
})
