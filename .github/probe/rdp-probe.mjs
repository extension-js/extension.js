import net from 'node:net'

const [port, xpiPath, dirPath] = process.argv.slice(2)
const socket = net.createConnection({host: '127.0.0.1', port: Number(port)})
let buffer = Buffer.alloc(0)
const waiting = []
const unsolicited = []

socket.on('data', (chunk) => {
  buffer = Buffer.concat([buffer, chunk])
  for (;;) {
    const text = buffer.toString()
    const colon = text.indexOf(':')
    if (colon < 1) return
    const length = Number(text.slice(0, colon))
    if (buffer.length - (colon + 1) < length) return
    const body = buffer.subarray(colon + 1, colon + 1 + length)
    buffer = buffer.subarray(colon + 1 + length)
    const message = JSON.parse(body.toString())
    const next = waiting.find((w) => w.from === message.from)
    if (next && !message.type?.match(/^(tabListChanged|addonListChanged|frameUpdate)/)) {
      waiting.splice(waiting.indexOf(next), 1)
      next.resolve(message)
    } else {
      unsolicited.push(message)
    }
  }
})

function request(packet) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timeout: ${JSON.stringify(packet)}`)), 30000)
    waiting.push({from: packet.to, resolve: (m) => { clearTimeout(timer); resolve(m) }})
    const body = JSON.stringify(packet)
    socket.write(`${Buffer.byteLength(body)}:${body}`)
  })
}

const show = (label, value) => console.log(`${label}: ${JSON.stringify(value).slice(0, 1500)}`)

async function step(label, fn) {
  try {
    show(label, await fn())
  } catch (error) {
    show(`${label} FAILED`, String(error?.message || error))
  }
}

socket.on('error', (error) => { console.log('socket error', error.message); process.exit(1) })

const greeting = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error('no greeting in 30 s')), 30000)
  waiting.push({from: 'root', resolve: (m) => { clearTimeout(timer); resolve(m) }})
}).catch((error) => ({error: error.message}))
show('greeting', greeting)

const root = await request({to: 'root', type: 'getRoot'}).catch((error) => ({error: error.message}))
show('getRoot', root)
const addonsActor = root.addonsActor

await step('install xpi', () => request({to: addonsActor, type: 'installTemporaryAddon', addonPath: xpiPath, openDevTools: false}))
await step('install directory', () => request({to: addonsActor, type: 'installTemporaryAddon', addonPath: dirPath, openDevTools: false}))
let addons = []
await step('listAddons', async () => {
  const answer = await request({to: 'root', type: 'listAddons'})
  addons = answer.addons || []
  return addons.map((a) => ({id: a.id, name: a.name, actor: a.actor, temporarilyInstalled: a.temporarilyInstalled, url: a.url}))
})
const mine = addons.find((a) => a.id === 'probe-a@example.org')
if (mine) {
  await step('reload', () => request({to: mine.actor, type: 'reload'}))
  await step('reinstall same path', () => request({to: addonsActor, type: 'installTemporaryAddon', addonPath: xpiPath, openDevTools: false}))
  await step('uninstallAddon', () => request({to: addonsActor, type: 'uninstallAddon', addonId: 'probe-b@example.org'}))
  await step('listAddons after', async () => ((await request({to: 'root', type: 'listAddons'})).addons || []).map((a) => a.id))
}
await step('listTabs', async () => ((await request({to: 'root', type: 'listTabs'})).tabs || []).map((t) => t.url))
show('unsolicited', unsolicited.map((m) => m.type))
socket.destroy()
