//  ██████╗███████╗███████╗
// ██╔════╝██╔════╝██╔════╝
// ██║     ███████╗███████╗
// ██║     ╚════██║╚════██║
// ╚██████╗███████║███████║
//  ╚═════╝╚══════╝╚══════╝
// MIT License (c) 2020–present Cezar Augusto & the Extension.js authors, presence implies inheritance

// Derived from svelte-loader (MIT, Copyright 2016 Nico Rehwaldt).

import {makeApplyHmr} from './svelte-hmr/runtime/index.js'

const KEY = Symbol.for('extensionjs.svelte-hot')
const scope = globalThis

if (!scope[KEY]) {
  let updating = 0

  const notifyEnd = () => {
    updating--
    if (updating === 0) console.log('[HMR:Svelte] Up to date')
  }

  scope[KEY] = {
    notifyStart: () => {
      updating++
    },
    notifyError: (reload) => (error) => {
      console.error('[HMR] Failed to accept update', error?.stack || error)
      reload()
      notifyEnd()
    },
    notifyEnd
  }
}

async function runAcceptHandlers(handlers) {
  for (const handler of handlers) await handler(null)
}

export const applyHmr = makeApplyHmr((args) => {
  const {notifyStart, notifyError, notifyEnd} = scope[KEY]
  const {m, reload} = args
  const acceptHandlers = m.hot.data?.acceptHandlers || []
  const nextAcceptHandlers = []

  m.hot.dispose((data) => {
    data.acceptHandlers = nextAcceptHandlers
  })

  const check = (status) => {
    if (status === 'ready') {
      notifyStart()
    } else if (status === 'idle') {
      runAcceptHandlers(acceptHandlers)
        .then(notifyEnd)
        .catch(notifyError(reload))
    }
  }

  m.hot.addStatusHandler(check)
  m.hot.dispose(() => {
    m.hot.removeStatusHandler(check)
  })

  return {
    ...args,
    hot: {
      data: m.hot.data,
      dispose: (handler) => m.hot.dispose(handler),
      accept: (handler) => {
        if (nextAcceptHandlers.length === 0) m.hot.accept()

        nextAcceptHandlers.push(handler)
      }
    }
  }
})
