import { afterAll, expect, spyOn, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { runRoutes } from '@tsugo/core/cli/routes'
import { type Groups, routes, type Verbs } from '@tsugo/core/config/routes'

import { type Files, makeApp, page, read, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const linesOf = (draw: (verbs: Verbs & Groups) => void) => routes(draw).actions.map(({ method, path, action }) => `${method} ${path} ${action}`)

test('resources and resource', () => {
  expect(linesOf(({ resources }) => resources('orders'))).toEqual(['POST /orders orders/create', 'PATCH /orders/:id orders/update', 'DELETE /orders/:id orders/destroy'])
  expect(linesOf(({ resources }) => resources('orders', { only: ['index', 'show'] }))).toEqual(['GET /orders orders/index', 'GET /orders/:id orders/show'])
  expect(linesOf(({ resources }) => resources('orders', { except: ['destroy', 'update'] }))).toEqual(['POST /orders orders/create'])
  expect(linesOf(({ resource }) => resource('profile', { only: ['show', 'update'] }))).toEqual(['GET /profile profile/show', 'PATCH /profile profile/update'])

  expect(() => linesOf(({ resource }) => resource('profile', { only: ['index' as 'show'] }))).toThrow('"profile" cannot have "index". It can have: show, create')
  expect(() => linesOf(({ resources }) => resources('orders', { except: ['new' as 'show'] }))).toThrow('"orders" cannot have "new"')
})

test('namespace and scope, one in the other', () => {
  const lines = linesOf(({ get, post, namespace, scope, resources }) => {
    namespace('admin', () => {
      post('/', 'enter')

      scope('/v1', () => resources('users', { only: ['update'] }))

      namespace('reports', () => get('/:id', 'one'))
    })

    scope('/orders/:order', () => post('/items', 'items/add'))

    post('/', 'last')
  })

  expect(lines).toEqual(['POST /admin admin/enter', 'PATCH /admin/v1/users/:id admin/users/update', 'GET /admin/reports/:id admin/reports/one', 'POST /orders/:order/items items/add', 'POST / last'])
})

const appWith = (line: string) => makeApp({
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': `import { routes } from '@tsugo/core'\n\nexport default routes(({ post, resources, namespace }) => {\n  resources('orders', { only: ['create'] })\n  namespace('admin', () => { ${line} })\n})\n`,
  'app/actions/orders/create.ts': 'export default () => 1',
  'app/actions/admin/users/block.ts': 'export default () => 1',
})

test('the names in a namespace have types, and the file must exist', async () => {
  const good = await appWith("post('/users/:id/block', 'users/block')")
  const { manifest } = await prepare(good)

  await checkTypes(good)

  expect(manifest.actions.map(({ method, path, file }) => [method, path, file])).toEqual([
    ['POST', '/admin/users/:id/block', 'app/actions/admin/users/block.ts'],
    ['POST', '/orders', 'app/actions/orders/create.ts'],
  ])

  await expect(prepare(await appWith("resources('users', { only: ['destroy'] })"))).rejects.toThrow('there is no app/actions/admin/users/destroy.ts')

  const wrong = await appWith("post('/x', 'users/block'); const name = () => post('/x', 'users/blok')")

  await prepare(wrong)
  await expect(checkTypes(wrong)).rejects.toThrow('users/blok')
})

const fileOf = (...lines: string[]) => routesFile(...lines).replace('destroy }', 'destroy, resources, scope, redirect, subdomain }')
const echo = 'export default ({ params }) => params'
const id = '0b8f6a3e-1c1d-4b7e-9a55-0d6f5f1c2a33'

/** Asks one host of the app, as a browser does. The answer can be a page, JSON or an address. */
async function serve(files: Files, config = SERVER) {
  const root = await makeApp({ 'tsugo.config.ts': config, 'app/views/index.tsx': page('home'), ...files })
  const { config: loaded, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config: loaded }, root, { SESSION_SECRET: SECRET })

  const ask = (address: string, init: RequestInit = {}) => server.fetch(new Request(`https://${address}`, { ...init, headers: { host: address.split('/')[0]!, ...init.headers } }))

  return { ask, root, stop: server.stop }
}

test('constraints: another format is a 404, and nothing runs', async () => {
  const { ask, stop } = await serve({
    'config/routes.ts': fileOf(
      "patch('/orders/:id', 'orders', { constraints: { id: 'uuid' } })",
      "destroy('/orders/:order', 'gone', { constraints: { order: 'number' } })",
      "get('/months/:month', 'month', { constraints: { month: /\\d{4}-\\d{2}|now/gm } })",
      "scope('/v1', { constraints: { id: 'number' } }, () => { resources('items', { only: ['index', 'show'] }) })",
      "resources('tags', { only: ['show', 'index'], constraints: { id: /[a-z]+/i } })",
    ),
    'app/hooks/orders.ts': 'export const before = [{ action: ({ params }) => { if (params.id === "abc") throw new Error("the hook ran") } }]',
    ...Object.fromEntries(['orders', 'gone', 'month', 'items/index', 'items/show', 'tags/index', 'tags/show'].map(name => [`app/actions/${name}.ts`, echo])),
  })

  const status = async (method: string, path: string) => (await ask(`example.com${path}`, { method })).status

  expect(await status('PATCH', `/orders/${id}`)).toBe(200)
  expect(await status('PATCH', `/orders/${id.toUpperCase()}`)).toBe(200)

  for (const wrong of ['abc', `${id}x`, `x${id}`, `${id}%0Ax`, `x%0A${id}`]) expect([wrong, await status('PATCH', `/orders/${wrong}`)]).toEqual([wrong, 404])

  // The address exists for DELETE with a number only.
  expect([await status('DELETE', '/orders/7'), await status('PATCH', '/orders/7'), await status('DELETE', `/orders/${id}`)]).toEqual([200, 405, 405])

  for (const [month, wanted] of [['2026-12', 200], ['now', 200], ['2026-1', 404], ['nowx', 404], ['2026-12%0Aa', 404]] as const) {
    expect([month, await status('GET', `/months/${month}`)]).toEqual([month, wanted])
  }

  expect([await status('GET', '/v1/items'), await status('GET', '/v1/items/5'), await status('GET', '/v1/items/a')]).toEqual([200, 200, 404])
  expect([await status('GET', '/tags'), await status('GET', '/tags/New'), await status('GET', '/tags/5')]).toEqual([200, 200, 404])
  expect(await (await ask('example.com/months/x', { headers: { accept: 'text/html' } })).text()).toContain('<html')

  await stop()
})

test('*path has the rest of the address, after all the other routes', async () => {
  const { ask, stop } = await serve({
    'config/routes.ts': fileOf("get('/files/*path', 'file')", "get('/files/:id', 'one')", "post('/*all', 'all')"),
    'app/actions/file.ts': echo,
    'app/actions/one.ts': 'export default ({ params }) => ({ one: params.id })',
    'app/actions/all.ts': echo,
    'app/views/files/new.tsx': page('new'),
    'app/views/call.tsx': 'export const load = async ({ http }) => (await http.get("/files/*path", { params: { path: "a b/c?.txt" } })).data\nexport default ({ path }) => <p>{path}</p>',
  })

  const json = async (path: string, method = 'GET') => (await ask(`example.com${path}`, { method })).json()

  expect(await json('/files/a/b%20c/d.txt')).toEqual({ path: 'a/b c/d.txt' })
  expect(await json('/files/a')).toEqual({ one: 'a' })
  expect(await json('/x/y', 'POST')).toEqual({ all: 'x/y' })
  expect(await (await ask('example.com/files/new')).text()).toContain('new')
  expect(await (await ask('example.com/call')).text()).toContain('a b/c?.txt')
  expect((await ask('example.com/files')).status).not.toBe(200)

  await stop()
})

test('redirect: parameters, query, status, and never another site', async () => {
  const { ask, stop } = await serve({
    'config/routes.ts': fileOf(
      "redirect('/old', '/new')",
      "redirect('/posts/:id', '/blog/:id', { status: 302, constraints: { id: 'number' } })",
      "redirect('/code', 'https://github.com:443/tsugohq?tab=a')",
      "redirect('/go/*path', '/*path')",
      "redirect('/one/:to', '/:to')",
      "scope('/v1', () => { redirect('/docs', '/docs') })",
    ),
  })

  const to = async (path: string, init?: RequestInit) => {
    const response = await ask(`example.com${path}`, init)

    return [response.status, response.headers.get('location')]
  }

  expect(await to('/old?utm=a&b=1')).toEqual([301, '/new?utm=a&b=1'])
  expect(await to('/old', { method: 'HEAD' })).toEqual([301, '/new'])
  expect(await to('/old', { method: 'POST' })).toEqual([405, null])
  expect(await to('/posts/7')).toEqual([302, '/blog/7'])
  expect(await to('/posts/x')).toEqual([404, null])
  expect(await to('/code?tab=b')).toEqual([301, 'https://github.com:443/tsugohq?tab=a'])
  expect(await to('/go/a/b%20c')).toEqual([301, '/a/b%20c'])
  expect(await to('/v1/docs')).toEqual([301, '/docs'])

  for (const path of ['/go//evil.com', '/go/%2Fevil.com', '/go/%2F%2Fevil.com', '/go/%5Cevil.com', '/one/%2Fevil.com', '/one/%5Cevil.com', '/go/https:%2F%2Fevil.com', '/go/a%0D%0Ax:1']) {
    const [, address] = await to(path)

    if (address) expect([path, new URL(String(address), 'https://example.com').host]).toEqual([path, 'example.com'])
  }

  await stop()
})

const admin: Files = {
  'config/routes.ts': fileOf("subdomain('admin', () => { post('/users/:id/block', 'users/block'); redirect('/old', '/users') })", "subdomain('api')", "post('/in', 'in')"),
  'app/hooks/admin.ts': 'export const before = [{ action: ({ request }) => request.headers.get("x-admin") ? {} : new Response("no", { status: 401 }) }]',
  'app/views/[page].tsx': 'export const load = ({ params }) => params\nexport default ({ page }) => <p>main {page}</p>',
  'app/views/stats.tsx': 'export const load = ({ http }) => http.get("/api/orders")\nexport default ({ data }) => <p>{data.name}</p>',
  'app/views/admin/index.tsx': 'export const load = ({ url }) => ({ url })\nexport default ({ url }) => <p>panel {url}</p>',
  'app/views/admin/users/[id].tsx': 'export const load = ({ params }) => params\nexport default ({ id }) => <p>user {id}</p>',
  'app/actions/admin/users/block.ts': echo,
  'app/actions/api/orders.ts': 'export default () => ({ name: "orders of the api" })',
  'app/actions/in.ts': 'export default ({ session }) => { session.set("id", 1) }',
}

test('a subdomain shows its folder, and the main site does not', async () => {
  const { ask, root, stop } = await serve(admin, SERVER.replace('example.com', 'www.example.com'))
  const headers = { 'x-admin': '1' }

  const text = async (address: string, init: RequestInit = { headers }) => {
    const response = await ask(address, init)

    return `${response.status} ${response.headers.get('location') ?? (await response.text()).replaceAll(/<!-- -->|<[^>]*>/g, '')}`
  }

  expect(await text('admin.example.com')).toEndWith('200 panel https://admin.example.com')
  expect(await text('admin.example.com/users/7')).toEndWith('200 user 7')
  expect(await text('admin.localhost:3000/users/7')).toEndWith('200 user 7')
  expect(await text('ADMIN.example.com/users/7')).toEndWith('200 user 7')
  expect(await text('admin.example.com/users/7/?a=1')).toBe('307 /users/7?a=1')
  expect(await text('admin.example.com/old')).toBe('301 /users')
  expect(await text('admin.example.com/users/7/block', { method: 'POST', headers })).toBe('200 {"id":"7"}')

  // http uses the complete address, and a page goes to the short one.
  expect(await text('admin.example.com/admin/users/7/block', { method: 'POST', headers })).toBe('200 {"id":"7"}')
  expect(await text('admin.example.com/admin/users/7?a=1')).toBe('307 /users/7?a=1')

  // The hook of the folder protects each address.
  for (const path of ['', '/users/7', '/admin/users/7/block', '/users/7/block']) {
    expect([path, (await ask(`admin.example.com${path}`, { method: path.endsWith('block') ? 'POST' : 'GET' })).status]).toEqual([path, 401])
  }

  // Each host has only its own routes.
  expect(await text('example.com/admin/users/7')).toStartWith('404')
  expect(await text('example.com/%61dmin/users/7')).toStartWith('404')
  expect(await text('example.com/users/7')).toStartWith('404')
  expect(await text('example.com/admin/users/7/block', { method: 'POST', headers })).toStartWith('404')
  expect(await text('admin.example.com/about')).toStartWith('404')
  expect(await text('admin.example.com/in', { method: 'POST', headers })).toStartWith('404')
  expect(await text('example.com/about')).toEndWith('200 main about')
  expect(await text('admin.evil.com/about')).toEndWith('200 main about')
  expect(await text('api.example.com/orders')).toBe('200 {"name":"orders of the api"}')
  expect(await text('api.example.com/')).toStartWith('404')

  // The server itself can call an action of a subdomain.
  expect(await text('example.com/stats')).toEndWith('200 orders of the api')

  const post = (site: string, origin: string) => ask('admin.example.com/users/7/block', { method: 'POST', headers: { ...headers, 'sec-fetch-site': site, origin } })

  expect((await post('same-origin', 'https://admin.example.com')).status).toBe(200)
  expect((await post('same-site', 'https://example.com')).status).toBe(403)
  expect((await ask('example.com/in', { method: 'POST' })).headers.getSetCookie()[0]).not.toContain('Domain')

  const lines: string[] = []
  const log = spyOn(console, 'log').mockImplementation(line => void lines.push(line.replaceAll(/ +/g, ' ')))

  await runRoutes(root)

  log.mockRestore()

  expect(lines).toContain('GET admin./ app/views/admin/index.tsx hooks/admin')
  expect(lines).toContain('POST admin./users/:id/block app/actions/admin/users/block.ts hooks/admin')
  expect(lines).toContain('GET admin./old 301 to /users')

  await stop()
})

test('dev has the subdomains at admin.localhost, and a sitemap has only the main site', async () => {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, 'tsconfig.json': TSCONFIG, 'config/routes.ts': fileOf("subdomain('admin')"), 'app/views/index.tsx': page('home'), 'app/views/admin/index.tsx': page('panel') })
  const dev = await createDev(root, () => {})

  expect(await (await dev.fetch(new Request('http://admin.localhost:3000/'))).text()).toContain('panel')
  expect((await dev.fetch(new Request('http://localhost:3000/admin'))).status).toBe(404)

  await dev.close()
  await build(root)

  expect(await read(root, 'out/public/sitemap.xml')).not.toContain('admin')
}, 60000)

test.each([
  ["patch('/a/:id', 'a', { constraints: { idd: 'uuid' } })", 'has "idd", but /a/:id has no :idd'],
  ["patch('/a/:id', 'a', { constraints: { id: 'date' } })", "must be a RegExp, 'uuid' or 'number'"],
  ["scope('/v1', { constraints: { id: 'uuid' } }, () => { post('/a', 'a') })", 'no line in the group has :id'],
  ["get('/*path/a', 'a')", 'is not a valid address'],
  ["get('/:path/*path', 'a')", 'is not a valid address'],
  ["redirect('/old', 'new')", 'It must start with "/" or "https://"'],
  ["redirect('/old', '//evil.com')", 'It must start with "/" or "https://"'],
  ["redirect('/old', '/new/:id')", '/old has no "id"'],
  ["redirect('/', '/new')", 'app/views/index.tsx and a redirect in config/routes.ts both answer GET /'],
  ["redirect('/x', '/new'); get('/x', 'a')", 'Two files have the address GET /x'],
  ["subdomain('admin')", 'there is nothing in app/views/admin or app/actions/admin'],
  ["subdomain('www')", 'is not a valid name for a subdomain'],
  ["scope('/v1', () => { subdomain('a') })", 'cannot be in a different group'],
])('the app stops: %s', async (line, message) => {
  const root = await makeApp({ 'tsugo.config.ts': SERVER, 'config/routes.ts': fileOf(line), 'app/views/index.tsx': page('home'), 'app/actions/a.ts': echo })

  await expect(prepare(root)).rejects.toThrow(message)
})

test('the constraints of the Rails guide', async () => {
  const { ask, stop } = await serve({
    'config/routes.ts': fileOf(
      "get('/users/:id', 'show', { constraints: { id: /\\d+/ } })",
      "resources('photos', { only: ['show'], constraints: { id: /[A-Z]{2}\\d+/ } })",
      "get('/domains/:name', 'show', { constraints: { name: /[^/]+/ } })",
    ),
    'app/actions/show.ts': echo,
    'app/actions/photos/show.ts': echo,
  })

  const status = async (path: string) => (await ask(`example.com${path}`)).status

  expect([await status('/users/42'), await status('/users/ana')]).toEqual([200, 404])
  expect([await status('/photos/AB12'), await status('/photos/ab12'), await status('/photos/12')]).toEqual([200, 404, 404])
  expect(await (await ask('example.com/domains/www.tsugo.dev')).json()).toEqual({ name: 'www.tsugo.dev' })

  await stop()
})
