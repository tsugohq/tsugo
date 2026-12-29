import { afterAll, beforeEach, expect, test } from 'bun:test'

import { createHttp } from '@tsugo/core/runtime/http'
import type { AnyOptions, Failure, Result } from '@tsugo/core/runtime/http_types'
import { readSse, type SseEvent } from '@tsugo/core/runtime/sse'
import { z } from 'zod'

type Send = (url: string | URL, options?: AnyOptions) => Promise<Result<unknown>>

/** Without a build there are no addresses of actions, so the tests use the simple type. */
const http = createHttp(async () => Response.json({ from: 'app' })) as unknown as Record<'get' | 'post' | 'head', Send>

let requests: Request[] = []
let failures = 0
let onLeave = () => {}

const pack = (text: string) => Bun.gzipSync(text)

const answers: Record<string, (request: Request) => Response | Promise<Response>> = {
  '/json': () => Response.json({ total: 5 }),
  '/problem': () => new Response('{"a":1}', { headers: { 'content-type': 'application/problem+json; charset=utf-8' } }),
  '/broken': () => new Response('{"a":', { headers: { 'content-type': 'application/json' } }),
  '/text': () => new Response('hello'),
  '/empty': () => new Response(null, { status: 204 }),
  '/gzip': () => new Response(pack('{"total":6}'), { headers: { 'content-encoding': 'gzip', 'content-type': 'application/json' } }),
  '/refused': () => Response.json({ code: 'no_money', errors: [{ code: 1 }] }, { status: 402, headers: { 'x-id': '9' } }),
  '/away': () => Response.redirect(`${site}json`),
  '/never': () => new Promise(() => {}),
  '/half': () => new Response(new ReadableStream({ start: stream => stream.enqueue(new TextEncoder().encode('{"a"')) })),
  '/unpack': async request => new Response(Bun.gunzipSync(new Uint8Array(await request.arrayBuffer())), { headers: { 'x-type': request.headers.get('content-type') ?? '', 'x-length': request.headers.get('content-length') ?? '' } }),
  '/echo': async request => new Response(await request.text(), { headers: { 'x-type': request.headers.get('content-type') ?? '' } }),
  '/busy': () => (failures-- > 0 ? new Response('wait', { status: 503, headers: { 'retry-after': '0.01' } }) : Response.json('done')),
  '/events': request => new Response(new ReadableStream({
    async start(stream) {
      request.signal.addEventListener('abort', () => onLeave())
      stream.enqueue(new TextEncoder().encode('data: 1\n\n'))
      await Bun.sleep(60)
      stream.enqueue(new TextEncoder().encode('data: 2\n\n'))
    },
  }), { headers: { 'content-type': 'text/event-stream' } }),
}

const server = Bun.serve({
  port: 0,

  fetch(request) {
    requests.push(request)

    return answers[new URL(request.url).pathname]!(request)
  },
})

const site = server.url.href

beforeEach(() => {
  requests = []
})

afterAll(() => server.stop(true))

const failed = (result: Result<unknown>) => result as Failure

test('an address with "/" is an action of the app, and the others are other servers', async () => {
  expect(await http.get('/json')).toMatchObject({ ok: true, data: { from: 'app' } })
  expect(await http.get(`${site}json`)).toMatchObject({ ok: true, status: 200, data: { total: 5 } })
  expect(await http.get(new URL('json', site))).toMatchObject({ data: { total: 5 } })
})

test.each(['//other.com', '/\\other.com', 'orders', 'file:///etc/passwd', 'ftp://a.com', ''])('the address %j is a mistake', async address => {
  await expect(http.get(address)).rejects.toThrow('is not an address')
})

test('reads JSON, text and compressed answers', async () => {
  const dataOf = async (path: string, options?: AnyOptions) => (await http.get(site + path, options)).data

  expect(await dataOf('problem')).toEqual({ a: 1 })
  expect(await dataOf('broken')).toBe('{"a":')
  expect(await dataOf('text')).toBe('hello')
  expect(await dataOf('empty')).toBeUndefined()
  expect(await dataOf('gzip')).toEqual({ total: 6 })
  expect(await dataOf('json', { as: 'text' })).toBe('{"total":5}')
  expect(await (await dataOf('text', { as: 'blob' }) as Blob).text()).toBe('hello')
  expect(await (await dataOf('text', { as: 'response' }) as Response).text()).toBe('hello')
  expect(await http.head(`${site}json`)).toMatchObject({ ok: true, status: 200, data: undefined })
})

test('keeps the query of the address, and accepts URLSearchParams', async () => {
  await http.get(`${site}json?a=1#part`, { query: { b: [2, 3] } })
  await http.get(`${site}json`, { query: new URLSearchParams('c=4') })

  expect(requests.map(({ url }) => new URL(url).search)).toEqual(['?a=1&b=2&b=3', '?c=4'])
})

test('a failure has what the server answered', async () => {
  const result = failed(await http.get(`${site}refused`))

  expect(result).toMatchObject({ ok: false, status: 402, reason: 'status', errors: {}, data: { code: 'no_money' } })
  expect(result.headers.get('x-id')).toBe('9')
  expect(await (failed(await http.get(`${site}refused`, { as: 'response' })).data as Response).json()).toHaveProperty('code')
})

test('"schema" gives the checked value, or the reason', async () => {
  expect((await http.get(`${site}json`, { schema: z.object({ total: z.number().transform(String) }) })).data).toEqual({ total: '5' })

  expect(await http.get(`${site}json`, { schema: z.object({ total: z.string() }) })).toMatchObject({ ok: false, status: 200, reason: 'schema', errors: { total: [expect.any(String)] }, data: { total: 5 } })
})

test('sends each kind of body', async () => {
  const send = async (body: unknown, headers?: HeadersInit) => {
    const { data, headers: got } = await http.post(`${site}echo`, { body, headers, as: 'text' })

    return [data, got.get('x-type')]
  }

  expect(await send({ a: 1 })).toEqual(['{"a":1}', 'application/json'])
  expect(await send([1])).toEqual(['[1]', 'application/json'])
  expect(await send('<a/>', { 'content-type': 'text/xml' })).toEqual(['<a/>', 'text/xml'])
  expect(await send(new URLSearchParams({ a: '1' }))).toEqual(['a=1', expect.stringContaining('application/x-www-form-urlencoded')])
  expect(await send(new Uint8Array([104, 105]))).toEqual(['hi', ''])
  expect(await send(new Blob(['file'], { type: 'image/png' }))).toEqual(['file', 'image/png'])
  expect(await send(new Response('stream').body)).toEqual(['stream', ''])
})

test('an object with a file goes as a form', async () => {
  const photo = new File(['photo'], 'a.png', { type: 'image/png' })

  const send = async (body: unknown, compress?: 'gzip') => {
    const { data, headers } = await http.post(`${site}${compress ? 'unpack' : 'echo'}`, { body, compress, as: 'text' })

    return new Response(data as string, { headers: { 'content-type': headers.get('x-type')! } }).formData()
  }

  const form = await send({ title: 'a', size: 2, on: true, at: new Date(0), photo, more: [photo, photo], none: null, missing: undefined })

  expect([...form.keys()]).toEqual(['title', 'size', 'on', 'at', 'photo', 'more', 'more'])
  expect(['title', 'size', 'on', 'at'].map(name => form.get(name))).toEqual(['a', '2', 'true', '1970-01-01T00:00:00.000Z'])
  expect(form.get('photo')).toMatchObject({ name: 'a.png', type: 'image/png', size: 5 })
  expect((await send({ photo }, 'gzip')).get('photo')).toMatchObject({ name: 'a.png', size: 5 })
  expect(http.post(`${site}echo`, { body: { photo, place: { x: 1 } } })).rejects.toThrow('"place" is an object')
})

test('"compress" sends less, and keeps the type', async () => {
  const { data, headers } = await http.post(`${site}unpack`, { body: { text: 'a'.repeat(1000) }, compress: 'gzip', as: 'text' })

  expect(data).toBe(JSON.stringify({ text: 'a'.repeat(1000) }))
  expect(headers.get('x-type')).toBe('application/json')
  expect(Number(headers.get('x-length'))).toBeWithin(1, 100)
  expect((await http.post(`${site}unpack`, { body: new Response('stream').body, compress: 'gzip', as: 'text' })).data).toBe('stream')
  expect((await http.post(`${site}unpack`, { body: new URLSearchParams('a=1'), compress: 'gzip', as: 'text' })).headers.get('x-type')).toStartWith('application/x-www-form')
})

test('other options go to fetch', async () => {
  expect(await http.get(`${site}away`)).toMatchObject({ ok: true, data: { total: 5 } })
  expect(await http.get(`${site}away`, { init: { redirect: 'manual' } })).toMatchObject({ ok: false, status: 302 })
})

test('the reason says why no answer came', async () => {
  const stop = new AbortController()

  setTimeout(() => stop.abort(), 20)

  expect(await http.get('http://127.0.0.1:1')).toMatchObject({ ok: false, status: 0, reason: 'network' })
  expect(await http.get(`${site}never`, { timeout: 20 })).toMatchObject({ status: 0, reason: 'timeout' })
  expect(await http.get(`${site}half`, { timeout: 20 })).toMatchObject({ status: 0, reason: 'timeout' })
  expect(await http.get(`${site}never`, { signal: stop.signal })).toMatchObject({ status: 0, reason: 'aborted' })
  expect(await http.get(`${site}never`, { signal: stop.signal, retry: 3 })).toMatchObject({ reason: 'aborted' })
})

test('"retry" tries again only when it can help', async () => {
  failures = 2

  expect(await http.get(`${site}busy`, { retry: 2 })).toMatchObject({ ok: true, data: 'done' })
  expect(requests).toHaveLength(3)

  failures = 9

  expect(await http.get(`${site}busy`, { retry: 1 })).toMatchObject({ ok: false, status: 503, data: 'wait' })
  expect(requests).toHaveLength(5)

  await http.get(`${site}refused`, { retry: 3 })

  expect(requests).toHaveLength(6)

  // Without "retry-after" the first wait is 0.3 s, and a stop ends it.
  const stop = new AbortController()

  setTimeout(() => stop.abort(), 50)

  expect(await http.get('http://127.0.0.1:1', { retry: 5, signal: stop.signal })).toMatchObject({ reason: 'aborted' })
  await expect(http.post(`${site}echo`, { body: new Response('a').body, retry: 1 })).rejects.toThrow('goes only one time')
})

test('events come one by one, the time limit is only for the start, and the end of the loop closes the connection', async () => {
  const left = new Promise<void>(done => {
    onLeave = done
  })

  const { data } = await http.get(`${site}events`, { as: 'sse', timeout: 40 })
  const seen: string[] = []

  for await (const { data: text } of data as AsyncIterable<SseEvent>) {
    seen.push(text)

    if (text === '2') break
  }

  expect(seen).toEqual(['1', '2'])
  expect(requests[0]!.headers.get('accept')).toBe('text/event-stream')

  await left
})

test('"streaming" gives the bytes, also in a browser that has no "for await" for a stream', async () => {
  const read = async () => {
    const { data } = await http.get(`${site}text`, { as: 'streaming' })

    return new TextDecoder().decode(Buffer.concat(await Array.fromAsync(data as ReadableStream<Uint8Array>)))
  }

  expect(await read()).toBe('hello')

  const { prototype } = ReadableStream
  const names = [Symbol.asyncIterator, 'values'] as const
  const kept = names.map(name => Object.getOwnPropertyDescriptor(prototype, name))

  for (const name of names) Reflect.deleteProperty(prototype, name)

  try {
    expect(Symbol.asyncIterator in prototype).toBe(false)
    expect(await read()).toBe('hello')
  } finally {
    names.forEach((name, index) => kept[index] && Object.defineProperty(prototype, name, kept[index]))
  }
})

test.each([
  ['more than one line', 'data: a\ndata: b\n\n', [['message', 'a\nb', '']]],
  ['a name, an id that stays, and a comment', ': hi\nevent: end\nid: 7\ndata: a\n\ndata: b\n\n', [['end', 'a', '7'], ['message', 'b', '7']]],
  ['the three ends of a line', 'data: a\r\n\r\ndata: b\r\rdata: c\n\n', [['message', 'a', ''], ['message', 'b', ''], ['message', 'c', '']]],
  ['no space, an empty value, and a colon in the text', 'data:a: b\n\ndata\n\n', [['message', 'a: b', ''], ['message', '', '']]],
  ['letters of many bytes', 'data: olá 都合\n\n', [['message', 'olá 都合', '']]],
  ['an event without its end', 'data: a\n\ndata: b\n', [['message', 'a', '']]],
  ['an event without data', 'event: ping\n\ndata: a\n\n', [['message', 'a', '']]],
  ['a mark at the start', '\uFEFFdata: a\n\n', [['message', 'a', '']]],
])('SSE: %s, in one part and byte by byte', async (_, text, expected) => {
  const bytes = new TextEncoder().encode(text)

  for (const size of [bytes.length, 1]) {
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        for (let at = 0; at < bytes.length; at += size) stream.enqueue(bytes.slice(at, at + size))

        stream.close()
      },
    })

    const events = await Array.fromAsync(readSse(body))

    expect(events.map(({ event, data, id }) => [event, data, id])).toEqual(expected)
  }
})
