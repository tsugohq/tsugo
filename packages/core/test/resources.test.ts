import { afterAll, expect, spyOn, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'

import { type Files, makeApp, page, read, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const hasGo = Boolean(Bun.which('go'))

const routesOf = (...lines: string[]) => `import { routes } from '@tsugo/core'\n\nexport default routes(({ get, post, resources, resource, namespace }) => {\n  ${lines.join('\n  ')}\n})\n`

const ORDERS = `
import type { Action } from '@tsugo/core'
import { z } from 'zod'

import { NotFound } from '@/lib/errors'

export const schemas = {
  create: z.object({ product: z.string().min(2), amount: z.number() }),
  update: z.object({ amount: z.number() }),
}

export const index = ({ client }: Action<undefined, '/v1'>) => [{ id: '1', client }]

export function show({ params }: Action<undefined, '/v1'>) {
  if (params.id === '9') throw new NotFound('order')

  if (params.id === '8') throw new Error('broken')

  return { id: params.id }
}

export async function create({ input }: Action<typeof schemas.create, '/v1'>) {
  return Response.json({ id: '2', ...input }, { status: 201 })
}

export const update = ({ params, input }: Action<typeof schemas.update, '/v1'>) => ({ id: params.id, ...input })

export async function destroy(_: Action<undefined, '/v1'>) {}

export const cancel = ({ params }: Action<undefined, '/v1'>) => ({ cancelled: params.id })
`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': routesOf("namespace('v1', () => {", "  resources('orders')", "  post('/orders/:id/cancel', 'orders/cancel')", '})', "post('/contact', 'contact')"),
  'app/lib/errors.ts': 'export class NotFound extends Error {}',
  'app/actions/v1/orders.ts': ORDERS,

  // The app had these before.
  'app/views/index.tsx': page('Home'),
  'app/actions/contact.ts': 'export default () => ({ sent: true })',

  'app/hooks/v1.ts': `
import { type Context, Invalid } from '@tsugo/core'

import { NotFound } from '@/lib/errors'

const withKey = ({ request }: Context) => (request.headers.get('x-api-key') === 'k' ? { client: 'ana' } : Response.json({ error: { code: 'invalid_key' } }, { status: 401 }))

export const before = [{ action: withKey }]

export const rescue = [
  {
    action: (error: unknown) => {
      if (error instanceof NotFound) return Response.json({ error: { code: 'not_found', what: error.message } }, { status: 404 })

      if (error instanceof Invalid) return Response.json({ error: { code: 'invalid', fields: Object.keys(error.errors) } }, { status: 422 })
    },
  },
]
`,
}

async function serve(root: string) {
  const { modules, manifest, config, assets, go } = await prepare(root).then(async project => ({ ...project, modules: (await import(project.entry)).modules }))
  const server = await createServer({ modules, manifest, config, assets, go: go?.routes }, `${root}/.tsugo/go`, { ...process.env, SESSION_SECRET: SECRET })

  const ask = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { 'x-api-key': 'k' }) => {
    const response = await server.fetch(new Request(`https://example.com${path}`, { method, headers: { ...headers, ...(body !== undefined && { 'content-type': 'application/json' }) }, body: body === undefined ? undefined : JSON.stringify(body) }))
    const text = await response.text()

    return [response.status, response.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text] as [number, unknown]
  }

  return { ask, stop: server.stop }
}

test('one file has the functions of a resource, in an app with other actions', async () => {
  const root = await makeApp(FILES)
  const { ask, stop } = await serve(root)

  await checkTypes(root)

  expect(await ask('GET', '/v1/orders')).toEqual([200, [{ id: '1', client: 'ana' }]])
  expect(await ask('GET', '/v1/orders/7')).toEqual([200, { id: '7' }])
  expect(await ask('POST', '/v1/orders', { product: 'tea', amount: 2 })).toEqual([201, { id: '2', product: 'tea', amount: 2 }])
  expect(await ask('PATCH', '/v1/orders/7', { amount: 3 })).toEqual([200, { id: '7', amount: 3 }])
  expect(await ask('DELETE', '/v1/orders/7')).toEqual([204, ''])
  expect(await ask('POST', '/v1/orders/7/cancel')).toEqual([200, { cancelled: '7' }])
  expect(await ask('POST', '/contact')).toEqual([200, { sent: true }])

  // The hooks of the address protect all of them.
  expect(await ask('DELETE', '/v1/orders/7', undefined, {})).toEqual([401, { error: { code: 'invalid_key' } }])

  await stop()
})

test('rescue gives the answer for an error, and for data that is not valid', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {})
  const { ask, stop } = await serve(await makeApp(FILES))

  expect(await ask('GET', '/v1/orders/9')).toEqual([404, { error: { code: 'not_found', what: 'order' } }])
  expect(await ask('POST', '/v1/orders', { product: 'x' })).toEqual([422, { error: { code: 'invalid', fields: ['product', 'amount'] } }])
  expect(log).not.toHaveBeenCalled()

  // It gave nothing for this one.
  expect(await ask('GET', '/v1/orders/8')).toEqual([500, { ok: false, errors: {} }])
  expect(log).toHaveBeenCalledTimes(1)

  log.mockRestore()
  await stop()
})

test('the rescue of the file is before the one of the area, and must give a Response', async () => {
  const log = spyOn(console, 'error').mockImplementation(() => {})
  const file = (rescue: string) => ORDERS.replace('export const index', `export const rescue = [{ action: ${rescue} }]\n\nexport const index`)

  const own = await serve(await makeApp({ ...FILES, 'app/actions/v1/orders.ts': file("() => new Response('own', { status: 410 })") }))

  expect(await own.ask('GET', '/v1/orders/9')).toEqual([410, 'own'])

  const wrong = await serve(await makeApp({ ...FILES, 'app/actions/v1/orders.ts': file('() => ({ a: 1 })') }))

  expect((await wrong.ask('GET', '/v1/orders/9'))[0]).toBe(500)
  expect(String((log.mock.calls.at(-1) as unknown[])[1])).toContain('must return a Response or nothing')

  log.mockRestore()
  await own.stop()
  await wrong.stop()

  await expect(prepare(await makeApp({ ...FILES, 'app/actions/v1/orders.ts': file('() => ({ a: 1 })') })).then(({ root }) => checkTypes(root))).rejects.toThrow('app/actions/v1/orders.ts')
})

test('an unknown address is JSON for a program, and a page for a browser', async () => {
  const { ask, stop } = await serve(await makeApp(FILES))

  expect(await ask('GET', '/v1/nothing')).toEqual([404, { ok: false, errors: {} }])
  expect((await ask('GET', '/v1/nothing', undefined, { accept: 'text/html,*/*' }))[1]).toContain('<html')

  await stop()
})

test('resources() has only the functions of the file, and the same names work with a folder', async () => {
  const pathsOf = async (files: Files, ...lines: string[]) => (await prepare(await makeApp({ 'tsugo.config.ts': SERVER, 'config/routes.ts': routesOf(...lines), ...files }))).manifest.actions.map(({ method, path }) => `${method} ${path}`)

  expect(await pathsOf({ 'app/actions/orders.ts': 'export const index = () => 1\nexport function destroy() {}' }, "resources('orders')")).toEqual(['GET /orders', 'DELETE /orders/:id'])
  expect(await pathsOf({ 'app/actions/profile.ts': 'export const show = () => 1\nexport const update = () => 1' }, "resource('profile')")).toEqual(['PATCH /profile', 'GET /profile'])

  // One function can be in a file of its own.
  expect(await pathsOf({ 'app/actions/orders.ts': 'export const index = () => 1', 'app/actions/orders/create.ts': 'export default () => 1' }, "resources('orders')")).toEqual(['POST /orders', 'GET /orders'])

  // A folder needs all three, as before.
  await expect(pathsOf({ 'app/actions/orders/create.ts': 'export default () => 1' }, "resources('orders')")).rejects.toThrow('there is no app/actions/orders/update.ts')
  await expect(pathsOf({ 'app/actions/orders.ts': 'export const index = () => 1' }, "resources('orders', { only: ['index', 'show'] })")).rejects.toThrow('there is no app/actions/orders/show.ts')
})

test('a mistake in the file stops the build', async () => {
  const built = async (text: string, ...lines: string[]) => prepare(await makeApp({ 'tsugo.config.ts': SERVER, 'config/routes.ts': routesOf(...(lines.length ? lines : ["resources('orders')"])), 'app/actions/orders.ts': text }))

  await expect(built('export const index = () => 1\nexport function cancel() {}')).rejects.toThrow("has the function \"cancel\", but no line in config/routes.ts names it. Write one, for example: post('/orders/:id/cancel', 'orders/cancel')")
  await expect(built('export const create = () => 1', "get('/a', 'orders/create')", "resources('other', { only: [] })")).resolves.toBeDefined()
  await expect(built('export const create = () => 1', '')).rejects.toThrow("for example: resources('orders')")
  await expect(built('export const index = 1')).rejects.toThrow('exports "index", which is not a function')
  await expect(built('export const schema = {}\nexport const create = () => 1')).rejects.toThrow('export const schemas = { create:')
  await expect(built('export const schemas = { creat: {} }\nexport const create = () => 1')).rejects.toThrow('"schemas" has "creat", but the file exports no function with this name')
  await expect(built('export const schemas = { create: {} }\nexport const create = () => 1')).rejects.toThrow('"schemas.create" must be a schema')
  await expect(built('export const schemas = 1\nexport const create = () => 1')).rejects.toThrow('"schemas" must be an object')

  const two = await makeApp({ 'tsugo.config.ts': SERVER, 'config/routes.ts': routesOf("resources('orders')"), 'app/actions/orders.ts': 'export const create = () => 1', 'app/actions/orders/create.ts': 'export default () => 1' })

  await expect(prepare(two)).rejects.toThrow('Two files are the action orders/create:\n  app/actions/orders.ts (create)\n  app/actions/orders/create.ts')
})

test('the types: each function has its schema, and http knows the answers', async () => {
  const wrong = await makeApp({ ...FILES, 'app/actions/v1/orders.ts': ORDERS.replace("export const cancel = ({ params }: Action<undefined, '/v1'>)", "export const cancel = ({ params }: Action<undefined, '/v1'> & { owner: string })") })

  await prepare(wrong)
  await expect(checkTypes(wrong)).rejects.toThrow(/orders\.ts \(cancel\)[^]*export const schemas = { cancel: z\.object\({ owner: z\.string\(\) }\) }/)

  const page = (body: string) => `import { http } from '@tsugo/core/http'\n\nexport async function send() {\n  const result = await http.post('/v1/orders', { body: ${body} })\n\n  if (result.ok) await http.patch('/v1/orders/:id', { params: { id: 'a' }, body: { amount: 1 } })\n}\n`
  const good = await makeApp({ ...FILES, 'app/lib/send.ts': page("{ product: 'tea', amount: 1 }") })

  await prepare(good)
  await checkTypes(good)

  const bad = await makeApp({ ...FILES, 'app/lib/send.ts': page("{ product: 'tea' }") })

  await prepare(bad)
  await expect(checkTypes(bad)).rejects.toThrow('amount')
})

test('tsugo routes shows the function', async () => {
  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(text => void lines.push(text))

  await runRoutes(await makeApp(FILES))

  log.mockRestore()

  expect(lines.find(line => line.startsWith('PATCH'))!.replaceAll(/ +/g, ' ')).toBe('PATCH /v1/orders/:id app/actions/v1/orders.ts (update) hooks/v1')
})

test.if(hasGo)('in Go, the file has the name of its folder', async () => {
  const order = (name: string) => `package ${name}

import "go.tsugo.dev/sdk"

type OrderContext struct {
	Client string \`json:"client"\`
	Params struct {
		ID string \`json:"id"\`
	} \`json:"params"\`
}

type CreateInput struct {
	Product string \`json:"product" validate:"required"\`
}

type Order struct {
	ID      string \`json:"id"\`
	Product string \`json:"product"\`
}

func Create(_ *tsugo.Ctx[tsugo.None], in CreateInput) (Order, error) {
	return Order{ID: "${name}", Product: in.Product}, nil
}

func CancelAll(c *tsugo.Ctx[OrderContext], _ tsugo.None) (Order, error) {
	return Order{ID: c.Values.Params.ID, Product: helper(c.Values.Client)}, nil
}

func helper(text string) string { return text }
`

  const root = await makeApp({
    ...FILES,
    'go.mod': 'module example.com/test\n\ngo 1.27\n\nrequire go.tsugo.dev/sdk v0.0.0\n\nreplace go.tsugo.dev/sdk => ./node_modules/@tsugo/core/go\n',
    'config/routes.ts': routesOf("namespace('v1', () => {", "  resources('orders')", "  resources('clients')", "  post('/orders/:id/cancel', 'orders/cancelAll')", "  post('/clients/:id/cancel', 'clients/cancelAll')", '})', "post('/contact', 'contact')"),
    'app/actions/v1/orders.ts': 'export const index = () => [1]',
    'app/actions/v1/orders/orders.go': order('orders'),
    'app/actions/v1/clients/clients.go': order('clients'),
  })

  await Bun.$`mkdir -p node_modules/@tsugo && ln -s ${`${import.meta.dir}/..`} node_modules/@tsugo/core && cp node_modules/@tsugo/core/go/go.sum . && go mod tidy`.cwd(root).quiet()

  const { ask, stop } = await serve(root)

  await checkTypes(root)

  expect(await ask('GET', '/v1/orders')).toEqual([200, [1]])
  expect(await ask('POST', '/v1/orders', { product: 'tea' })).toEqual([200, { id: 'orders', product: 'tea' }])
  expect(await ask('POST', '/v1/clients', {})).toEqual([422, { error: { code: 'invalid', fields: ['product'] } }])
  expect(await ask('POST', '/v1/clients/3/cancel')).toEqual([200, { id: '3', product: 'ana' }])
  expect(await read(root, '.tsugo/types.d.ts')).toContain('"v1/clients/cancelAll": true')

  await stop()
}, 60_000)
