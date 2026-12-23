import { afterEach, beforeEach, expect, mock, test } from 'bun:test'

import { call } from '@tsugo/core/client/call'

type Answer = Response | Error

const original = globalThis.fetch

let sent: Array<{ path: string; init: RequestInit }>
let answer: Answer

// The types of a real app come from its build, and this file has none.
const ask = call as unknown as (route: string, input?: unknown, params?: object) => Promise<{ ok: boolean; data?: unknown; status?: number; errors?: object }>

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
  expect(await ask('POST /contact', { email: 'a@b.com' })).toEqual({ ok: true, data: { id: 1 } })
  expect(sent[0]!.path).toBe('/contact')
  expect(sent[0]!.init).toMatchObject({ method: 'POST', body: '{"email":"a@b.com"}', headers: { 'content-type': 'application/json' } })
})

test('puts the parameters in the path, and the input of a GET in the query', async () => {
  await ask('DELETE /orders/:id/items/:item', undefined, { id: 'a/b', item: '2' })
  await ask('GET /orders', { page: 2, tag: ['a', 'b'], none: undefined, empty: null })
  await ask('GET /orders')
  await ask('GET /orders', {})

  const form = new FormData()

  form.set('q', 'a b')

  await ask('GET /orders', form)

  expect(sent.map(({ path }) => path)).toEqual(['/orders/a%2Fb/items/2', '/orders?page=2&tag=a&tag=b', '/orders', '/orders', '/orders?q=a+b'])
  expect(sent.every(({ init }) => init.body === undefined)).toBe(true)
})

test('sends a form as it is, so that files work', async () => {
  const form = new FormData()

  await ask('POST /upload', form)

  expect(sent[0]!.init.body).toBe(form)
  expect(sent[0]!.init.headers).toEqual({ accept: 'application/json' })
})

test('gives the errors, also without JSON or a connection', async () => {
  answer = Response.json({ ok: false, errors: { email: ['is in use'] } }, { status: 422 })

  expect(await ask('POST /contact', {})).toEqual({ ok: false, status: 422, errors: { email: ['is in use'] } })

  answer = new Response('<h1>Bad gateway</h1>', { status: 502 })

  expect(await ask('POST /contact', {})).toEqual({ ok: false, status: 502, errors: {} })

  answer = new Error('no connection')

  expect(await ask('POST /contact', {})).toEqual({ ok: false, status: 0, errors: {} })
})

test('follows a redirect of the action', async () => {
  const assign = mock()

  Object.assign(globalThis, { location: { assign } })

  answer = new Response('<h1>Thanks</h1>')

  Object.defineProperties(answer, { redirected: { value: true }, url: { value: 'https://a.com/thanks' } })

  expect(await ask('POST /contact', {})).toEqual({ ok: true, data: undefined })
  expect(assign).toHaveBeenCalledWith('https://a.com/thanks')

  Reflect.deleteProperty(globalThis, 'location')
})
