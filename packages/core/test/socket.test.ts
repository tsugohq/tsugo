import { afterAll, expect, spyOn, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { openPort } from '@tsugo/core/adapters/port'
import { openServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, page, removeApps, TSCONFIG } from '@test/app'

afterAll(removeApps)

type Life = { sockets?: string[] }

const life = ((globalThis as Life).sockets ??= [])

const FILES: Files = {
  'tsconfig.json': TSCONFIG,

  'tsugo.config.ts': `
    import { join } from 'node:path'
    export default { name: 'My app', url: 'https://example.com', output: 'server', plugins: [{ name: 'echo', server: { folder: 'echo', file: join(import.meta.dir, 'plugin.ts') } }] }`,

  'plugin.ts': `
    import type { Socket } from '@tsugo/core/plugin'
    const life = (globalThis as unknown as { sockets: string[] }).sockets
    const all = new Set<Socket>()
    export const answer = () => new Response('http')
    export const stop = () => all.forEach(socket => socket.close())
    export const socket = {
      open(socket: Socket) { all.add(socket); socket.send('hello') },
      async message(socket: Socket, text: string) {
        if (text === 'fail') throw new Error('broken plugin')
        if (text === 'much') for (let i = 0; i < 400; i++) socket.send('x'.repeat(100_000))
        socket.send(text + ' ' + all.has(socket))
      },
      close(socket: Socket) { all.delete(socket); life.push('closed'); socket.send('nobody'); socket.close() },
    }`,

  'app/views/index.tsx': page('home'),
  'app/echo/index.ts': 'export default () => 1',
}

/** Opens a WebSocket, and collects all that arrives. */
async function connect(address: string, headers: Record<string, string> = {}) {
  const socket = new WebSocket(address.replace('http', 'ws'), { headers } as never)
  const texts: string[] = []
  const { promise: closed, resolve } = Promise.withResolvers<number>()

  socket.addEventListener('message', ({ data }) => texts.push(data as string))
  socket.addEventListener('close', ({ code }) => resolve(code))

  await Promise.race([closed, new Promise(resolve => socket.addEventListener('open', resolve))])
  await Bun.sleep(20)

  return { socket, texts, closed }
}

/** A WebSocket that never reads and never answers, as a phone without a network. */
async function connectSilent(address: string, text: string) {
  const { hostname, port } = new URL(address)
  const { promise, resolve } = Promise.withResolvers<void>()

  const socket = await Bun.connect({
    hostname,
    port: Number(port),

    socket: {
      open: socket => void socket.write(`GET /_echo HTTP/1.1\r\nHost: ${hostname}:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${btoa('0123456789abcdef')}\r\n\r\n`),

      data(socket) {
        socket.pause()
        resolve()
      },
    },
  })

  await promise

  // A short text from a browser, with a mask of zeros.
  socket.write(new Uint8Array([0x81, 0x80 | text.length, 0, 0, 0, 0, ...new TextEncoder().encode(text)]))

  return socket
}

const input = async (root: string) => {
  const { config, manifest, assets, entry } = await prepare(root)

  return { config, manifest, assets, modules: (await import(entry)).modules }
}

test('a plugin gets each WebSocket on the port of the app, and the rest is HTTP', async () => {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const errors = spyOn(console, 'error').mockImplementation(() => {})
  const root = await makeApp({ ...FILES, 'config/errors.ts': 'export default () => (error: Error, { request }: { request?: Request }) => void (globalThis as unknown as { sockets: string[] }).sockets.push(`${error.message} ${request}`)' })
  const { url, close } = await openServer(await input(root), root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!', PORT: '0', HOST: 'localhost' })
  const address = `${url}_echo`
  const [ana, bia] = await Promise.all([connect(address, { origin: 'https://example.com' }), connect(address, { origin: new URL(url).origin })])

  ana.socket.send('one')
  await Bun.sleep(20)

  expect([ana.texts, bia.texts]).toEqual([['hello', 'one true'], ['hello']])
  expect(await (await fetch(address)).text()).toBe('http')

  // An address without a plugin answers with its page.
  const upgrade = { connection: 'Upgrade', upgrade: 'websocket' }

  expect(await (await fetch(url, { headers: upgrade })).text()).toContain('home')
  expect((await fetch(address, { headers: upgrade })).status).toBe(400)

  // Another site, and a page without an address.
  for (const origin of ['https://evil.com', 'null', 'https://example.com.evil.com']) expect((await fetch(address, { headers: { ...upgrade, origin } })).status).toBe(403)

  // A mistake closes only its own connection.
  bia.socket.send('fail')

  expect(await bia.closed).toBe(1011)
  expect(String(errors.mock.calls[0]![0])).toContain('broken plugin')

  // The plugin is in the bundle, and config/errors.ts too.
  expect(life).toContain('broken plugin undefined')

  const others = await Promise.all([connect(address), connect(address)])

  others[0]!.socket.send(new Uint8Array(4))
  others[1]!.socket.send('x'.repeat(100_000))

  expect(await others[0]!.closed).toBe(1003)
  expect(await others[1]!.closed).toBe(1009)

  // A browser that does not read must not fill the memory, and must not stop the stop.
  const before = life.length
  const [full, silent] = await Promise.all([connectSilent(address, 'much'), connectSilent(address, 'one')])

  await Bun.sleep(100)

  expect(life.length).toBe(before + 1)

  const start = performance.now()

  await close()

  // The speed of a CI machine says nothing.
  if (!process.env.CI) expect(performance.now() - start).toBeLessThan(2000)

  expect(await ana.closed).toBe(1000)
  expect(life.length).toBe(before + 3)

  for (const one of [full, silent]) one.terminate()

  log.mockRestore()
  errors.mockRestore()
})

test('tsugo dev has it too, only for this computer, and a new version of the app closes it', async () => {
  const root = await makeApp(FILES)
  const { fetch: answer, socketFor, close } = await createDev(root, () => {})
  const server = openPort({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: answer, socketFor })
  const { socket, texts, closed } = await connect(`${server.url.href}_echo`, { origin: server.url.origin })

  socket.send('dev')
  await Bun.sleep(20)

  expect(texts).toEqual(['hello', 'dev true'])
  expect(await socketFor(new Request('http://evil.com/_echo'))).toMatchObject({ status: 403 })

  await Bun.write(`${root}/app/views/index.tsx`, page('new'))

  expect(await closed).toBe(1000)

  await close()
  await server.stop(true)
})
