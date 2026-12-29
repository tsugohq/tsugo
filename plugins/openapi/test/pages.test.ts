import { afterAll, expect, test } from 'bun:test'

import { openapi } from '@tsugo/openapi'

import { makeApp, oneOperation, pagesFor, removeApps, SHOP } from '@test/app'

afterAll(removeApps)

const THING = '/docs/api/post-things'

test('there is a page for the API, for each tag and for each operation', async () => {
  const pages = await pagesFor(SHOP)

  // Not the tag without operations, and not the operation that is internal.
  expect(Object.keys(pages).sort()).toEqual([
    '/docs/api',
    '/docs/api/get-status',
    '/docs/api/orders',
    '/docs/api/orders/create-order',
    '/docs/api/orders/delete-order',
    '/docs/api/orders/get-order',
    '/docs/api/orders/list-orders',
    '/docs/api/people',
    '/docs/api/people/put-people-id-photo',
  ])

  expect(pages['/docs/api/people']!.text).toStartWith('---\n{"title":"Customers","order":3}\n---')
  expect(pages['/docs/api/orders/list-orders']!.text).toStartWith('---\n{"title":"List orders","description":"Gives the newest orders first.","badge":"GET","order":1,"wide":true}\n---')
})

test('the first page has the servers, how to sign in, and all the operations', async () => {
  const { '/docs/api': page } = await pagesFor(SHOP)

  expect(page!.markdown).toContain('Version 2.4.0.\n\nAll the answers are JSON.')
  expect(page!.markdown).toContain('- `https://api.example.com/v2/`: Production')
  expect(page!.markdown).toContain('- **token**: A token in the header `Authorization: Bearer`. Make one in the settings.')
  expect(page!.markdown).toContain('## Orders\n\nAn order has one or more items.\n\nIt never goes back to the state `new`.\n\n- [GET /orders](/docs/api/orders/list-orders.md): List orders')
  expect(page!.markdown).toContain('- [GET /status](/docs/api/get-status.md): Status of the server')
})

test('the Markdown of an operation has all that a request needs', async () => {
  const pages = await pagesFor(SHOP)
  const { markdown = '', text } = pages['/docs/api/orders/create-order']!
  const [body = '', responses = ''] = markdown.split('## Responses')

  expect(markdown).toStartWith('`POST https://api.example.com/v2/orders`\n\nMakes an order')
  expect(body).toContain('- `Trace-Id` (string, required): A name for this request, for the logs. Example: t-1.')
  expect(body).toContain('- `items` (object[], required): Fewest: 1.\n  - `name` (string, required): The name in the shop.\n  - `parts` (object[])\n- `total`')
  expect(body).toContain('- `note` (string | null, deprecated): Longest: 200.')
  expect(body).toContain('- `isGift` (boolean): Default: false.')
  expect(body).toContain('- `pay` (object)\n  - `Card` (object)\n    - `number` (string)\n  - `Transfer` (object)')
  expect(body).toContain('- `labels` (object)\n  - `[name]` (string)')

  // "id" is only in an answer, and the number of a card is only in a request.
  expect(body).not.toContain('- `id`')
  expect(responses).toContain('- `id` (string (uuid))')
  expect(responses).toContain('- `state` (string): Where the order is. One of: `new`, `paid`, `sent`.')
  expect(responses).not.toContain('`number`')
  expect(text).toContain('<Tab label="422">\n\n```json\n{\n  "errors": {\n    "total": "must be more than 0"')
})

test('the example has the values of the author, and the parameters of a method replace those of its address', async () => {
  const pages = await pagesFor(SHOP)

  expect(pages['/docs/api/orders/get-order']!.markdown).toContain("curl 'https://api.example.com/v2/orders/o%207' \\\n  -H 'Authorization: Bearer YOUR_TOKEN'")
  expect(pages['/docs/api/orders/get-order']!.markdown).toContain('- `id` (string, required): The number of the order.')
  expect(pages['/docs/api/orders/list-orders']!.markdown).toContain("'https://api.example.com/v2/orders?limit=20'")
  expect(pages['/docs/api/orders/list-orders']!.markdown).toContain('Headers:\n\n- `X-Total` (integer): How many there are.')

  const photo = pages['/docs/api/people/put-people-id-photo']!

  expect(photo.markdown).toContain("curl -X PUT 'https://api.example.com/v2/people/{id}/photo' \\\n  -H 'X-Key: YOUR_KEY' \\\n  -H 'Authorization: Basic YOUR_USER_AND_PASSWORD' \\\n  -F 'photo=@file' \\\n  -F 'about=It'\\''s me'")
  expect(photo.text).not.toContain('label="Python"')
  expect(photo.text).toContain('<ApiNoExample />')

  const old = pages['/docs/api/orders/delete-order']!.markdown

  expect(old).toContain('This operation is deprecated.')
  expect(old).toContain('- **token**: A token in the header `Authorization: Bearer`, with `orders:write`. Make one in the settings.\n- **key**: A key in the header `X-Key`.\n- Nothing: the request is also good without a person.')
})

test('the same request is in four languages', async () => {
  const body = { content: { 'application/json': { example: { name: 'a `b`', tags: ['x'], none: null, yes: true, empty: {} } } } }
  const { [THING]: page } = await pagesFor(oneOperation({ requestBody: body }))

  expect(page!.text).toContain('```js\nconst response = await fetch("https://example.com/things", {\n  method: \'POST\',\n  headers: {\n    "Content-Type": "application/json"\n  },\n  body: JSON.stringify({\n    "name": "a `b`",')
  expect(page!.text).toContain('response = requests.request(\n    "POST",\n    "https://example.com/things",')
  expect(page!.text).toContain('json={\n      "name": "a `b`",\n      "tags": [\n        "x"\n      ],\n      "none": None,\n      "yes": True,\n      "empty": {}\n    },')
  expect(page!.text).toContain('body := strings.NewReader("{\\n  \\"name\\": \\"a `b`\\"')
  expect(page!.text).toContain('req.Header.Set("Content-Type", "application/json")')

  const { [THING]: simple } = await pagesFor(oneOperation({ requestBody: { content: { 'application/json': { example: 7 } } } }))

  expect(simple!.text).toContain('body := strings.NewReader(`7`)')
})

test('other bodies, keys in other places, and the examples of the author', async () => {
  const schemes = { components: { securitySchemes: { a: { type: 'apiKey', in: 'query', name: 'k' }, b: { type: 'apiKey', in: 'cookie', name: 'sid' }, c: { type: 'mutualTLS' }, d: { type: 'oauth2' }, e: { type: 'openIdConnect' } } } }
  const form = { content: { 'application/x-www-form-urlencoded': { schema: { type: 'object', properties: { a: { type: 'integer' }, b: { type: 'string', format: 'email' } } } } } }
  const { [THING]: page } = await pagesFor(oneOperation({ security: [{ a: [], b: [] }, { c: [] }, { d: [] }, { e: [] }], requestBody: form }, schemes))

  expect(page!.markdown).toContain("curl -X POST 'https://example.com/things?k=YOUR_KEY' \\\n  -H 'Cookie: sid=YOUR_KEY' \\\n  -H 'Content-Type: application/x-www-form-urlencoded' \\\n  --data-urlencode 'a=1' \\\n  --data-urlencode 'b=ana@example.com'")
  expect(page!.markdown).toContain('**a**: A key in the query `k`. And **b**: A key in the cookie `sid`.')
  expect(page!.markdown).toContain('A certificate of the client.')
  expect(page!.markdown).toContain('from OAuth 2.')
  expect(page!.markdown).toContain('from OpenID Connect.')

  const { [THING]: file } = await pagesFor(oneOperation({ requestBody: { content: { 'image/png': {} } } }))
  const { [THING]: text } = await pagesFor(oneOperation({ requestBody: { content: { 'text/plain': { example: 'hi' } } }, responses: { default: { content: { 'text/csv': { example: 'a,b' } } } } }))

  expect(file!.markdown).toContain('--data-binary @file')
  expect(text!.markdown).toContain("--data-binary 'hi'")
  expect(text!.markdown).toContain('## Example response\n\n```csv\na,b\n```')

  const { [THING]: own } = await pagesFor(oneOperation({ 'x-codeSamples': [{ lang: 'Ruby', source: 'puts "```"\n' }] }))

  expect(own!.text).toContain('<Tab label="Ruby">\n\n````ruby\nputs "```"\n````\n\n</Tab>')
  expect(own!.text).not.toContain('curl')
})

test('a schema without a type, and one that has itself inside', async () => {
  const properties = {
    size: { enum: [1, 2] },
    kind: { const: 'a' },
    any: {},
    list: { items: { nullable: true, type: 'string' } },
    mixed: { type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'integer' }] } },
    maybe: { anyOf: [{ $ref: '#/components/schemas/Node' }, { type: 'null' }] },
    states: { type: 'array', items: { type: 'string', enum: ['on', 'off'] } },
    node: { $ref: '#/components/schemas/Node' },
    when: { type: 'string', format: 'date' },
    on: { type: 'boolean' },
  }

  const schemas = { Node: { allOf: [{ $ref: '#/components/schemas/Node' }, { type: 'object', properties: { next: { $ref: '#/components/schemas/Node' }, name: { type: 'string' } } }] } }
  const { [THING]: page } = await pagesFor(oneOperation({ requestBody: { content: { 'application/json': { schema: { properties } } } } }, { components: { schemas } }))

  expect(page!.markdown).toContain('- `size` (number): One of: `1`, `2`.\n- `kind` (string): Always: a.\n- `any` (any)\n- `list` ((string | null)[])\n- `mixed` ((string | integer)[])')
  expect(page!.markdown).toContain('- `maybe` (object | null)\n  - `next` (object)\n  - `name` (string)')
  expect(page!.markdown).toContain('- `states` (string[])\n  - `[ ]` (string): One of: `on`, `off`.')
  expect(page!.markdown).toContain('"list": [\n    "string"\n  ],')
  expect(page!.markdown).toContain('"when": "2026-01-31",\n  "on": true')
})

test('two operations with the same name, and a title from the address', async () => {
  const text = JSON.stringify({ openapi: '3.1.0', info: { title: 'A' }, paths: { '/a': { get: { operationId: 'x' }, put: { operationId: 'x' } }, '/ações': { get: { tags: ['日本'] } } } })
  const pages = await pagesFor(text, 'api.json')

  expect(Object.keys(pages).sort()).toEqual(['/docs/api', '/docs/api/group-2', '/docs/api/group-2/get-acoes', '/docs/api/x', '/docs/api/x-2'])
  expect(pages['/docs/api/group-2/get-acoes']!.text).toContain('"title":"GET /ações"')
})

test('a file that is not good says why', async () => {
  const make = async (files: Record<string, string>, options = {}) => openapi(options).pages!.make(await makeApp({ 'a.txt': '', ...files }))
  const ref = (name: string, others = {}) => oneOperation({ requestBody: { $ref: name } }, others)

  expect(make({})).rejects.toThrow('openapi(): there is no openapi.yml in the folder of the app')
  expect(make({ 'openapi.yml': 'a: [' })).rejects.toThrow('openapi.yml is not valid: ')
  expect(make({ 'openapi.yml': '- a' })).rejects.toThrow('openapi.yml is not an OpenAPI file')
  expect(make({ 'openapi.yml': 'swagger: "2.0"' })).rejects.toThrow('openapi.yml is a Swagger 2.0 file')
  expect(make({ 'openapi.yml': 'info: {}' })).rejects.toThrow('must start with the version of OpenAPI')
  expect(make({ 'openapi.yml': 'openapi: 3.1.0' })).rejects.toThrow('needs a title')
  expect(make({ 'openapi.yml': ref('#/components/x') })).rejects.toThrow('there is no "#/components/x"')
  expect(make({ 'openapi.yml': ref('./body.yml') })).rejects.toThrow('"./body.yml" is in another file')
  expect(make({ 'openapi.yml': ref('#/components/a', { components: { a: { $ref: '#/components/a' } } }) })).rejects.toThrow('"#/components/a" names itself')
  expect(() => openapi({ path: 'docs' })).toThrow('openapi(): "docs" is not a valid path')
})
