import { afterAll, beforeAll, expect, test } from 'bun:test'

import type { ActionShape } from '@tsugo/core'
import { build } from '@tsugo/core/build/build'
import { openapi, type OpenApiOptions } from '@tsugo/plugins/openapi'

import { appWith, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

const list: ActionShape = {
  method: 'GET',
  path: '/api/orders',
  params: {},
  input: { type: 'object', properties: { page: { type: 'integer', default: 1, minimum: 1, maximum: Number.MAX_SAFE_INTEGER }, state: { type: 'string', enum: ['open', 'paid'] } }, required: ['state'] },
  output: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } } } },
  isEmpty: false,
}

const create: ActionShape = {
  method: 'POST',
  path: '/api/orders',
  params: {},
  input: { $schema: 'x', type: 'object', properties: { email: { type: 'string', format: 'email', pattern: '^long$' }, item: { $ref: '#/$defs/item' } }, required: ['email'], $defs: { item: { type: 'object', properties: { sku: { type: 'string' }, parts: { type: 'array', items: { $ref: '#/$defs/item' } } } } } },
  output: { type: 'object', properties: { id: { type: 'string' }, total: { type: 'number' } }, required: ['id', 'total'] },
  isEmpty: false,
}

const photo: ActionShape = { method: 'PUT', path: '/api/orders/:id/photo', params: { id: '\\d+' }, input: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } }, isEmpty: true }
const all = [list, create, photo]

async function pagesWith(file: object | undefined, actions = all, options: OpenApiOptions = {}) {
  const root = await makeApp(file ? { 'openapi.yml': JSON.stringify(file) } : { 'a.txt': '' })
  const pages = await openapi({ routes: '/api/*', ...options }).pages!.make(root, appWith(actions))

  return Object.fromEntries(pages.map(({ path, markdown = '' }) => [path, markdown]))
}

test('without a file, the code of the actions gives the pages', async () => {
  const pages = await pagesWith(undefined)

  expect(Object.keys(pages).sort()).toEqual(['/docs/api', '/docs/api/orders', '/docs/api/orders/get-api-orders', '/docs/api/orders/post-api-orders', '/docs/api/orders/put-api-orders-id-photo'])

  const { '/docs/api/orders/get-api-orders': get = '', '/docs/api/orders/post-api-orders': post = '', '/docs/api/orders/put-api-orders-id-photo': put = '' } = pages

  expect(get).toStartWith('`GET https://example.com/api/orders`')
  expect(get).toContain('- `page` (integer): Default: 1. Minimum: 1.\n')
  expect(get).toContain('- `state` (string, required): One of: `open`, `paid`.')
  expect(get).toContain("curl 'https://example.com/api/orders?state=open'")
  expect(get).not.toContain('## Body')

  expect(post).toContain('- `email` (string (email), required)\n')
  expect(post).toContain('  - `parts` (object[])')
  expect(post).toContain('### 200')
  expect(post).toContain('### 422')

  expect(put).toContain('Pattern: \\d+.')
  expect(put).toContain('multipart/form-data')
  expect(put).toContain('### 204')
})

test('the file wins, and adds what the code does not say', async () => {
  const pages = await pagesWith({
    info: { title: 'Shop API', version: '2' },
    security: [{ token: [] }],
    tags: [{ name: 'orders', description: 'What people buy.' }],
    components: { securitySchemes: { token: { type: 'http', scheme: 'bearer' } } },
    paths: {
      '/api/orders': {
        get: { 'x-internal': true },
        post: {
          summary: 'Make an order',
          requestBody: { content: { 'application/json': { schema: { properties: { email: { description: 'Where the receipt goes.' } } } } } },
          responses: { 201: { description: 'The order.' }, 409: { description: 'It is there already.' } },
        },
      },
      '/api/orders/{id}/photo': { put: { parameters: [{ name: 'id', in: 'path', description: 'The number.' }, { name: 'X-Size', in: 'header', schema: { type: 'string' } }] } },
      '/other': { get: { summary: 'Not an action' } },
    },
  })

  const { '/docs/api': top = '', '/docs/api/orders': tag, '/docs/api/orders/post-api-orders': post = '', '/docs/api/orders/put-api-orders-id-photo': put = '' } = pages

  expect(pages['/docs/api/orders/get-api-orders']).toBeUndefined()
  expect(pages['/docs/api/get-other']).toBeDefined()
  expect(top).toContain('Version 2.')
  expect(top).toContain('## Orders\n\nWhat people buy.')
  expect(top).toContain('[POST /api/orders](/docs/api/orders/post-api-orders.md): Make an order')
  expect(tag).toBeDefined()

  expect(post).toContain('- `email` (string (email), required): Where the receipt goes.')
  expect(post).toMatch(/### 201\n\nThe order\.[^#]*`total` \(number, required\)/)
  expect(post).not.toContain('### 200')
  expect(post).toContain('### 409')
  expect(post).toContain('### 422')
  expect(post).toContain('Authorization: Bearer YOUR_TOKEN')

  expect(put).toContain('The number.')
  expect(put).toContain('`X-Size`')
})

test('a "$ref" of the file replaces what the code says', async () => {
  const { '/docs/api/orders/post-api-orders': post } = await pagesWith({
    components: { schemas: { Order: { type: 'object', properties: { own: { type: 'string' } } } } },
    paths: { '/api/orders': { post: { responses: { 200: { description: 'Good', content: { 'application/json': { schema: { $ref: '#/components/schemas/Order' } } } } } } } },
  })

  expect(post).toContain('- `own` (string)')
  expect(post).not.toContain('`total`')
})

test('a subdomain has its own server', async () => {
  const pages = await pagesWith(undefined, [{ ...list, path: '/orders', subdomain: 'api' }])

  expect(pages['/docs/api/orders/get-orders']).toStartWith('`GET https://api.example.com/orders`')
})

test('a file or an option that is not correct says why', async () => {
  const paths = (value: object) => ({ paths: value })

  expect(pagesWith(paths({ '/api/order': { get: {} } }))).rejects.toThrow('openapi.yml has /api/order, and the app has no action there\n    Did you mean /api/orders?')
  expect(pagesWith(paths({ '/api/orders': { delete: {} } }))).rejects.toThrow('openapi.yml has DELETE /api/orders, and the app has only GET, POST there')
  expect(pagesWith(undefined, [])).rejects.toThrow('the app has no action with the address /api/*')
  expect(pagesWith(undefined, all, { file: 'other.yml' })).rejects.toThrow('there is no other.yml')
  expect(() => openapi({ routes: 'api/*' })).toThrow('"api/*" in "routes" must start with "/"')
})

let root: string

const read = (name: string) => Bun.file(`${root}/out/public/${name}`).text()

beforeAll(async () => {
  root = await makeApp({
    'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, noEmit: true, types: [], paths: { '@/*': ['./app/*'] } } }),
    'app/views/index.tsx': 'export default () => <p>home</p>',
    'content/docs/index.md': '# Start',
    'app/models/order.ts': 'export type Order = { id: string; state: "open" | "paid"; at: Date; parent: Order | null }\n\nexport const orders: Order[] = []',
    'app/actions/api/orders.ts': `
      import type { Action } from '@tsugo/core'
      import { z } from 'zod'

      import { orders } from '@/models/order'

      export const schemas = { create: z.object({ total: z.number().positive().describe('In dollars.') }) }

      export const list = () => ({ orders })

      export function create({ input }: Action<typeof schemas.create>) {
        console.log(input.total)
      }
    `,
    'app/actions/private.ts': 'throw new Error("this is not in the pages, so nobody reads it now")',
    'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ get, post }) => {\n  get('/api/orders', 'api/orders/list')\n  post('/api/orders', 'api/orders/create')\n})",
    'openapi.yml': 'paths:\n  /api/orders:\n    get:\n      summary: All the orders\n',
    'tsugo.config.ts': "import { docs } from '@tsugo/plugins/docs'\nimport { openapi } from '@tsugo/plugins/openapi'\n\nexport default { name: 'Shop', url: 'https://example.com', output: 'server', plugins: [docs(), openapi({ routes: '/api/*' })] }",
  })
})

test('an app with real actions has their types in its pages', async () => {
  await Bun.write(`${root}/app/actions/private.ts`, 'export default () => null')
  await build(root)

  const [get, post] = await Promise.all([read('docs/api/orders/get-api-orders.md'), read('docs/api/orders/post-api-orders.md')])

  expect(get).toContain('# All the orders')
  expect(get).toMatch(/`state` \(string, required\): One of: `(open`, `paid|paid`, `open)`/)
  expect(get).toContain('`parent` (object | null, required)')
  expect(post).toContain('- `total` (number, required): In dollars.')
  expect(post).toContain('### 204')
})
