
type Listener = (() => void) | null | undefined

interface FakeRequest {
  result?: unknown
  onsuccess?: Listener
  onerror?: Listener
  onupgradeneeded?: Listener
  onblocked?: Listener
}

const clone = (value: unknown) =>
  value === undefined ? undefined : JSON.parse(JSON.stringify(value))

export function makeFakeIndexedDb(options: {failOpen?: boolean} = {}) {
  const databases = new Map<string, Map<string, unknown>>()
  let commits = 0

  const indexedDB = {
    open(name: string) {
      const req: FakeRequest = {}

      queueMicrotask(() => {
        if (options.failOpen) {
          req.onerror?.()

          return
        }

        const fresh = !databases.has(name)

        if (fresh) databases.set(name, new Map())

        const records = databases.get(name) as Map<string, unknown>

        req.result = {
          createObjectStore() {},
          close() {},
          transaction() {
            const work: Array<() => void> = []
            const tx: {
              oncomplete?: Listener
              onabort?: Listener
              onerror?: Listener
              objectStore: () => unknown
              commit: () => void
            } = {
              objectStore: () => ({
                get(key: string) {
                  const got: FakeRequest = {}

                  work.push(() => {
                    got.result = clone(records.get(key))
                    got.onsuccess?.()
                  })

                  return got
                },
                put(value: unknown, key: string) {
                  work.push(() => records.set(key, clone(value)))

                  return {}
                },
                delete(key: string) {
                  work.push(() => records.delete(key))

                  return {}
                }
              }),
              commit() {
                commits++
              }
            }

            queueMicrotask(() => {
              for (const step of work) step()
              tx.oncomplete?.()
            })

            return tx
          }
        }

        if (fresh) req.onupgradeneeded?.()

        req.onsuccess?.()
      })

      return req
    }
  }

  return {
    indexedDB,
    recordsOf: (name: string) =>
      Object.fromEntries(databases.get(name) ?? new Map()),
    commits: () => commits
  }
}

export async function settleFakeIndexedDb() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
}
