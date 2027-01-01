import { afterAll, afterEach, beforeEach, expect, mock, test } from 'bun:test'

import { openapi } from '@tsugo/plugins/openapi'
import { codesOf } from '@tsugo/plugins/openapi/requests'
import type { Sandbox } from '@tsugo/plugins/openapi/sandbox'
import { type Answer, BODY, codeOf, type Filled, problemOf, reasonOf, send } from '@tsugo/plugins/openapi/send'

import { oneOperation, pagesFor, removeApps, SHOP } from '@test/app'

const SERVER = 'https://api.sandbox.example.com/v1'
const real = globalThis.fetch

let sent: { url: string; init: RequestInit & { headers: Headers } }
let answer: () => Response

beforeEach(() => {
  answer = () => Response.json({ ok: true })

  globalThis.fetch = mock(async (url: string, init: typeof sent.init) => {
    sent = { url, init }

    return answer()
  }) as unknown as typeof fetch
})

afterEach(() => {
  globalThis.fetch = real
})

afterAll(removeApps)

/** What the page gives to the button. */
async function sandboxes(text: string, sandbox: string | undefined = `${SERVER}/`): Promise<Record<string, Sandbox | undefined>> {
  const pages = await pagesFor(text, { sandbox })

  const found = Object.entries(pages).flatMap(([path, { text }]) => {
    const props = /<ApiOperation \{\.\.\.(.*)\}>\n/.exec(text)?.[1]

    return props ? [[path.split('/').at(-1)!, JSON.parse(props).sandbox]] : []
  })

  return Object.fromEntries(found)
}

const one = async (operation: object, others?: object) => (await sandboxes(oneOperation({ responses: {}, ...operation }, others)))['post-things']!

const fill = (filled: Partial<Filled> = {}): Filled => ({ values: {}, files: {}, text: '', keys: {}, ...filled })
const curl = (sandbox: Sandbox, filled: Filled) => codesOf(codeOf(sandbox, filled), [])[0]!.code

test('without the option, no page has the button', async () => {
  const pages = await pagesFor(SHOP)

  expect(JSON.stringify(pages)).not.toContain('sandbox')
  expect(openapi().connect).toBeUndefined()
})

test('the policy of the site permits only the sandbox', () => {
  expect(openapi({ sandbox: SERVER }).connect).toEqual(['https://api.sandbox.example.com'])
})

test.each(['api.example.com', '/v1', 'ftp://example.com', 'https://example.com?a=1', 'https://ana:b@example.com', ''])('the address %j stops the config', sandbox => {
  expect(() => openapi({ sandbox })).toThrow('in "sandbox" is not a valid address')
})

test('the form has the key, the inputs and the body of the operation', async () => {
  const { 'create-order': order, 'list-orders': list, 'get-order': get } = await sandboxes(SHOP)

  expect(order).toMatchObject({
    server: SERVER,
    method: 'POST',
    path: '/orders',
    keys: [{ name: 'token', kind: 'bearer', field: 'Authorization' }],
    isOpen: false,
    inputs: [{ place: 'header', name: 'Trace-Id', isRequired: true, value: 't-1' }],
    needsBody: true,
  })

  // An optional field without a value of the author is not in the body, because a server would refuse "string".
  expect(JSON.parse(order!.contents[0]!.text!)).toEqual({ items: [{ name: 'string' }], total: 49.9, address: { country: 'BR' }, isGift: false })

  expect(list!.inputs).toMatchObject([{ name: 'limit', value: '20' }, { name: 'state', values: ['new', 'paid', 'sent'], hint: 'new' }, { name: 'Trace-Id' }])

  // The id of the example is not in the sandbox.
  expect(get!.inputs).toEqual([{ place: 'path', name: 'id', type: 'string', isRequired: true, hint: 'o 7' }])
})

test('a browser cannot send a cookie or a certificate, so those operations have no button', async () => {
  const schemes = { components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'sid' }, cert: { type: 'mutualTLS' }, key: { type: 'apiKey', in: 'query', name: 'k' } } } }

  expect(await one({ security: [{ session: [] }] }, schemes)).toBeUndefined()
  expect(await one({ security: [{ cert: [] }] }, schemes)).toBeUndefined()
  expect(await one({ parameters: [{ name: 'sid', in: 'cookie', required: true }] })).toBeUndefined()

  expect(await one({ security: [{ session: [] }, {}] }, schemes)).toMatchObject({ keys: [], isOpen: true })
  expect(await one({ security: [{ session: [] }, { key: [] }] }, schemes)).toMatchObject({ keys: [{ name: 'key', kind: 'query', field: 'k' }], isOpen: false })
})

test('the request has the values of the form, and no cookie', async () => {
  const { 'get-order': get, 'list-orders': list, 'create-order': order } = await sandboxes(SHOP)

  await send(get!, fill({ values: { 'path id': 'a/b c' }, keys: { token: ' Bearer abc ' } }))

  expect(sent.url).toBe(`${SERVER}/orders/a%2Fb%20c`)
  expect(sent.init).toMatchObject({ method: 'GET', credentials: 'omit' })
  expect(sent.init.headers.get('authorization')).toBe('Bearer abc')

  await send(list!, fill({ values: { 'query limit': '5', 'query state': '' } }))

  expect(sent.url).toBe(`${SERVER}/orders?limit=5`)
  expect(sent.init.headers.has('authorization')).toBe(false)

  await send(order!, fill({ content: order!.contents[0], text: '{"total": 1}' }))

  expect(sent.init.body).toBe('{"total": 1}')
  expect(sent.init.headers.get('content-type')).toBe('application/json')
})

test('a key can be in the query or in a header, and a password can have any letter', async () => {
  const schemes = { components: { securitySchemes: { q: { type: 'apiKey', in: 'query', name: 'k' }, h: { type: 'apiKey', in: 'header', name: 'X-Key' }, basic: { type: 'http', scheme: 'Basic' } } } }
  const sandbox = await one({ security: [{ q: [], h: [], basic: [] }] }, schemes)
  const filled = fill({ keys: { q: 'a&b', h: 'c', basic: 'ana:ção' } })

  await send(sandbox, filled)

  expect(sent.url).toBe(`${SERVER}/things?k=a%26b`)
  expect(sent.init.headers.get('x-key')).toBe('c')
  expect(sent.init.headers.get('authorization')).toBe(`Basic ${Buffer.from('ana:ção').toString('base64')}`)

  // People share their code, so it never has what the person wrote.
  expect(curl(sandbox, filled)).toBe(`curl -X POST '${SERVER}/things?k=YOUR_KEY' \\\n  -H 'X-Key: YOUR_KEY' \\\n  -H 'Authorization: Basic YOUR_USER_AND_PASSWORD'`)
})

test('a form sends files and lists, and its code has the names of the files', async () => {
  const properties = { 'files[]': { type: 'array', items: { type: 'string', format: 'binary' } }, 'tags': { type: 'array', items: { type: 'string' }, example: ['a', 'b'] }, 'about': { type: 'string' }, 'people': { type: 'array', items: { type: 'object' }, example: [{ name: 'Ana' }] } }
  const schema = { type: 'object', required: ['files[]'], properties }
  const sandbox = await one({ requestBody: { content: { 'multipart/form-data': { schema }, 'application/x-www-form-urlencoded': { schema } } } })
  const [multipart, encoded] = sandbox.contents

  expect(multipart!.inputs).toMatchObject([{ name: 'files[]', isFile: true, isList: true, isRequired: true }, { name: 'tags', value: 'a, b' }, { name: 'about' }, { name: 'people', value: '[{"name":"Ana"}]' }])

  const files = [new File(['1'], 'one.pdf'), new File(['2'], 'two.pdf')]
  const values = { 'body tags': 'a, b', 'body people': '[{"name":"Ana"}]' }
  const filled = fill({ content: multipart, values, files: { 'body files[]': files } })

  await send(sandbox, filled)

  const form = sent.init.body as FormData

  expect(form.getAll('files[]').map(file => (file as File).name)).toEqual(['one.pdf', 'two.pdf'])
  expect(form.getAll('tags')).toEqual(['a', 'b'])
  expect(form.get('people')).toBe('[{"name":"Ana"}]')
  expect(form.has('about')).toBe(false)
  expect(sent.init.headers.has('content-type')).toBe(false)
  expect(curl(sandbox, filled)).toContain("-F 'files[]=@one.pdf' \\\n  -F 'files[]=@two.pdf' \\\n  -F 'tags=a'")

  await send(sandbox, fill({ content: encoded, values }))

  expect(String(sent.init.body)).toStartWith('tags=a&tags=b&people=')
})

test('a body can be a file or a text', async () => {
  const sandbox = await one({ requestBody: { content: { 'application/pdf': {}, 'text/csv': { example: 'a,b' } } } })
  const [pdf, csv] = sandbox.contents
  const file = new File(['x'], 'a.pdf')

  expect(sandbox.contents).toEqual([{ type: 'application/pdf', isFile: true }, { type: 'text/csv', text: 'a,b' }])

  await send(sandbox, fill({ content: pdf, files: { [BODY]: [file] } }))

  expect(sent.init.body).toBe(file)
  expect(sent.init.headers.get('content-type')).toBe('application/pdf')
  expect(curl(sandbox, fill({ content: pdf }))).toContain('--data-binary @file')
  expect(curl(sandbox, fill({ content: csv, text: 'c,d' }))).toContain("--data-binary 'c,d'")

  // An empty body is no body.
  await send(sandbox, fill({ content: csv, text: ' ' }))

  expect(sent.init.body).toBeUndefined()
  expect(curl(sandbox, fill({ content: csv, text: ' ' }))).not.toContain('Content-Type')
})

test('a JSON that is not valid does not leave the page', () => {
  const content = { type: 'application/json', text: '' }

  expect(problemOf(fill({ content, text: '{ nope' }))).toStartWith('This is not valid JSON.')
  expect(problemOf(fill({ content, text: '{}' }))).toBeUndefined()
  expect(problemOf(fill({ content, text: '' }))).toBeUndefined()
  expect(problemOf(fill())).toBeUndefined()
  expect(codeOf({ method: 'POST', server: SERVER, path: '/a', keys: [], inputs: [], contents: [], answer: 'json' }, fill({ content, text: '{ nope' })).body?.value).toEqual({})
})

test('the answer is a text, or a file to save', async () => {
  const sandbox: Sandbox = { method: 'GET', server: SERVER, path: '/orders/{id}/receipt', keys: [], inputs: [], contents: [], answer: 'json' }

  const get = async (body: BodyInit | null, type?: string, status = 200): Promise<Answer> => {
    answer = () => new Response(body, { status, headers: type ? { 'content-type': type } : {} })

    return send(sandbox, fill())
  }

  expect(await get('{"a":1}', 'application/problem+json', 422)).toMatchObject({ status: 422, text: '{\n  "a": 1\n}', headers: [['content-type', 'application/problem+json']] })
  expect((await get('{"a"', 'application/json')).text).toBe('{"a"')
  expect((await get('<b>hi</b>', 'text/html')).text).toBe('<b>hi</b>')
  expect((await get(null, undefined, 204)).text).toBe('')

  expect((await get('%PDF', 'application/pdf')).file?.name).toBe('receipt.pdf')
  expect((await get('PK', 'application/x-zip; a=b')).file?.name).toBe('receipt.zip')
  expect((await get('?', 'application/octet-stream')).file?.name).toBe('receipt')
})

test('a failure has its probable reason', () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'location')

  Object.defineProperty(globalThis, 'location', { value: { origin: 'https://docs.example.com' }, configurable: true, writable: true })

  expect(reasonOf(new DOMException('slow', 'TimeoutError'), SERVER)).toBe(`${SERVER} gave no answer in 60 seconds.`)
  expect(reasonOf(new TypeError('Failed to fetch'), SERVER)).toContain('its CORS does not accept https://docs.example.com')

  if (before) Object.defineProperty(globalThis, 'location', before)
  else Reflect.deleteProperty(globalThis, 'location')
})
