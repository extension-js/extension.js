import {describe, expect, it} from 'vitest'
import {
  DEV_ENGINE_STORE_DATABASE,
  DEV_ENGINE_STORE_GLOBAL,
  DEV_ENGINE_STORE_KEYS,
  DEV_ENGINE_STORE_SOURCE
} from '../dev-engine-store'
import {makeFakeIndexedDb, settleFakeIndexedDb} from './helpers/fake-indexeddb'

// The dev runtime's records must not reach the extension's storage, where
// they fire its storage.onChanged listeners and show in a whole-area read.

interface Store {
  usable: () => boolean
  get: (
    keys: string | string[],
    cb: (res: Record<string, unknown>) => void
  ) => void
  set: (items: Record<string, unknown>, cb?: () => void) => void
  remove: (keys: string | string[], cb?: () => void) => void
}

function makeStorageArea() {
  const data: Record<string, unknown> = {}
  const calls: Array<{op: string; keys: string[]}> = []
  const area = {
    get: (
      keys: string | string[],
      cb: (res: Record<string, unknown>) => void
    ) => {
      const names = typeof keys === 'string' ? [keys] : keys
      calls.push({op: 'get', keys: names})
      cb(
        Object.fromEntries(
          names.filter((k) => k in data).map((k) => [k, data[k]])
        )
      )
    },
    set: (items: Record<string, unknown>, cb?: () => void) => {
      calls.push({op: 'set', keys: Object.keys(items)})
      Object.assign(data, items)
      cb?.()
    },
    remove: (keys: string | string[], cb?: () => void) => {
      const names = typeof keys === 'string' ? [keys] : keys
      calls.push({op: 'remove', keys: names})
      for (const name of names) delete data[name]
      cb?.()
    }
  }

  return {data, calls, area}
}

function install(globals: Record<string, unknown>): Store {
  // eslint-disable-next-line no-new-func
  new Function('globalThis', DEV_ENGINE_STORE_SOURCE)(globals)

  return globals[DEV_ENGINE_STORE_GLOBAL] as Store
}

const read = (store: Store, keys: string | string[]) =>
  new Promise<Record<string, unknown>>((resolve) => store.get(keys, resolve))

describe('the dev runtime store', () => {
  it('keeps its records in a database of its own on an extension origin', async () => {
    const idb = makeFakeIndexedDb()
    const storage = makeStorageArea()
    const store = install({
      indexedDB: idb.indexedDB,
      location: {protocol: 'chrome-extension:'},
      chrome: {storage: {local: storage.area}, runtime: {}},
      setTimeout: () => 0
    })

    store.set({__extjsDevPageTabs: {at: 1, tabs: [{tabId: 7}]}})
    await settleFakeIndexedDb()

    expect(idb.recordsOf(DEV_ENGINE_STORE_DATABASE)).toEqual({
      __extjsDevPageTabs: {at: 1, tabs: [{tabId: 7}]}
    })

    expect(idb.commits()).toBe(1)
    expect(storage.calls.filter((call) => call.op !== 'remove')).toEqual([])
    expect(storage.data).toEqual({})

    await expect(read(store, '__extjsDevPageTabs')).resolves.toEqual({
      __extjsDevPageTabs: {at: 1, tabs: [{tabId: 7}]}
    })

    store.remove('__extjsDevPageTabs')
    await settleFakeIndexedDb()
    await expect(read(store, ['__extjsDevPageTabs'])).resolves.toEqual({})
  })

  it('removes the keys an earlier version left in storage.local, once', async () => {
    const idb = makeFakeIndexedDb()
    const storage = makeStorageArea()
    storage.data.__extjsPendingErrors = [{type: 'log'}]
    storage.data.own = 1
    const store = install({
      indexedDB: idb.indexedDB,
      location: {protocol: 'moz-extension:'},
      chrome: {storage: {local: storage.area}, runtime: {}},
      setTimeout: () => 0
    })

    await read(store, '__extjsDevPageTabs')
    await read(store, '__extjsDevPageTabs')

    expect(storage.calls).toEqual([
      {op: 'remove', keys: [...DEV_ENGINE_STORE_KEYS]}
    ])

    expect(storage.data).toEqual({own: 1})
  })

  it('uses storage.local in a content script, whose database is the page own', async () => {
    const idb = makeFakeIndexedDb()
    const storage = makeStorageArea()
    const store = install({
      indexedDB: idb.indexedDB,
      location: {protocol: 'https:'},
      chrome: {storage: {local: storage.area}, runtime: {}}
    })

    store.set({__extjsPendingErrors: [1]})

    expect(storage.data).toEqual({__extjsPendingErrors: [1]})
    await expect(read(store, '__extjsPendingErrors')).resolves.toEqual({
      __extjsPendingErrors: [1]
    })

    expect(idb.recordsOf(DEV_ENGINE_STORE_DATABASE)).toEqual({})
  })

  it('falls back to storage.local when the database does not open', async () => {
    const storage = makeStorageArea()
    const store = install({
      indexedDB: makeFakeIndexedDb({failOpen: true}).indexedDB,
      location: {protocol: 'chrome-extension:'},
      chrome: {storage: {local: storage.area}, runtime: {}},
      setTimeout: () => 0
    })

    store.set({__extjsDevPendingReinject: 5})
    await settleFakeIndexedDb()

    expect(storage.data).toEqual({__extjsDevPendingReinject: 5})
    await expect(read(store, '__extjsDevPendingReinject')).resolves.toEqual({
      __extjsDevPendingReinject: 5
    })
  })

  it('is not usable where there is neither a database nor a storage area', () => {
    expect(install({location: {protocol: 'chrome-extension:'}}).usable()).toBe(
      false
    )
  })
})
