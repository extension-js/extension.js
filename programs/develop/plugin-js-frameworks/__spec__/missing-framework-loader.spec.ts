import {describe, expect, it} from 'vitest'
import missingFrameworkLoader from '../js-tools/missing-framework-loader'

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g

function run(resourcePath: string, framework: 'svelte' | 'vue') {
  const errors: Error[] = []
  const cacheable: boolean[] = []
  const result = missingFrameworkLoader.call({
    resourcePath,
    rootContext: '/project',
    getOptions: () => ({framework, install: () => `pnpm add -D ${framework}`}),
    emitError: (error: Error) => errors.push(error),
    cacheable: (flag: boolean) => cacheable.push(flag),
    _compilation: {errors}
  })

  return {result, errors, cacheable}
}

describe('missing-framework-loader', () => {
  it('fails a component file with the package to install', () => {
    for (const [file, framework, name] of [
      ['src/App.svelte', 'svelte', 'Svelte'],
      ['src/App.vue', 'vue', 'Vue']
    ] as const) {
      const {result, errors, cacheable} = run(`/project/${file}`, framework)

      expect(errors.length).toBe(1)
      expect(errors[0].name).toBe('FrameworkMissing')
      expect(errors[0].message.replace(ANSI, '').split('\n')).toEqual([
        `This ${name} file was not compiled.`,
        `PATH ${file}`,
        `The ${framework} package isn't installed in this project.`,
        `Install it to build this file: pnpm add -D ${framework}`
      ])

      // Read again on a rebuild, and no parse error of its own beside it.
      expect(cacheable).toEqual([false])
      expect(result).toBe('export default {}')
    }
  })
})
