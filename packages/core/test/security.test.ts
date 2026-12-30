import { afterAll, expect, spyOn, test } from 'bun:test'
import { connect } from 'node:net'

import { openPort } from '@tsugo/core/adapters/port'
import { openServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { readBody } from '@tsugo/core/runtime/input'
import { forVisit } from '@tsugo/core/runtime/visit'

import { type Files, makeApp, page, removeApps, routesFile, SECRET, SERVER } from '@test/app'
import { local } from '@test/local'

afterAll(removeApps)

async function open(files: Files) {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, config, assets }, root, { SESSION_SECRET: SECRET, PORT: '0', HOST: '127.0.0.1' })

  return { url, close, ask: (path: string, init?: RequestInit) => fetch(new URL(path, url), { redirect: 'manual', ...init }) }
}

const quiet = () => [spyOn(console, 'log').mockImplementation(() => {}), spyOn(console, 'error').mockImplementation(() => {})] as const

local('a form with very many names does not stop the server', async () => {
  const names = Array.from({ length: 160_000 }, (_, i) => i)
  const start = performance.now()
  const body = await readBody(new Request('https://example.com', { method: 'POST', body: new URLSearchParams(names.map(i => [String(i), ''])) }))

  expect(Object.keys((body as { value: object }).value)).toHaveLength(160_000)

  // It was 7 seconds with this number of names, and 30 with two times more.
  expect(performance.now() - start).toBeLessThan(2000)
})

test('a script does not open a redirect that has code', () => {
  const visit = (to: string, headers: Record<string, string> = {}) => forVisit(new Request('https://example.com/a', { headers: { 'x-tsugo-visit': 'page', ...headers } }), new Response(null, { status: 302, headers: { location: to } }), 'https://example.com')

  for (const to of ['javascript:alert(1)', 'JavaScript:alert(1)', ' java\tscript:alert(1)']) {
    expect([visit(to).status, visit(to).headers.get('x-tsugo-go')]).toEqual([302, null])
  }

  expect(visit('https://other.com/a').headers.get('x-tsugo-go')).toBe('https://other.com/a')
  expect(visit('shop-app://open').headers.get('x-tsugo-go')).toBe('shop-app://open')

  // A page in a sandbox has this origin.
  expect(visit('https://other.com/a', { origin: 'null' }).headers.get('x-tsugo-go')).toBe('https://other.com/a')
  expect(visit('/b', { origin: 'null' }).status).toBe(302)
})

test.each(['before', 'around'])('a page of content/ with a %s hook is not in the files that everybody can read', async hook => {
  const root = await makeApp({
    'tsugo.config.ts': SERVER.replace("output: 'server'", "output: 'server', plugins: [{ name: 'all', files: ({ content }) => ({ 'all.json': JSON.stringify(content) }) }]"),
    'content/docs/open.md': '---\ntitle: Open\n---\n\nFor all.',
    'content/docs/internal/keys.md': '---\ntitle: Keys\ndescription: Private\n---\n\nThe password.',
    'app/hooks/docs/internal.ts': `export const ${hook} = [{ action: (_: unknown, next?: () => Promise<Response>) => next?.() ?? new Response(null, { status: 401 }) }]`,
  })

  const { extras, guarded } = await prepare(root)

  expect(guarded).toEqual(['/docs/internal/keys'])
  expect(extras['llms.txt']).toContain('Open')
  expect(extras['llms.txt']).not.toContain('Keys')
  expect(extras['all.json']).toContain('For all.')
  expect(extras['all.json']).not.toContain('password')
})

test('an answer with a cookie never goes to a cache for all the people', async () => {
  const { ask, close } = await open({
    'tsugo.config.ts': SERVER.replace('})', ", headers: { '/shop/*': { 'cache-control': 'public, max-age=3600' }, '/admin/*': { 'x-frame-options': 'DENY' } } })"),
    'app/actions/shop/set.ts': 'export default ({ cookies }) => { cookies.set("a", "b"); return 1 }',
    'app/actions/shop/own.ts': 'export default ({ cookies, response }) => { cookies.set("a", "b"); response.headers.set("cache-control", "no-store"); return 1 }',
    'app/actions/shop/plain.ts': 'export default () => 1',
    'app/views/admin/[id].tsx': page('admin'),
  })

  const [log, error] = quiet()

  try {
    const cacheOf = async (path: string) => (await ask(path)).headers.get('cache-control')

    expect([await cacheOf('/shop/plain'), await cacheOf('/shop/set'), await cacheOf('/shop/own')]).toEqual(['public, max-age=3600', 'private, no-cache', 'no-store'])

    // An address with an encoding that is not valid still has the headers of its folder.
    expect((await ask('/admin/%ff')).headers.get('x-frame-options')).toBe('DENY')
  } finally {
    log.mockRestore()
    error.mockRestore()

    await close()
  }
})

test('an answer that nobody reads ends, also for HEAD, a 304 and an "after" hook', async () => {
  const all = globalThis as unknown as { ended: string[] }

  all.ended = []

  const stream = (name: string) => `new ReadableStream({ start(c) { c.enqueue(new Uint8Array(10)) }, cancel() { globalThis.ended.push('${name}') } })`

  const { ask, close } = await open({
    'app/actions/head.ts': `export default () => new Response(${stream('head')}, { headers: { 'x-a': '1' } })`,
    'app/actions/known.ts': `export default () => new Response(${stream('known')}, { headers: { etag: '"1"' } })`,
    'app/actions/after.ts': `export default () => new Response(${stream('after')})\nexport const after = [{ action: () => new Response('other') }]`,
    'app/actions/same.ts': `export default () => new Response('text')\nexport const after = [{ action: (_: unknown, response: Response) => new Response(response.body, { status: 202 }) }]`,
    'app/actions/copy.ts': `export default () => new Response('text')\nexport const after = [{ action: (_: unknown, response: Response) => new Response(response.clone().body, { status: 202 }) }]`,
    'app/actions/away.ts': `export default () => new Response(${stream('away')}, { status: 302, headers: { 'location': 'https://other.com', 'x-tsugo-go': 'https://evil.com' } })`,
    'app/actions/false.ts': "export default () => new Response('text', { headers: { 'x-tsugo-go': 'https://evil.com' } })",
  })

  const [log, error] = quiet()

  try {
    const head = await ask('/head', { method: 'HEAD' })

    expect([head.status, head.headers.get('x-a'), await head.text()]).toEqual([200, '1', ''])
    expect((await ask('/known', { headers: { 'if-none-match': '"1"' } })).status).toBe(304)
    expect(await (await ask('/after')).text()).toBe('other')
    expect((await ask('/away', { headers: { 'x-tsugo-visit': 'page' } })).headers.get('x-tsugo-go')).toBe('https://other.com/')
    expect(all.ended).toEqual(['head', 'known', 'after', 'away'])

    for (const path of ['/same', '/copy']) expect(await (await ask(path)).text()).toBe('text')

    expect((await ask('/false', { headers: { 'x-tsugo-visit': 'page' } })).headers.has('x-tsugo-go')).toBe(false)
    expect((await ask('/none', { method: 'HEAD', headers: { accept: 'text/html' } })).status).toBe(404)
  } finally {
    log.mockRestore()
    error.mockRestore()

    await close()
  }
})

test('no page of Bun with code goes to the browser', async () => {
  const { url, ask, close } = await open({ 'config/routes.ts': routesFile("get('/a', 'a')"), 'app/actions/a.ts': 'export default () => 1' })
  const [log, error] = quiet()

  const raw = (text: string) =>
    new Promise<string>(resolve => {
      const socket = connect(Number(new URL(url).port), '127.0.0.1', () => socket.write(text))
      let answer = ''

      socket.on('data', part => (answer += part))
      socket.on('close', () => resolve(answer))
    })

  const broken = openPort({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, socketFor: () => undefined, fetch: () => { throw new Error('SECRET') } })

  try {
    expect((await raw('GET /a HTTP/1.1\r\nHost: a b\r\nConnection: close\r\n\r\n')).split('\r\n')[0]).toContain('400')
    expect(await raw('GET /a HTTP/1.0\r\n\r\n')).not.toContain('<html')
    expect((await ask('/a/', { headers: { origin: 'null', 'x-tsugo-visit': 'page' } })).status).toBeLessThan(400)

    const response = await fetch(broken.url)

    expect([response.status, await response.text()]).toEqual([500, 'Something went wrong'])
    expect(error).toHaveBeenCalledTimes(1)
  } finally {
    log.mockRestore()
    error.mockRestore()
    broken.stop(true)

    await close()
  }
})

test('/up answers with a host that is not valid, and the other addresses do not', async () => {
  const asked: string[] = []

  const server = openPort({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, socketFor: () => undefined, fetch: request => {
    asked.push(`${request.method} ${new URL(request.url).pathname}`)

    return new Response('ok')
  } })

  const statusOf = async (path: string, host: string, method = 'GET') => (await fetch(`http://127.0.0.1:${server.port}${path}`, { method, headers: { host } })).status

  for (const host of ['web.5185:3000', 'a b']) {
    expect(await statusOf('/up', host)).toBe(200)
    expect(await statusOf('/up?a=1', host, 'HEAD')).toBe(200)
    expect(await statusOf('/up', host, 'POST')).toBe(400)
    expect(await statusOf('/upper', host)).toBe(400)
    expect(await statusOf('/', host)).toBe(400)
  }

  expect(asked).toEqual(['GET /up', 'HEAD /up', 'GET /up', 'HEAD /up'])

  await server.stop(true)
})
