import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { routes, type RouteOptions } from '@tsugo/core/config/routes'
import { setCaller } from '@tsugo/core/runtime/caller'
import { createCounter, limitFor } from '@tsugo/core/runtime/rate_limit'

import { type Files, makeApp, page, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const files: Files = {
  'tsugo.config.ts': SERVER,
  'tsconfig.json': TSCONFIG,

  'config/routes.ts': routesFile(
    "post('/orders', 'orders/create', { rate_limit: { to: 2, within: '3m' } })",
    "destroy('/orders', 'orders/destroy', { rate_limit: { to: 2, within: '3m' } })",
    "post('/plan', 'plan/create', { rate_limit: { to: 1, within: '3m' } })",
    "post('/twice', 'twice/create', { rate_limit: { to: 1, within: '3m' } })",
    "post('/free', 'free')",
  ),

  'app/hooks/plan.ts': `import type { Context } from '@tsugo/core'

const user = ({ request }: Context) => ({ user: { id: request.headers.get('x-user') ?? '0', limit: Number(request.headers.get('x-limit') ?? 3) } })
const byPlan = ({ user, rate_limit }: Context & { user: { id: string; limit: number } }) => rate_limit.set({ to: user.limit, by: user.id })

export const before = [{ action: user }, { action: byPlan }]`,

  'app/hooks/twice.ts': 'export const around = [{ action: async (_, next) => { await next(); return next() } }]',
  'app/actions/orders/create.ts': "export const schema = { '~standard': { version: 1, vendor: 'test', validate: value => value.item ? { value } : { issues: [{ message: 'is empty', path: ['item'] }] } } }\nexport default () => ({ ok: true })",
  'app/actions/orders/destroy.ts': 'export default () => ({ ok: true })',
  'app/actions/plan/create.ts': 'export default ({ user }) => ({ id: user.id })',
  'app/actions/twice/create.ts': 'export default () => ({ ok: true })',
  'app/actions/free.ts': "export default async ({ http }) => { const all = await Promise.all([1, 2, 3, 4].map(() => http.post('/orders', { body: { item: 'a' } }))); return all.map(({ status }) => status) }",
  'app/views/index.tsx': page('home'),
  'app/views/plan/index.tsx': page('plan'),
}

async function serve(all: Files = files) {
  const root = await makeApp(all)
  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { fetch, stop } = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })

  const ask = (method: string, path: string, { ip = '10.0.0.1', ...headers }: Record<string, string> = {}, body = '{"item":"a"}') =>
    fetch(setCaller(new Request(`https://example.com${path}`, { method, headers: { 'host': 'example.com', 'origin': 'https://example.com', 'content-type': 'application/json', ...headers }, ...(method !== 'GET' && { body }) }), { ip, id: 'abc' }))

  return { ask, stop }
}

const many = async (times: number, ask: () => Promise<Response>) => {
  const all: number[] = []

  for (let i = 0; i < times; i++) all.push((await ask()).status)

  return all
}

test('the route gives the limit, for each action and each address', async () => {
  const { ask, stop } = await serve()

  expect(await many(3, () => ask('POST', '/orders'))).toEqual([200, 200, 429])
  expect(await many(1, () => ask('POST', '/orders', { ip: '10.0.0.2' }))).toEqual([200])
  expect(await many(3, () => ask('DELETE', '/orders'))).toEqual([200, 200, 429])

  // It does not read the data of a refused request: this one is not valid.
  const refused = await ask('POST', '/orders', {}, '{}')

  expect(refused.status).toBe(429)
  expect(Number(refused.headers.get('retry-after'))).toBeWithin(170, 181)
  expect(await refused.json()).toEqual({ ok: false, errors: { input: [expect.stringMatching(/^Too many requests\. Try again in 3 minutes$/)] } })

  await stop()
})

test('a hook changes the number, and who the requests belong to', async () => {
  const { ask, stop } = await serve()
  const as = (user: string, limit: string, ip = '10.0.0.1') => () => ask('POST', '/plan', { 'x-user': user, 'x-limit': limit, ip })

  expect(await many(4, as('ana', '3'))).toEqual([200, 200, 200, 429])
  expect(await many(1, as('ana', '3', '10.0.0.9'))).toEqual([429])
  expect(await many(2, as('bia', '1'))).toEqual([200, 429])
  expect(await many(5, as('max', 'Infinity'))).toEqual([200, 200, 200, 200, 200])
  expect(await many(1, as('out', '0'))).toEqual([429])

  // The same hook also runs for the page of the area, and a page has no limit.
  expect(await many(3, () => ask('GET', '/plan', { 'x-user': 'out', 'x-limit': '0' }))).toEqual([200, 200, 200])

  await stop()
})

test('a wrong number in a hook is an error, and never an open action', async () => {
  const { ask, stop } = await serve()
  const error = console.error

  console.error = () => {}

  expect((await ask('POST', '/plan', { 'x-limit': 'many' })).status).toBe(500)

  console.error = error

  await stop()
})

test('an "around" hook that tries again counts one time, and the app itself never counts', async () => {
  const { ask, stop } = await serve()

  expect(await many(2, () => ask('POST', '/twice'))).toEqual([200, 429])
  expect(await (await ask('POST', '/free')).json()).toEqual([200, 200, 200, 200])
  expect(await many(2, () => ask('POST', '/orders'))).toEqual([200, 200])

  await stop()
})

test('a form goes back to its page', async () => {
  const { ask, stop } = await serve()

  await many(2, () => ask('POST', '/orders'))

  const refused = await ask('POST', '/orders', { 'content-type': 'application/x-www-form-urlencoded', 'accept': 'text/html', 'referer': 'https://example.com/' }, 'item=a')

  expect([refused.status, refused.headers.get('location')]).toEqual([303, '/'])

  await stop()
})

test('dev says that a limit without a time does nothing', async () => {
  const hints: string[] = []

  const root = await makeApp({ ...files, 'config/routes.ts': routesFile("post('/plan', 'plan/create')", "post('/orders', 'orders/create')", "destroy('/orders', 'orders/destroy')", "post('/twice', 'twice/create')", "post('/free', 'free')") })
  const dev = await createDev(root, ({ hint }) => void (hint && hints.push(hint)))
  const answer = await dev.fetch(new Request('http://localhost/plan', { method: 'POST', headers: { origin: 'http://localhost' } }))

  expect(answer.status).toBe(200)
  expect(hints.join()).toContain('gave a limit to POST /plan, but no time')

  await dev.close()
})

test.each([
  [{ to: 0, within: '3m' }, '"to" has the value "0"'],
  [{ to: 1.5, within: '3m' }, '"to" has the value "1.5"'],
  [{ to: Infinity, within: '3m' }, 'cannot be Infinity'],
  [{ to: 10 }, '"within" has the value "undefined"'],
  [{ to: 10, within: '3 minutes' }, "'30s', '3m', '1h', '1d'"],
  [{ to: 10, within: '0m' }, 'is not a time'],
  [{ times: 10, within: '3m' }, 'has "times". It can have "to" and "within"'],
])('a wrong line of config/routes.ts says what is wrong: %p', (rate_limit, message) => {
  expect(() => routes(({ post }) => post('/orders', 'orders/create', { rate_limit } as unknown as RouteOptions))).toThrow(message)
})

test('the window starts with the first request, and the next one starts after its end', () => {
  let time = 0

  const count = createCounter(() => time)
  const limit = { to: 2, within: 1000 }

  expect([count('a', limit), count('a', limit), count('a', limit)]).toEqual([0, 0, 1000])

  time = 999

  expect(count('a', limit)).toBe(1)

  time = 1000

  expect([count('a', limit), count('a', limit), count('a', limit)]).toEqual([0, 0, 1000])
})

test('many addresses do not fill the memory: the oldest one goes away', () => {
  let time = 0

  const count = createCounter(() => time, 3)
  const limit = { to: 1, within: 1000 }

  for (const name of ['a', 'b', 'c', 'd']) count(name, limit)

  expect([count('c', limit), count('d', limit), count('a', limit)]).toEqual([1000, 1000, 0])

  time = 120_000

  expect(count('d', limit)).toBe(0)
})

test('what a hook does not name stays as the route says', () => {
  const { chosen, rateLimit } = limitFor({ to: 10, within: 1000 })

  rateLimit.set({ by: 7 })
  rateLimit.set({ to: 20, by: undefined })

  expect(chosen).toEqual({ to: 20, within: 1000, by: 7 })

  rateLimit.set({ within: '1h' })

  expect(chosen.within).toBe(3_600_000)
})

test('the largest body of a route is not for the app itself, also when the address has a DELETE', async () => {
  const { ask, stop } = await serve({
    ...files,
    'tsugo.config.ts': SERVER.replace("output: 'server'", "output: 'server', maxBody: '1kb'"),
    'app/actions/free.ts': "export default async ({ http }) => (await http.post('/orders', { body: { item: 'a'.repeat(5000) } })).status",
  })

  expect(await (await ask('POST', '/free')).json()).toBe(200)
  expect((await ask('POST', '/orders', {}, JSON.stringify({ item: 'a'.repeat(5000) }))).status).toBe(413)

  await stop()
})

test('the types of the build know the limit, in the route and in a hook', async () => {
  const byPlan = (by: string) => `import type { Context } from '@tsugo/core'

function byPlan({ user, rate_limit }: Context & { user: { id: string; ordersPerMinute: number } }) {
  rate_limit.set({ to: user.ordersPerMinute, within: '1m', by: ${by} })
}

export const before = [{ action: byPlan }]`

  const root = await makeApp({
    'tsugo.config.ts': SERVER,
    'tsconfig.json': TSCONFIG,
    'config/routes.ts': routesFile("post('/orders', 'orders/create', { rate_limit: { to: 10, within: '3m' } })"),
    'app/hooks/index.ts': "export const before = [{ action: () => ({ user: { id: 'a', ordersPerMinute: 5 } }) }]",
    'app/hooks/orders.ts': byPlan('user.id'),
    'app/actions/orders/create.ts': 'export default () => ({ ok: true })',
    'app/views/index.tsx': page('home'),
  })

  await prepare(root)
  await checkTypes(root)

  await Bun.write(`${root}/app/hooks/orders.ts`, byPlan('user'))
  await expect(checkTypes(root)).rejects.toThrow('is not assignable to type')
})
