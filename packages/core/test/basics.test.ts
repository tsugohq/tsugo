import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'

import { makeApp, page, removeApps, routesFile, SECRET, SERVER } from '@test/app'
import { compress, compressFiles } from '@tsugo/core/adapters/compress'
import { createServer, openServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

const TEXT = 'word '.repeat(1000)

type Files = Record<string, string>

async function inputOf(files: Files) {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, ...files })
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)

  return { root, input: { modules, manifest, assets, config } }
}

let server: Awaited<ReturnType<typeof createServer>>

beforeAll(async () => {
  const { root, input } = await inputOf({
    'public/large.txt': TEXT,
    'public/small.txt': 'word',
    'public/photo.png': TEXT,
    'app/views/index.tsx': `export default () => <p>{'${TEXT}'}</p>`,
    'app/views/visit.tsx': "export const load = ({ session }) => { session.set('seen', 1) }\nexport default () => <p>seen</p>",
    'app/actions/list.ts': `export default () => ({ text: '${TEXT}' })`,
    'app/actions/short.ts': "export default () => new Response('{}', { headers: { 'content-type': 'application/json', 'content-length': '2' } })",
    'app/actions/same.ts': `export default () => new Response('${TEXT}', { headers: { 'cache-control': 'no-transform' } })`,
    'app/actions/packed.ts': `export default () => new Response(Bun.gzipSync('${TEXT}'), { headers: { 'content-type': 'text/plain', 'content-encoding': 'gzip' } })`,
    'app/actions/events.ts': "export default () => new Response('data: 1\\n\\n', { headers: { 'content-type': 'text/event-stream' } })",
    'app/actions/parts.ts': `
      export default () => new Response(new ReadableStream({
        async start(controller) {
          controller.enqueue(new TextEncoder().encode('first'))
          await globalThis.tsugoNext
          controller.enqueue(new TextEncoder().encode('second'))
          controller.close()
        },
      }), { headers: { 'content-type': 'text/plain' } })
    `,
  })

  compressFiles(`${root}/public`)

  server = await createServer(input, root, { SESSION_SECRET: SECRET })
})

afterAll(async () => {
  await server.stop()

  removeApps()
})

const ask = (path: string, headers: Record<string, string> = {}, method = 'GET') => server.fetch(new Request(`https://example.com${path}`, { method, headers: { host: 'example.com', ...headers } }))

const ALL = { 'accept-encoding': 'gzip, deflate, br, zstd' }

const encodingOf = (response: Response) => response.headers.get('content-encoding')

describe('files', () => {
  test('have a compressed copy for each browser', async () => {
    const best = await ask('/large.txt', ALL)
    const other = await ask('/large.txt', { 'accept-encoding': 'gzip, br;q=0' })
    const plain = await ask('/large.txt')

    expect([best, other, plain].map(encodingOf)).toEqual(['br', 'gzip', null])
    expect([best, other, plain].map(({ headers }) => headers.get('vary'))).toEqual(Array(3).fill('accept-encoding'))
    expect(best.headers.get('content-type')).toStartWith('text/plain')
    expect(brotliDecompressSync(await best.arrayBuffer()).toString()).toBe(TEXT)
    expect(gunzipSync(await other.arrayBuffer()).toString()).toBe(TEXT)
    expect(await plain.text()).toBe(TEXT)
  })

  test('an image and a small text go as they are', async () => {
    expect(encodingOf(await ask('/photo.png', ALL))).toBeNull()
    expect(encodingOf(await ask('/small.txt', ALL))).toBeNull()
  })

  test('do not go two times to the same browser', async () => {
    const etag = (await ask('/large.txt')).headers.get('etag')!
    const again = await ask('/large.txt', { ...ALL, 'if-none-match': `"other", ${etag.slice(2)}` })

    expect(again.status).toBe(304)
    expect(await again.text()).toBe('')
    expect(again.headers.get('etag')).toBe(etag)
    expect((await ask('/large.txt', { 'if-none-match': '"other"' })).status).toBe(200)
  })
})

describe('pages and actions', () => {
  test.each(['/', '/list'])('%s is compressed', async path => {
    const response = await ask(path, ALL)
    const plain = await ask(path)

    expect(encodingOf(response)).toBe('gzip')
    expect(encodingOf(plain)).toBeNull()
    expect(plain.headers.get('vary')).toBe('accept-encoding')
    expect(gunzipSync(await response.arrayBuffer()).toString()).toBe(await plain.text())
  })

  test.each(['/short', '/same', '/events'])('%s stays as it is', async path => {
    expect(encodingOf(await ask(path, ALL))).toBeNull()
  })

  test('a small answer stays plain, and one that comes in parts is complete', async () => {
    const plain = (body: BodyInit) => new Response(body, { headers: { 'content-type': 'application/json' } })
    const sent = (body: BodyInit) => compress(new Request('https://a.com', { headers: ALL }), plain(body))
    const small = await sent('{"id":1}')

    expect([encodingOf(small), small.headers.get('vary'), await small.text()]).toEqual([null, 'accept-encoding', '{"id":1}'])
    expect(encodingOf(await sent('x'.repeat(1023)))).toBeNull()
    expect(encodingOf(await sent('x'.repeat(1024)))).toBe('gzip')

    const parts = ['a'.repeat(600), 'b'.repeat(600), 'c'.repeat(600)]
    const large = await sent(new ReadableStream({ start: stream => (parts.forEach(part => stream.enqueue(new TextEncoder().encode(part))), stream.close()) }))

    expect(gunzipSync(await large.arrayBuffer()).toString()).toBe(parts.join(''))

    const broken = await sent(new ReadableStream({ pull: () => Promise.reject(new Error('the disk is full')) }))

    await expect(broken.arrayBuffer()).rejects.toThrow()
  })

  test('an answer that is compressed already is not compressed again', async () => {
    expect(gunzipSync(await (await ask('/packed', ALL)).arrayBuffer()).toString()).toBe(TEXT)
  })

  test('each part of a stream goes at once', async () => {
    let next = () => {}

    ;(globalThis as Record<string, unknown>).tsugoNext = new Promise<void>(resolve => (next = resolve))

    const reader = (await ask('/parts', ALL)).body!.pipeThrough(new DecompressionStream('gzip')).pipeThrough(new TextDecoderStream()).getReader()

    expect((await reader.read()).value).toBe('first')

    next()

    expect((await reader.read()).value).toBe('second')
  })

  test('an equal page is a 304, and keeps the cookie of the session', async () => {
    const etag = (await ask('/')).headers.get('etag')!

    expect((await ask('/', { 'if-none-match': etag })).status).toBe(304)

    const visit = await ask('/visit')
    const again = await ask('/visit', { 'if-none-match': visit.headers.get('etag')! })

    expect(again.status).toBe(304)
    expect(again.headers.getSetCookie()).toHaveLength(1)
  })

  test('HEAD has no body', async () => {
    const response = await ask('/', ALL, 'HEAD')

    expect(response.status).toBe(200)
    expect(await response.text()).toBe('')
  })
})

describe('/up', () => {
  test('answers without a cookie', async () => {
    const response = await ask('/up')

    expect(await response.text()).toBe('ok')
    expect(response.headers.getSetCookie()).toEqual([])
  })

  test('an app can have its own', async () => {
    const { root, input } = await inputOf({ 'config/routes.ts': routesFile("get('/up', 'health')"), 'app/actions/health.ts': "export default () => ({ mine: true })", 'app/views/index.tsx': page('home') })
    const own = await createServer(input, root, { SESSION_SECRET: SECRET })

    expect(await (await own.fetch(new Request('https://example.com/up', { headers: { host: 'example.com' } }))).json()).toEqual({ mine: true })

    await own.stop()
  })

  test('is not in the log', async () => {
    const { root, input } = await inputOf({ 'app/views/index.tsx': page('home') })
    const lines: string[] = []
    const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line))

    try {
      const { url, close } = await openServer(input, root, { PORT: '0', HOST: 'localhost', SESSION_SECRET: SECRET })

      await fetch(`${url}up`)
      await fetch(url)
      await close()
    } finally {
      log.mockRestore()
    }

    expect(lines).toEqual([expect.stringContaining('GET / 200')])
  })
})
