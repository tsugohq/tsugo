import { afterAll, afterEach, expect, test } from 'bun:test'
import { rmSync } from 'node:fs'
import { join } from 'node:path'

import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { build } from '@tsugo/core/build/build'

import { CONFIG, exists, type Files, makeApp, page, removeApps, routesFile, SERVER, writeFiles } from '@test/app'

let close: () => void | Promise<void> = () => {}

afterEach(() => close())
afterAll(removeApps)

async function start(files: Files) {
  const root = await makeApp(files)
  const events: DevEvent[] = []
  const dev = await createDev(root, event => events.push(event))

  close = dev.close

  const get = async (path: string) => {
    const response = await dev.fetch(new Request(`http://localhost:3000${path}`))

    return { status: response.status, text: await response.text() }
  }

  /** Changes files and waits until the page has the text. */
  const change = async (files: Files, path: string, text: string) => {
    await writeFiles(root, files)

    return until(async () => (await get(path)).text.includes(text))
  }

  return { root, dev, events, get, change }
}

/** A busy computer can see a change some seconds later. */
async function until(check: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 1500; i++) {
    if (await check()) return true

    await Bun.sleep(10)
  }

  return false
}

test('a page, its CSS and a public file', async () => {
  const { root, get } = await start({
    'app/views/index.tsx': 'import "../a.css"\nexport default () => <p>one</p>',
    'app/a.css': 'p { color: red }',
    'public/b.txt': 'public',
  })

  const { text } = await get('/')
  const css = /href="([^"]+\.css)"/.exec(text)![1]!

  expect(text).toContain('<p>one</p>')
  expect(text).toContain('<head><script src="/_tsugo/hot.js">')
  expect((await get('/_tsugo/hot.js')).text).toContain('/_tsugo/events')
  expect((await get(css)).text).toContain('red')
  expect((await get('/b.txt')).text).toBe('public')
  expect((await get('/%2e%2e%2ftsugo.config.ts')).status).toBe(404)
  expect(await exists(root, 'out/index.html')).toBe(false)
})

test('a build does not break the pages of dev', async () => {
  const { root, get } = await start({ 'app/views/index.tsx': 'import "../a.css"\nexport default () => <p>one</p>', 'app/a.css': 'p { color: red }' })
  const css = /href="([^"]+\.css)"/.exec((await get('/')).text)![1]!

  await build(root)

  expect(await get(css)).toEqual({ status: 200, text: expect.stringContaining('red') })
})

test('a slash at the end goes to the page', async () => {
  const { dev } = await start({ 'app/views/index.tsx': page('home'), 'app/views/docs.tsx': page('docs') })
  const ask = (path: string) => dev.fetch(new Request(`http://localhost:3000${path}`))
  const answer = await ask('/docs/?a=1')

  expect([answer.status, answer.headers.get('location')]).toEqual([307, '/docs?a=1'])
  expect((await ask('/nothing/')).status).toBe(404)
  expect((await ask('//docs/')).status).toBe(404)
})

test('changes in a page, a component, a new page and the config', async () => {
  const { change, root, get } = await start({
    'app/views/index.tsx': 'import { text } from "../text"\nexport const load = ({ settings }) => settings\nexport default ({ a }) => <p>{text}{a}</p>',
    'app/text.ts': 'export const text = "one"',
  })

  expect(await change({ 'app/text.ts': 'export const text = "two"' }, '/', 'two')).toBe(true)
  expect(await change({ 'app/views/new.tsx': page('new page') }, '/new', 'new page')).toBe(true)
  expect(await change({ 'tsugo.config.ts': CONFIG.replace('})', ', settings: { a: "from config" } })') }, '/', 'from config')).toBe(true)

  rmSync(join(root, 'app/views/new.tsx'))

  expect(await until(async () => (await get('/new')).status === 404)).toBe(true)
})

test('an error shows in the page, and goes away after the correction', async () => {
  const { change, get, events } = await start({ 'app/views/index.tsx': page('good') })

  expect(await change({ 'app/views/index.tsx': 'export default () => <p>' }, '/', 'does not compile')).toBe(true)
  expect((await get('/')).status).toBe(500)
  expect((await get('/')).text).toStartWith('<!doctype html><script src="/_tsugo/hot.js">')
  expect(events.at(-1)!.error).toBeDefined()
  expect(await change({ 'app/views/index.tsx': page('good again') }, '/', 'good again')).toBe(true)
  expect((await get('/')).status).toBe(200)
})

test('an error in load is escaped', async () => {
  const { get } = await start({ 'app/views/index.tsx': 'export const load = () => { throw new Error("<script>bad") }\nexport default () => null' })
  const { status, text } = await get('/')

  expect(status).toBe(500)
  expect(text).toContain('&lt;script&gt;bad')
})

test('the app can start with an error', async () => {
  const { get, change } = await start({})

  expect((await get('/')).text).toContain('There is no page')
  expect(await change({ 'app/views/index.tsx': page('first') }, '/', 'first')).toBe(true)
})

test('a page that paths() does not list is a 404, as in the build', async () => {
  const { get } = await start({
    'app/views/[id].tsx': 'export const paths = () => [{ id: "olá" }]\nexport const load = ({ params }) => params\nexport default ({ id }) => <p>{id}</p>',
  })

  expect((await get('/ol%C3%A1')).text).toContain('<p>olá</p>')
  expect((await get('/other')).status).toBe(404)
  expect((await get('/%')).status).toBe(404)
})

test('the browser gets a message after a change', async () => {
  const { root, dev } = await start({ 'app/views/index.tsx': page('one') })
  const reader = (await dev.fetch(new Request('http://localhost/_tsugo/events'))).body!.getReader()

  await reader.read()
  // The first message can be about the new folders of this test.
  let message = ''

  for (let i = 0; i < 5 && message !== 'data: change\n\n'; i++) {
    await writeFiles(root, { 'app/views/index.tsx': page(`version ${i}`) })

    message = String((await reader.read()).value)
  }

  expect(message).toBe('data: change\n\n')

  await writeFiles(root, { 'tsugo.config.ts': CONFIG.replace("'Test'", "'Other'") })

  expect(String((await reader.read()).value)).toBe('data: reload\n\n')
})

test('each module of an island has its own file, and only the changed ones get a new name', async () => {
  const island = 'import { useState } from "react"\nimport { Text } from "./text"\nimport "./a.css"\nexport default function A() { useState(1); return <Text /> }'

  const { get, change } = await start({
    'app/views/index.tsx': 'import A from "../a.client"\nimport B from "../b.client"\nexport default () => <><A /><B /></>',
    'app/a.client.tsx': island,
    'app/b.client.tsx': island,
    'app/a.css': 'p { color: red }',
    'app/text.tsx': 'import { other } from "./other"\nexport const Text = () => <p>{other}</p>',
    'app/other.ts': 'import { Text } from "./text"\nexport const other = "one"\nexport const self = () => Text',
  })

  /** All the scripts of the page, with the ones that they import. */
  const scripts = async () => {
    const found = new Map<string, string>()
    const queue = [...(await get('/')).text.matchAll(/type="module" src="([^"]+)"/g)].map(match => match[1]!)

    for (const name of queue) {
      if (found.has(name)) continue

      const { text } = await get(name)

      found.set(name, text)
      queue.push(...[...text.matchAll(/"(\/_tsugo\/[^"]+\.js)"/g)].map(match => match[1]!))
    }

    return found
  }

  const before = await scripts()

  for (const text of before.values()) expect(text).not.toMatch(/^var ([\w$]+) = \1;$/m)

  expect(await change({ 'app/a.client.tsx': island.replace('<Text />', '<b>new <Text /></b>') }, '/', 'new ')).toBe(true)

  const after = await scripts()
  const changed = [...after].filter(([name]) => !before.has(name)).map(([, text]) => text)

  expect(changed).toHaveLength(2)
  expect(changed.some(text => text.includes('new '))).toBe(true)
}, 20000)

test('only localhost can use the server', async () => {
  const { dev } = await start({ 'app/views/index.tsx': page('one') })

  expect((await dev.fetch(new Request('http://evil.example/'))).status).toBe(403)
  expect((await dev.fetch(new Request('http://127.0.0.1:3000/'))).status).toBe(200)
})

test('an app with a server: actions, session, deps, and a new version after a change', async () => {
  const log: string[] = ((globalThis as Record<string, unknown>).devLog = [])

  const { dev, change, root } = await start({
    'tsugo.config.ts': SERVER,
    'app/deps/db.ts': 'export default { start: () => { devLog.push("start"); return 1 }, stop: () => { devLog.push("stop") } }',
    'config/initializers/a.ts': 'export default ({ db }) => { devLog.push("start " + db); return () => { devLog.push("stop " + db) } }',
    'config/routes.ts': routesFile("post('/in', 'in')"),
    'app/actions/in.ts': 'export default ({ session }) => { session.set("id", "ana"); return { ok: true } }',
    'app/views/index.tsx': 'export const load = ({ session, db }) => ({ id: session.get("id"), db })\nexport default ({ id, db }) => <p>one {id} {db}</p>',
  })

  const response = await dev.fetch(new Request('http://localhost/in', { method: 'POST' }))
  const cookie = response.headers.getSetCookie()[0]!

  expect(cookie).toStartWith('session=')
  expect(cookie).not.toContain('Secure')
  expect(await change({ 'app/views/index.tsx': 'export const load = ({ session }) => ({ id: session.get("id") })\nexport default ({ id }) => <p>two {id}</p>' }, '/', 'two')).toBe(true)

  // The session continues, also in a new process with the same .tsugo/ folder.
  await close()

  const again = await createDev(root, () => {})

  close = () => {}

  expect(await (await again.fetch(new Request('http://localhost/', { headers: { cookie: cookie.split(';')[0]! } }))).text()).toContain('two <!-- -->ana')

  // There can be more builds than changes, but never two versions of a dep or of an initializer at the same time.
  await again.close()

  expect(log.length).toBeGreaterThanOrEqual(12)
  expect(log).toEqual(log.map((_, i) => ['start', 'start 1', 'stop 1', 'stop'][i % 4]!))
})

test('gives each hint one time, until the next change', async () => {
  const raw = 'export default ({ month }) => ({ month })'
  const { dev, events, change } = await start({ 'tsugo.config.ts': SERVER, 'config/routes.ts': routesFile("post('/raw', 'raw')", "post('/good', 'good')"), 'app/views/index.tsx': page('one'), 'app/actions/raw.ts': raw, 'app/actions/good.ts': 'export default ({ request }) => request.json()' })

  const post = (path: string, body?: string) => dev.fetch(new Request(`http://localhost:3000${path}`, { method: 'POST', body, headers: { 'content-type': 'application/json' } }))
  const hints = () => events.flatMap(({ hint }) => hint ?? [])

  expect(await (await post('/good', '{"month":1}')).json()).toEqual({ month: 1 })
  expect(hints()).toEqual([])

  await post('/raw')

  expect(hints()).toEqual(['POST /raw asks for "month", and no hook gave it. If the browser sends it, it is in the input: input.month'])

  await post('/raw', '{"month":1}')
  await post('/raw', '{"month":1}')

  expect(hints()).toHaveLength(2)
  expect(hints()[1]).toContain('received data, and did not read it')

  await change({ 'app/views/index.tsx': page('two') }, '/', 'two')
  await post('/raw')

  expect(hints()).toHaveLength(3)
})

test('tells when an answer has the settings or the session', async () => {
  const { dev, events } = await start({
    'tsugo.config.ts': SERVER,
    'app/views/index.tsx': page('one'),
    'app/actions/all.ts': 'export default ctx => ctx',
    'app/actions/inside.ts': 'export default ctx => ({ total: 1, list: [{ ctx }] })',
    'app/actions/copy.ts': 'export default ctx => ({ ...ctx })',
    'app/actions/settings.ts': 'export default ({ settings }) => ({ settings })',
    'app/actions/good.ts': 'export default ({ url, session, settings }) => ({ url, user: session.get("user") ?? null, count: Object.keys(settings).length })',
    'app/actions/empty.ts': 'export default () => {}',
  })

  const hintsOf = async (path: string) => {
    const before = events.length
    const { status } = await dev.fetch(new Request(`http://localhost:3000${path}`))

    expect(status).toBe(path === '/empty' ? 204 : 200)

    return events.slice(before).flatMap(({ hint }) => hint ?? [])
  }

  const text = (path: string, names: string) => [`GET ${path} sends the ${names} of its context to the browser. In app/actions${path}.ts, return only the data that the page needs, and not the context.`]

  for (const path of ['/all', '/inside', '/copy']) expect(await hintsOf(path)).toEqual(text(path, 'settings and the session'))

  expect(await hintsOf('/settings')).toEqual(text('/settings', 'settings'))
  expect(await hintsOf('/good')).toEqual([])
  expect(await hintsOf('/empty')).toEqual([])
})

test('tells the line that an action needs, and reads config/routes.ts again', async () => {
  const { dev, events, change, root } = await start({ 'tsugo.config.ts': SERVER, 'app/views/index.tsx': page('one'), 'app/actions/send.ts': 'export default ({ request }) => request.method' })

  const ask = (init: RequestInit) => dev.fetch(new Request('http://localhost:3000/send', init))
  const hints = () => events.flatMap(({ hint }) => hint ?? [])

  expect((await ask({ method: 'POST' })).status).toBe(405)
  expect((await ask({ method: 'OPTIONS' })).status).toBe(405)
  expect((await ask({ headers: { 'sec-fetch-site': 'cross-site' } })).status).toBe(403)

  expect(hints()).toHaveLength(2)
  expect(hints()[0]).toContain("The action is GET, because no line in config/routes.ts names it. For POST, write:")
  expect(hints()[0]).toContain("export default routes(({ post }) => {\n    post('/send', 'send')\n  })")
  expect(hints()[1]).toContain("get('/send', 'send')")

  // The folder config/ is new.
  await change({ 'config/routes.ts': routesFile("post('/send', 'send')"), 'app/views/index.tsx': page('two') }, '/', 'two')

  for (let i = 0; i < 200 && (await ask({ method: 'POST' })).status !== 200; i++) await Bun.sleep(20)

  expect(await (await ask({ method: 'POST' })).json()).toBe('POST')

  await writeFiles(root, { 'config/routes.ts': routesFile("put('/send', 'send')") })

  for (let i = 0; i < 200 && (await ask({ method: 'PUT' })).status !== 200; i++) await Bun.sleep(20)

  expect((await ask({ method: 'POST' })).status).toBe(405)
})
