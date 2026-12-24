import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

import { http } from '@tsugo/core/client/http'

type Answer = Response | Error

const original = globalThis.fetch

let sent: Array<{ path: string; init: RequestInit }>
let answer: Answer

// The types of a real app come from its build, and this file has none.
type Options = { params?: object; query?: unknown; body?: unknown; headers?: object }

const { get, post, put, patch, delete: remove, destroy } = http as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'delete' | 'destroy', (path: string, options?: Options) => Promise<{ ok: boolean; data?: unknown; status?: number; errors?: object }>>

const headersOf = (index: number) => Object.fromEntries(new Headers(sent[index]!.init.headers))

beforeEach(() => {
  sent = []
  answer = Response.json({ id: 1 })

  globalThis.fetch = mock(async (path: string, init: RequestInit) => {
    sent.push({ path, init })

    if (answer instanceof Error) throw answer

    return answer.redirected ? answer : answer.clone()
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = original
})

test('sends JSON, and gives the data', async () => {
  expect(await post('/contact', { body: { email: 'a@b.com' } })).toMatchObject({ ok: true, data: { id: 1 } })
  expect(sent[0]!.path).toBe('/contact')
  expect(sent[0]!.init).toMatchObject({ method: 'POST', body: '{"email":"a@b.com"}' })
  expect(headersOf(0)).toEqual({ 'accept': 'application/json', 'content-type': 'application/json' })
})

test('puts the parameters in the path, and the input of a GET in the query', async () => {
  await remove('/orders/:id/items/:item', { params: { id: 'a/b', item: '2' } })
  await get('/orders', { query: { page: 2, tag: ['a', 'b'], none: undefined, empty: null } })
  await get('/orders')
  await get('/orders', { query: {} })

  const form = new FormData()

  form.set('q', 'a b')

  await get('/orders', { query: form })

  expect(sent.map(({ path }) => path)).toEqual(['/orders/a%2Fb/items/2', '/orders?page=2&tag=a&tag=b', '/orders', '/orders', '/orders?q=a+b'])
  expect(sent.every(({ init }) => init.body === undefined)).toBe(true)
})

test('each function has its method, and accepts a query and headers', async () => {
  await get('/a', { headers: { 'x-a': '1', 'accept': 'text/html' } })
  await post('/a', { query: { cache: 1 }, body: { b: 2 } })
  await put('/a')
  await patch('/a')
  await remove('/a')
  await destroy('/a')

  expect(sent.map(({ init }) => init.method)).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'DELETE'])
  expect(headersOf(0)).toEqual({ 'x-a': '1', 'accept': 'text/html' })
  expect(sent[1]).toMatchObject({ path: '/a?cache=1', init: { body: '{"b":2}' } })
})

test('sends a form as it is, so that files work', async () => {
  const form = new FormData()

  await post('/upload', { body: form })

  expect(sent[0]!.init.body).toBe(form)
  expect(headersOf(0)).toEqual({ accept: 'application/json' })
})

test('gives the errors, also without JSON or a connection', async () => {
  answer = Response.json({ ok: false, errors: { email: ['is in use'] } }, { status: 422 })

  expect(await post('/contact', { body: {} })).toMatchObject({ ok: false, status: 422, errors: { email: ['is in use'] } })

  answer = new Response('<h1>Bad gateway</h1>', { status: 502 })

  expect(await post('/contact', { body: {} })).toMatchObject({ ok: false, status: 502, errors: {} })

  answer = new Error('no connection')

  expect(await post('/contact', { body: {} })).toMatchObject({ ok: false, status: 0, errors: {} })
})

test('follows a redirect of the action', async () => {
  const assign = mock()

  Object.assign(globalThis, { location: { assign } })

  answer = new Response('<h1>Thanks</h1>')

  Object.defineProperties(answer, { redirected: { value: true }, url: { value: 'https://a.com/thanks' } })

  expect(await post('/contact', { body: {} })).toMatchObject({ ok: true, data: undefined })
  expect(assign).toHaveBeenCalledWith('https://a.com/thanks')

  Reflect.deleteProperty(globalThis, 'location')
})
