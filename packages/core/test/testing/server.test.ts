import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { join } from 'node:path'

import { type Served, serve } from '@tsugo/core/testing/app/serve'
import { createStarter } from '@tsugo/core/testing/app/starter'
import { createVisitor, findApp } from '@tsugo/core/testing/app/visitor'

import { configFile, makeApp, removeApps, SERVER } from '@test/testing/app'

afterAll(removeApps)

describe('the app of a server', () => {
  let app: Served

  beforeAll(async () => {
    app = await serve(await makeApp(SERVER), {})
  })

  afterAll(() => app.close())

  test('a page, a script, a file and an unknown address', async () => {
    const { get } = createVisitor(app)
    const page = await get('/')
    const html = await page.text()

    expect(page.status).toBe(200)
    expect(html).toContain('<h1>Orders</h1>')

    const script = /\/_tsugo\/[\w./-]+\.js/.exec(html)![0]

    expect((await get(script)).status).toBe(200)
    expect(await (await get('/hello.txt')).text()).toBe('hello')
    expect((await get('/sw.js')).headers.get('content-type')).toContain('javascript')
    expect((await get('/nothing')).status).toBe(404)
  })

  test('http reaches an action in Go', async () => {
    const { http } = createVisitor(app)

    expect(await http.post('/total' as never, { body: { items: [1, 2, 3] } } as never)).toMatchObject({ ok: true, data: { total: 6 } })
  })

  test('an internal action answers only the app itself', async () => {
    const { http, internal } = createVisitor(app)
    const options = { body: { id: 'a' } } as never

    await http.post('/in' as never)

    expect(await http.post('/seal' as never, options)).toMatchObject({ ok: false, status: 404 })
    expect(await internal.post('/seal' as never, options)).toMatchObject({ ok: true, data: { user: null, url: 'https://shop.example.com' } })
    expect(await internal.post('/total' as never, { body: { items: [1, 2] } } as never)).toMatchObject({ ok: true, data: { total: 3 } })
    expect(await internal.get('/broken' as never)).toMatchObject({ ok: false, status: 500 })
  })

  test('each visitor has its own session, and the sign-out removes it', async () => {
    const ana = createVisitor(app)
    const other = createVisitor(app)
    const me = async ({ http }: typeof ana) => (await http.get('/me' as never) as { data: unknown }).data

    await ana.http.post('/in' as never)

    expect(await me(ana)).toEqual({ id: 'ana' })
    expect(await me(other)).toEqual({ id: null })

    await ana.http.post('/out' as never)

    expect(await me(ana)).toEqual({ id: null })
  })

  test('a WebSocket has the session of the person, and keeps the order of the messages', async () => {
    const { http, socket } = createVisitor(app)

    await expect(socket('/chat')).rejects.toThrow('The app refused the WebSocket /chat with the status 401')

    await http.post('/in' as never)

    const chat = await socket('/chat?room=7')

    chat.send('one')
    chat.send(new Uint8Array([1, 2]))

    expect(await chat.next()).toBe('hi ana in 7')
    expect(await chat.next()).toBe('one')
    expect(await chat.next()).toEqual(new Uint8Array([1, 2]))

    // This one waits before the message arrives.
    const late = chat.next()

    chat.send('two')

    expect(await late).toBe('two')

    await chat.close()

    expect(chat.next()).rejects.toThrow('The WebSocket /chat is closed: 1000')

    // The function of the app can run a moment after the connection ended.
    for (let i = 0; i < 100 && !(globalThis as { isLeft?: boolean }).isLeft; i++) await Bun.sleep(5)

    expect((globalThis as { isLeft?: boolean }).isLeft).toBe(true)
  })

  test('the app closes a WebSocket, and "next" says why', async () => {
    const { http, socket } = createVisitor(app)

    await http.post('/in' as never)

    const chat = await socket('/chat')

    await chat.next()

    const waiting = chat.next()

    chat.send('leave')

    expect(waiting).rejects.toThrow('The WebSocket /chat is closed: 4001 full')

    await chat.close()
  })

  test('a WebSocket in Go, and an address without one', async () => {
    const { socket } = createVisitor(app)
    const echo = await socket('/echo')

    echo.send('hi')

    expect(await echo.next()).toBe('hi')

    await echo.close()

    expect(socket('/nothing')).rejects.toThrow('404')
  })

  test('an action that fails is a 500, and the terminal shows the reason', async () => {
    const log = spyOn(console, 'error').mockImplementation(() => {})
    const { http } = createVisitor(app)

    expect(await http.get('/broken' as never)).toMatchObject({ ok: false, status: 500 })
    expect(String(log.mock.calls[0]?.[1])).toContain('the reason')

    log.mockRestore()
  })
})

test('a static app has only the pages that it lists', async () => {
  const root = await makeApp({
    'tsugo.config.ts': configFile(),
    'app/views/index.tsx': 'export default () => <p>Home</p>',
    'app/views/posts/[id].tsx': `export const paths = () => [{ id: 'one' }]\n\nexport default () => <p>Post</p>`,
  })
  const app = await serve(root, {})
  const { get } = createVisitor(app)

  expect((await get('/posts/one')).status).toBe(200)
  expect((await get('/posts/two')).status).toBe(404)

  await app.close()
})

test('the address of the environment can be without a value', async () => {
  const root = await makeApp({ ...SERVER, 'tsugo.config.ts': configFile("output: 'server', pwa: false").replace("'https://shop.example.com'", "{ env: 'APP_URL' }"), 'content/start.md': '# Start' })
  const [local, other] = [await serve(root, {}), await serve(root, { APP_URL: 'https://shop.example.com' })]

  expect([local.site, other.site]).toEqual(['http://localhost:3000', 'https://shop.example.com'])
  expect(await (await createVisitor(other).get('/llms.txt')).text()).toContain('https://shop.example.com/start')

  await local.close()
  await other.close()
})

test('a setting without a value names .env.test', async () => {
  const root = await makeApp({ ...SERVER, 'tsugo.config.ts': configFile(`output: 'server', settings: { key: { env: 'KEY' } }`) })

  expect(serve(root, {})).rejects.toThrow('.env.test')
})

test('a plugin that does not start gives its error, and the deps stop', async () => {
  const plugin = `import { join } from 'node:path'

const feeds = { name: 'feeds', server: { folder: 'feeds', file: join(import.meta.dir, 'feeds.ts') } }`

  const root = await makeApp({
    ...SERVER,
    'feeds.ts': `export const answer = () => new Response()\n\nexport const start = async () => { throw new Error('no messenger') }`,
    'app/deps/store.ts': `export default { start: () => 41, stop: () => { Object.assign(globalThis, { isStopped: true }) } }`,
    'tsugo.config.ts': `${plugin}\n${configFile("output: 'server', pwa: false, plugins: [feeds]")}`,
  })

  await expect(serve(root, {})).rejects.toThrow('no messenger')

  expect((globalThis as { isStopped?: boolean }).isStopped).toBe(true)
})

describe('the starter', () => {
  const closing: Array<() => Promise<void>> = []

  afterEach(async () => {
    for (const close of closing.splice(0)) await close()
  })

  test('many test files get one app, a rerun gets a new one, and the end stops the deps', async () => {
    const root = await makeApp(SERVER)
    const starter = createStarter(root)

    closing.push(starter.close)

    const [first, second] = await Promise.all([findApp(starter.address), findApp(starter.address)])

    expect(first).toEqual(second)
    expect((await fetch(new URL('/', starter.address))).status).toBe(404)

    await starter.stop()

    expect(await Bun.file(join(root, 'stopped.txt')).text()).toBe('yes')

    const third = await findApp(starter.address)

    expect((await createVisitor(third).get('/')).status).toBe(200)
  })

  test('an app that does not compile gives its message', async () => {
    const starter = createStarter(await makeApp({ ...SERVER, 'app/views/index.tsx': `import '@/components/none'\n\nexport default () => null` }))

    closing.push(starter.close)

    expect(findApp(starter.address)).rejects.toThrow(/The app did not start:[^]*components\/none/)
  })

  test('a process that stops alone gives its code', async () => {
    const starter = createStarter(await makeApp({ ...SERVER, 'app/deps/store.ts': 'export default { start: () => process.exit(3) }' }))

    closing.push(starter.close)

    expect(findApp(starter.address)).rejects.toThrow('the code 3')
  })
})
