import { afterAll, expect, spyOn, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createPreview } from '@tsugo/core/adapters/preview'
import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'
import { loadConfig } from '@tsugo/core/config/load'
import { headersFile, headersFor } from '@tsugo/core/runtime/headers'

import { buildStatic, CONFIG, type Files, makeApp, page, read, removeApps, routesFile, SECRET, SERVER } from '@test/app'

afterAll(removeApps)

const HEADERS = `{
  '/admin/users': { 'x-place': 'users' },
  '/admin/*': { 'X-Place': 'admin', 'x-robots-tag': 'noindex' },
  '*': { 'x-place': 'all', 'strict-transport-security': 'max-age=1', 'x-frame-options': 'DENY' },
  '/a.txt': { 'cache-control': 'public, max-age=60' },
  '/pictures/*': { 'cache-control': 'public, max-age=60' },
}`

const withHeaders = (config: string, headers = HEADERS) => config.replace("name: 'Test'", `name: 'Test', headers: ${headers}`)

const files: Files = {
  'tsugo.config.ts': withHeaders(SERVER),
  'config/routes.ts': routesFile("post('/own', 'own')", "post('/fail', 'fail')"),
  'app/actions/own.ts': 'export default () => new Response("a", { headers: { "x-place": "action" } })',
  'app/actions/fail.ts': 'export default () => { throw new Error("hunter2") }',
  'app/views/index.tsx': page('home'),
  'app/views/broken.tsx': 'export default () => { throw new Error("hunter2") }',
  'app/views/admin/index.tsx': page('admin'),
  'app/views/admin/users.tsx': page('users'),
  'public/a.txt': 'a file',
}

/** Runs without the errors that this test wants. */
async function quiet<T>(run: () => Promise<T>) {
  const log = spyOn(console, 'error').mockImplementation(() => {})

  try {
    return { result: await run(), text: log.mock.calls.flat().join(' ') }
  } finally {
    log.mockRestore()
  }
}

async function serve(all: Files) {
  const root = await makeApp(all)
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })

  return { ...server, ask: (path: string, init?: RequestInit) => server.fetch(new Request(`https://example.com${path}`, init)) }
}

test('the more exact address wins, in any order', () => {
  const of = headersFor({ '/a/b': { X: '3' }, '/a/*': { x: '2', y: '2' }, '*': { x: '1', z: '1' }, '/a/b/*': { y: '4' } })

  expect(of('/')).toEqual({ x: '1', z: '1' })
  expect([of('/a'), of('/a/c')]).toEqual([{ x: '2', y: '2', z: '1' }, { x: '2', y: '2', z: '1' }])
  expect(of('/a/b')).toEqual({ x: '3', y: '4', z: '1' })
  expect(of('/ab')).toEqual({ x: '1', z: '1' })
})

test('each answer of a server has them: pages, files, 304, 404, 405 and 500', async () => {
  const { ask, stop } = await serve(files)
  const etag = (await ask('/')).headers.get('etag')!
  const place = async (path: string, init?: RequestInit) => (await ask(path, init)).headers.get('x-place')

  const { result: answers } = await quiet(() =>
    Promise.all([ask('/'), ask('/a.txt'), ask('/', { headers: { 'if-none-match': etag } }), ask('/nothing'), ask('/', { method: 'POST' }), ask('/broken'), ask('/fail', { method: 'POST' }), ask('/up')]),
  )

  expect(answers.map(({ status }) => status)).toEqual([200, 200, 304, 404, 405, 500, 500, 200])

  for (const { headers } of answers) {
    expect([headers.get('strict-transport-security'), headers.get('x-frame-options'), headers.get('x-content-type-options')]).toEqual(['max-age=1', 'DENY', 'nosniff'])
  }

  expect([await place('/admin'), await place('/admin/users'), await place('/admin/nothing'), await place('/%61dmin')]).toEqual(['admin', 'users', 'admin', 'admin'])
  expect(await place('/own', { method: 'POST' })).toBe('action')
  expect((await ask('/a.txt')).headers.get('cache-control')).toBe('public, max-age=60')
  expect((await ask('/pictures/nothing.png')).headers.get('cache-control')).toBe('private, no-cache')

  await stop()
})

test('the app has its own page for an error 500', async () => {
  const { ask, stop } = await serve({
    ...files,
    'app/views/_layout.tsx': 'export default ({ children }) => <html><body id="layout">{children}</body></html>',
    'app/views/_500.tsx': page('Something went wrong'),
  })

  const { result, text } = await quiet(async () => ({ page: await ask('/broken', { headers: { accept: 'text/html' } }), data: await ask('/fail', { method: 'POST', headers: { accept: 'application/json' } }) }))
  const html = await result.page.text()

  expect([result.page.status, result.data.status]).toEqual([500, 500])
  expect(html).toContain('<body id="layout"><p>Something went wrong</p>')
  expect(html).not.toContain('hunter2')
  expect(result.data.headers.get('content-type')).toContain('json')
  expect(text).toContain('hunter2')
  expect((await ask('/_tsugo/500')).status).toBe(404)

  await stop()
})

test('when the page for the error fails too, the simple page is the answer', async () => {
  const { ask, stop } = await serve({ ...files, 'app/views/_500.tsx': 'export default () => { throw new Error("second") }' })
  const { result, text } = await quiet(() => ask('/broken', { headers: { accept: 'text/html' } }))

  expect(result.status).toBe(500)
  expect(await result.text()).toContain('Try again in a moment')
  expect(text).toContain('hunter2')
  expect(text).toContain('second')

  await stop()
})

test('a browser that leaves is not an error in the log', async () => {
  const { ask, stop } = await serve({ ...files, 'app/actions/own.ts': 'export default async ({ request }) => { await Bun.sleep(20); request.signal.throwIfAborted() }' })
  const control = new AbortController()

  const { text } = await quiet(async () => {
    const answer = ask('/own', { method: 'POST', signal: control.signal })

    await Bun.sleep(5)

    control.abort()

    await answer.catch(() => {})
  })

  expect(text).toBe('')

  await stop()
})

test('dev has the same headers, those of a hook, and shows the 500 page at its own address', async () => {
  const root = await makeApp({ ...files, 'app/hooks/index.ts': 'export const after = [{ action: (_, response) => { response.headers.set("x-hook", "yes") } }]', 'app/views/_500.tsx': page('Something went wrong') })
  const dev = await createDev(root, () => {})
  const ask = (path: string) => dev.fetch(new Request(`http://localhost${path}`, { headers: { accept: 'text/html' } }))

  const home = await ask('/')
  const failed = await ask('/_tsugo/500')

  expect([home.headers.get('x-place'), home.headers.get('x-hook'), (await ask('/a.txt')).headers.get('x-place'), (await ask('/admin')).headers.get('x-place')]).toEqual(['all', 'yes', 'all', 'admin'])
  expect([failed.status, await failed.text()]).toEqual([500, expect.stringContaining('Something went wrong')])

  await dev.close()
})

test('a static site has them in _headers, and an exact value replaces the general one', async () => {
  const root = await makeApp({ 'tsugo.config.ts': withHeaders(CONFIG), 'app/views/index.tsx': page('home'), 'app/views/admin/index.tsx': page('admin'), 'app/views/admin/users.tsx': page('users'), 'public/a.txt': 'a file' })

  await buildStatic(root)

  expect(await read(root, 'out/_headers')).toContain('/admin/*\n  ! x-place\n  x-place: admin\n  x-robots-tag: noindex\n')

  const preview = await createPreview(root)
  const place = async (path: string) => (await preview(new Request(`http://localhost${path}`))).headers.get('x-place')

  expect(await Promise.all(['/', '/admin', '/admin/users', '/nothing', '/a.txt'].map(place))).toEqual(['all', 'admin', 'users', 'all', 'all'])
})

test('without "headers", the file is as before', () => {
  expect(headersFile({ 'x-a': '1' }, {}, '/_tsugo/')).toBe('/*\n  x-a: 1\n\n/_tsugo/*\n  cache-control: public, max-age=31536000, immutable\n')
})

const wrong: Array<[string, string, string]> = [
  ['an address without a slash', "{ 'admin': { a: 'b' } }", 'is not an address'],
  ['a star in the middle', "{ '/a/*/b': { a: 'b' } }", 'is not an address'],
  ['a name that is not valid', "{ '*': { 'a b': 'c' } }", 'is not the name of a header'],
  ['a value with two lines', "{ '*': { a: 'b\\nc' } }", 'one line'],
  ['a cookie', "{ '*': { 'Set-Cookie': 'a=b' } }", 'the same cookie'],
  ['a cache for all the pages', "{ '*': { 'Cache-Control': 'public' } }", 'more exact address'],
  ['two policies', "{ '*': { 'Content-Security-Policy': 'a' } }, csp: true", 'Keep only one'],
]

test.each(wrong)('the config stops: %s', async (_, headers, message) => {
  const root = await makeApp({ 'tsugo.config.ts': withHeaders(SERVER, headers) })

  await expect(loadConfig(root)).rejects.toThrow(message)
})

test('a static build stops when it cannot send them', async () => {
  const home = { 'app/views/index.tsx': page('home') }
  const own = await makeApp({ ...home, 'tsugo.config.ts': withHeaders(CONFIG), 'public/_headers': '/*\n  a: b\n' })
  const long = await makeApp({ ...home, 'tsugo.config.ts': withHeaders(CONFIG, "{ '*': { a: 'b'.repeat(2001) } }") })
  const failed = await makeApp({ ...home, 'app/views/_500.tsx': page('no') })

  await expect(buildStatic(own)).rejects.toThrow('public/_headers is yours')
  await expect(buildStatic(long)).rejects.toThrow('Cloudflare accepts 2000')
  await expect(buildStatic(failed)).rejects.toThrow('_500.tsx needs a server')
})
