import { afterAll, expect, test } from 'bun:test'

import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'

import { makeApp, page, removeApps, routesFile, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const FILES = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': routesFile("patch('/orders/:id', 'orders/update', { constraints: { id: 'number' } })", "destroy('/orders/:id', 'orders/destroy', { constraints: { id: 'number' } })", "post('/orders/search', 'orders/search')", "post('/both', 'search')", "put('/both', 'both')", "post('/part', 'part')"),
  'app/views/index.tsx': page('home'),
  'app/actions/orders/update.ts': `
    export default async ({ request, params }) => {
      const data = await request.formData()
      const file = data.get('file')
      return { method: request.method, id: params.id, names: [...data.keys()], cookie: request.headers.get('cookie'), file: file && await file.text() }
    }`,
  'app/actions/orders/destroy.ts': 'export default ({ params }) => ({ gone: params.id })',
  'app/actions/orders/search.ts': 'export default async ({ request }) => ({ found: (await request.formData()).get("text") })',
  'app/actions/search.ts': 'export default async ({ request }) => ({ method: request.method, a: (await request.formData()).get("a") })',
  'app/actions/both.ts': 'export default ({ request }) => ({ method: request.method })',
  'app/actions/part.tsx': 'export default () => <b>part</b>',
}

async function start() {
  const events: DevEvent[] = []
  const dev = await createDev(await makeApp(FILES), event => void events.push(event))

  const send = async (path: string, body: BodyInit, headers: Record<string, string> = {}) => {
    const response = await dev.fetch(new Request(`http://localhost${path}`, { method: 'POST', headers, body }))
    const text = await response.text()

    return { status: response.status, text, json: text.startsWith('{') ? JSON.parse(text) : undefined }
  }

  return { dev, send, hints: () => events.flatMap(({ hint }) => hint ?? []) }
}

const values = (data: Record<string, string | Blob>) => {
  const form = new FormData()

  for (const [name, value] of Object.entries(data)) form.append(name, value)

  return form
}

test('a hidden field gives a form the methods that HTML does not have', async () => {
  const { dev, send, hints } = await start()

  const plain = await send('/orders/7', new URLSearchParams([['_method', 'patch'], ['a', '1'], ['a', '2']]), { cookie: 'x=1' })
  const withFile = await send('/orders/7', values({ _method: 'PATCH', file: new File(['hello'], 'a.txt') }))

  expect(plain.json).toEqual({ method: 'PATCH', id: '7', names: ['a', 'a'], cookie: 'x=1', file: null })
  expect(withFile.json).toEqual({ method: 'PATCH', id: '7', names: ['file'], cookie: null, file: 'hello' })
  expect((await send('/orders/7', new URLSearchParams({ _method: 'delete' }))).json).toEqual({ gone: '7' })

  // The same address can have a POST action too, and the constraints stay.
  expect((await send('/both', new URLSearchParams({ _method: 'put' }))).json).toEqual({ method: 'PUT' })
  expect((await send('/both', new URLSearchParams({ a: '1' }))).json).toEqual({ method: 'POST', a: '1' })
  expect((await send('/orders/search', new URLSearchParams({ text: 'pen' }))).json).toEqual({ found: 'pen' })
  expect((await send('/orders/seven', new URLSearchParams({ _method: 'patch' }))).status).toBe(404)

  await dev.close()

  expect(hints()).toEqual([])
})

test('only a form can use the field, and only for these methods', async () => {
  const { dev, send, hints } = await start()

  expect((await send('/orders/7', JSON.stringify({ _method: 'patch' }), { 'content-type': 'application/json' })).status).toBe(405)
  expect(hints()).toEqual([])
  expect((await send('/orders/7', new URLSearchParams({ _method: 'get' }))).status).toBe(405)
  expect((await send('/orders/7', 'broken', { 'content-type': 'multipart/form-data; boundary=x' })).status).toBe(405)
  expect((await send('/orders/7', new URLSearchParams({ _method: 'patch' }), { 'sec-fetch-site': 'cross-site', 'origin': 'https://evil.example.com' })).status).toBe(403)

  await dev.close()

  expect(hints()[0]).toContain('<input type="hidden" name="_method" value="patch" />')
})

test('an action with JSX needs a plugin, and the message says it', async () => {
  const { dev, send } = await start()
  const { status, text } = await send('/part', new URLSearchParams({ a: '1' }))

  expect(status).toBe(500)
  expect(text).toContain('turbo() from @tsugo/plugins/turbo')

  await dev.close()
})
