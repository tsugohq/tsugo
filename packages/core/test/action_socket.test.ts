import { afterAll, expect, spyOn, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { openPort } from '@tsugo/core/adapters/port'
import { openServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, page, removeApps, routesFile, SECRET, TSCONFIG } from '@test/app'

afterAll(removeApps)

type Life = { calls: string[] }

const life = globalThis as unknown as Life

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': "import { defineConfig } from '@tsugo/core'\n\nexport default defineConfig({ name: 'Test', url: 'https://example.com', output: 'server', maxMessage: '300kb' })",
  'app/views/index.tsx': page('home'),
  'app/views/room.tsx': page('room'),

  // The hooks of /room run before the connection opens, and what they give is for the action.
  'app/hooks/room.ts': `
    import type { Context } from '@tsugo/core'
    const calls = ((globalThis as unknown as { calls: string[] }).calls ??= [])
    const signedIn = ({ query }: Context) => (query.has('user') ? { user: query.get('user')! } : new Response('no', { status: 401 }))
    const full = (_: Context, answer: Response) => { calls.push('after ' + answer.status); return calls.includes('is full') ? new Response(null, { status: 503 }) : undefined }
    export const before = [{ action: signedIn }]
    export const after = [{ action: full }]`,

  'app/actions/room/[name].ts': `
    import { type Action, socket } from '@tsugo/core'
    import type { Hooks } from '@/lib/types'
    const calls = ((globalThis as unknown as { calls: string[] }).calls ??= [])

    export default function room({ params, user, http, session, response }: Action & Hooks) {
      const name = params.name!

      response.headers.set('x-room', name)
      session.set('room', name)

      return socket(connection => {
        let count = 0

        connection.send(user + ' in ' + name)

        return {
          async message(data) {
            count += 1

            if (data === 'fail') throw new Error('broken room')
            if (data === 'end') return connection.close(4001, 'the end')
            if (data === 'me') return connection.send((await http.get('/me')).data as string)
            connection.send(typeof data === 'string' ? count + ' ' + data : new Uint8Array(data).reverse())
          },

          async close() {
            await Bun.sleep(10)
            calls.push('closed ' + user + ' ' + count)
          },
        }
      })
    }`,

  'app/lib/types.ts': 'export type Hooks = { user: string }\n\ndeclare global { namespace Tsugo { interface Session { room: string } } }',
  'app/actions/me.ts': "import type { Action } from '@tsugo/core'\n\nexport default ({ cookies }: Action) => 'cookie ' + cookies.get('person')",

  // "open" waits, and the messages wait for it.
  'app/actions/slow.ts': `
    import { type Action, socket } from '@tsugo/core'
    export default ({ query }: Action) => socket(async connection => {
      await Bun.sleep(60)
      if (query.has('broken')) throw new Error('broken open')
      if (query.has('quiet')) return
      const all: unknown[] = []
      return { message: data => { all.push(data); connection.send(all.join()) } }
    })`,

  'app/actions/late.ts': "import { socket } from '@tsugo/core'\n\nexport default async () => { await Bun.sleep(150); return socket(connection => connection.send('never')) }",
  'app/actions/fast.ts': "import { socket } from '@tsugo/core'\n\nexport default () => socket(connection => { for (let i = 0; i < 400; i++) connection.send(new Uint8Array(100_000)) })",
  'app/actions/open.ts': "import { socket } from '@tsugo/core'\n\nexport default () => socket(connection => connection.send('open'))",
  'config/routes.ts': routesFile("get('/open', 'open')"),
}

const UPGRADE = { 'connection': 'Upgrade', 'upgrade': 'websocket', 'sec-websocket-version': '13', 'sec-websocket-key': btoa('0123456789abcdef') }

/** Opens a WebSocket. "next" gives what arrives, one by one. */
async function connect(address: URL, headers: Record<string, string> = {}) {
  const socket = new WebSocket(address.href.replace('http', 'ws'), { headers } as never)
  const got: unknown[] = []
  const waiting: Array<(value: unknown) => void> = []
  const { promise: closed, resolve } = Promise.withResolvers<{ code: number; reason: string }>()

  socket.binaryType = 'arraybuffer'

  socket.addEventListener('message', ({ data }) => {
    const next = waiting.shift()

    if (next) next(data)
    else got.push(data)
  })

  socket.addEventListener('close', ({ code, reason }) => resolve({ code, reason }))

  await Promise.race([closed, new Promise(done => socket.addEventListener('open', done))])

  const next = () => (got.length ? Promise.resolve(got.shift()) : new Promise(done => waiting.push(done)))

  return { socket, closed, next }
}

async function open(files: Files = {}) {
  const root = await makeApp({ ...FILES, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, config, assets }, root, { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1' })

  return { root, close, at: (path: string) => new URL(path, url) }
}

function quiet() {
  const log = spyOn(console, 'log').mockImplementation(() => {})
  const error = spyOn(console, 'error').mockImplementation(() => {})

  return { log, error, [Symbol.dispose]: () => [log, error].forEach(one => one.mockRestore()) }
}

test('an action opens a WebSocket, with its hooks, its params, and its own variables for each connection', async () => {
  using output = quiet()

  life.calls = []

  const { root, at, close } = await open({ 'config/errors.ts': "import type { Initializer } from '@tsugo/core'\n\nexport default (_: Initializer) => (error: unknown, { request }: { request?: Request }) => void (globalThis as unknown as { calls: string[] }).calls.push(`${(error as Error).message} ${request && new URL(request.url).pathname}`)" })

  await checkTypes(root)

  const [ana, bia] = await Promise.all([connect(at('/room/one?user=ana'), { cookie: 'person=ana' }), connect(at('/room/two?user=bia'))])

  expect([await ana.next(), await bia.next()]).toEqual(['ana in one', 'bia in two'])

  for (const text of ['a', 'b', 'c']) ana.socket.send(text)

  bia.socket.send('a')

  expect([await ana.next(), await ana.next(), await ana.next(), await bia.next()]).toEqual(['1 a', '2 b', '3 c', '1 a'])

  // Bytes go and come as bytes.
  bia.socket.send(new Uint8Array(200_000).fill(7).with(0, 1))

  const bytes = new Uint8Array(await bia.next() as ArrayBuffer)

  expect([bytes.length, bytes[0], bytes.at(-1)]).toEqual([200_000, 7, 1])

  // The context of the action still works, with the cookies of the first request.
  ana.socket.send('me')

  expect(await ana.next()).toBe('cookie ana')

  ana.socket.send('end')

  expect(await ana.closed).toEqual({ code: 4001, reason: 'the end' })

  // An error closes one connection, and the log and config/errors.ts have its request.
  const cleo = await connect(at('/room/one?user=cleo'))

  cleo.socket.send('fail')

  expect((await cleo.closed).code).toBe(1011)
  expect(String(output.error.mock.calls[0]![0])).toStartWith('GET /room/one id=')
  expect(life.calls).toContain('broken room /room/one')

  bia.socket.send(new Uint8Array(400_000))

  expect((await bia.closed).code).toBe(1009)

  expect(output.log.mock.calls.map(String).filter(line => line.startsWith('GET /room/one 101 '))).toHaveLength(2)

  await close()

  expect(life.calls.filter(call => call.startsWith('closed')).sort()).toEqual(['closed ana 5', 'closed bia 2', 'closed cleo 1'])
})

test('the answer of the upgrade has the headers and the session, and all the others are HTTP', async () => {
  using output = quiet()

  life.calls = []

  const { at, close } = await open()
  const upgraded = await rawUpgrade(at('/room/one?user=ana'))

  expect(upgraded).toStartWith('HTTP/1.1 101 ')
  expect(upgraded).toMatch(/^x-room: one$/im)
  expect(upgraded).toMatch(/^set-cookie: __Host-session=/im)
  expect(upgraded).toMatch(/^x-request-id: [\w-]+$/im)
  expect(upgraded.match(/^upgrade:/gim)).toHaveLength(1)
  expect(upgraded).not.toMatch(/^content-(type|length):/im)

  // Without an upgrade.
  const plain = await fetch(at('/room/one?user=ana'))

  expect([plain.status, plain.headers.get('upgrade'), await plain.text()]).toEqual([426, 'websocket', 'This address needs a WebSocket'])
  expect((await fetch(at('/room/one?user=ana'), { method: 'HEAD' })).status).toBe(426)

  // A hook refuses it, before the action or after it.
  expect((await fetch(at('/room/one'), { headers: UPGRADE })).status).toBe(401)

  life.calls.push('is full')

  expect((await fetch(at('/room/one?user=ana'), { headers: UPGRADE })).status).toBe(503)

  // Another site has the cookies of the person, so it is refused also for an open route.
  for (const origin of ['https://evil.com', 'null']) {
    for (const path of ['/slow', '/open']) expect((await fetch(at(path), { headers: { ...UPGRADE, origin } })).status).toBe(403)
  }

  expect(await (await connect(at('/open'), { origin: 'https://example.com' })).next()).toBe('open')
  expect(await (await connect(at('/open'), { origin: at('/').origin })).next()).toBe('open')

  // Without a key, it is not a WebSocket.
  expect((await fetch(at('/open'), { headers: { connection: 'Upgrade', upgrade: 'websocket' } })).status).toBe(400)

  await close()

  expect(output.error).not.toHaveBeenCalled()
})

const ACCOUNTS: Files = {
  'config/routes.ts': routesFile("get('/open', 'open')", "post('/in/:id', 'in')"),
  'app/actions/in.ts': "import type { Action } from '@tsugo/core'\n\nexport default ({ session, params }: Action) => { session.set('room', params.id!); return { ok: true } }",

  // Who the person is, for all of /calls.
  'app/hooks/calls.ts': `
    import type { Context } from '@tsugo/core'
    async function signedIn({ session }: Context) { await Bun.sleep(1); const id = session.get('room'); return id ? { owner: { id } } : new Response(null, { status: 401 }) }
    export const before = [{ action: signedIn }]`,

  // What the person can open.
  'app/actions/calls/[id].ts': `
    import { type Action, type Context, socket } from '@tsugo/core'
    type Owner = { owner: { id: string } }
    const isOwner = ({ owner, params }: Context & Owner) => (params.id === 'of-' + owner.id ? undefined : new Response(null, { status: 403 }))
    export const before = [{ action: isOwner }]
    export default ({ owner }: Action & Owner) => { ((globalThis as unknown as { calls: string[] }).calls ??= []).push('opened ' + owner.id); return socket(connection => connection.send('hi ' + owner.id)) }`,
}

test('the hooks know the person from the session, and refuse a connection before the action', async () => {
  using output = quiet()

  life.calls = []

  const { root, at, close } = await open(ACCOUNTS)

  await checkTypes(root)

  // The site is https, so a browser on http would not send this cookie. The test sends it itself.
  const cookie = (await fetch(at('/in/ana'), { method: 'POST' })).headers.get('set-cookie')!.split(';')[0]!
  const statusOf = async (path: string, headers = {}) => (await fetch(at(path), { headers: { ...UPGRADE, ...headers } })).status

  expect(await statusOf('/calls/of-ana')).toBe(401)
  expect(await statusOf('/calls/of-ana', { cookie: `${cookie}x` })).toBe(401)
  expect(await statusOf('/calls/of-bia', { cookie })).toBe(403)
  expect(life.calls).toEqual([])

  expect(await (await connect(at('/calls/of-ana'), { cookie })).next()).toBe('hi ana')
  expect(life.calls).toEqual(['opened ana'])

  await close()

  expect(output.error).not.toHaveBeenCalled()
})

test('the messages wait for "open", and its error closes the connection', async () => {
  using output = quiet()

  const { at, close } = await open()
  const slow = await connect(at('/slow'))

  for (const text of ['1', '2', '3']) slow.socket.send(text)

  expect([await slow.next(), await slow.next(), await slow.next()]).toEqual(['1', '1,2', '1,2,3'])

  const [broken, still] = await Promise.all([connect(at('/slow?broken')), connect(at('/slow?quiet'))])

  broken.socket.send('1')
  still.socket.send('1')

  expect((await broken.closed).code).toBe(1011)
  expect(output.error).toHaveBeenCalledTimes(1)

  still.socket.close()

  await still.closed
  await close()

  expect(output.error).toHaveBeenCalledTimes(1)
})

test('a server that stops closes them, waits for the app, and opens no new one', async () => {
  using output = quiet()

  life.calls = []

  const { at, close } = await open()
  const ana = await connect(at('/room/one?user=ana'))
  const late = connect(at('/late'))

  await Bun.sleep(30)
  await close()

  expect((await ana.closed).code).toBe(1001)
  expect(life.calls).toContain('closed ana 0')
  expect((await (await late).closed).code).not.toBe(1000)
  expect(output.error).not.toHaveBeenCalled()
})

test('a browser that does not read cannot fill the memory', async () => {
  using output = quiet()

  const { at, close } = await open()
  const { promise: ended, resolve } = Promise.withResolvers<void>()

  await Bun.connect({
    hostname: at('/').hostname,
    port: Number(at('/').port),

    socket: {
      open: socket => void socket.write(requestOf(at('/fast'))),
      close: () => resolve(),

      data(socket) {
        socket.pause()
        setTimeout(() => socket.resume(), 200)
      },
    },
  })

  // 40 MB wait for it, and the server ends the connection.
  await ended
  await close()

  expect(output.error).not.toHaveBeenCalled()
})

test('tsugo dev has it too, and a new version of the app closes it', async () => {
  const root = await makeApp(FILES)
  const { fetch: answer, socketFor, maxMessage, close } = await createDev(root, () => {})
  const server = openPort({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: answer, socketFor, maxMessage })
  const ana = await connect(new URL('/room/one?user=ana', server.url), { origin: server.url.origin })

  expect([maxMessage, await ana.next()]).toEqual([300 * 1024, 'ana in one'])

  await Bun.write(`${root}/app/views/index.tsx`, page('new'))

  expect((await ana.closed).code).toBe(1001)

  await close()
  await server.stop(true)
})

const requestOf = ({ pathname, search, host }: URL) => `GET ${pathname}${search} HTTP/1.1\r\nHost: ${host}\r\n${Object.entries(UPGRADE).map(line => line.join(': ')).join('\r\n')}\r\n\r\n`

/** The first bytes of the answer, because "fetch" does not show the status 101. */
async function rawUpgrade(address: URL): Promise<string> {
  const { promise, resolve } = Promise.withResolvers<string>()

  await Bun.connect({
    hostname: address.hostname,
    port: Number(address.port),

    socket: {
      open: socket => void socket.write(requestOf(address)),

      data(socket, data) {
        resolve(data.toString().split('\r\n\r\n')[0]!.replaceAll('\r', ''))
        socket.end()
      },
    },
  })

  return promise
}
