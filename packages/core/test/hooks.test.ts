import { afterAll, expect, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { type HookSet, joinHooks, NO_HOOKS, runHooks } from '@tsugo/core/runtime/hooks'

import { type Files, makeApp, removeApps, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const ORDERS = `
import type { Action, Context } from '@tsugo/core'

type Order = { id: string }

const mark = (name: string) => ({ response }: Context) => response.headers.append('x-ran', name)

const loadOrder = ({ params, response }: Context) => {
  response.headers.append('x-ran', 'load')

  return params.id === '0' ? new Response(null, { status: 404 }) : { order: { id: params.id! } }
}

const onlyAdmin = ({ request }: Context) => (request.headers.has('x-admin') ? undefined : new Response(null, { status: 403 }))

export const before = [
  { action: mark('all') },
  { action: loadOrder, except: ['index', 'create'] },
  { action: onlyAdmin, only: ['destroy'] },
  { action: mark('full'), only: ['show'], if: ({ query }: Context) => query.has('full') },
  { action: mark('loud'), unless: async ({ query }: Context) => query.has('quiet') },
]

export const after = [{ action: (_: Context, response: Response) => response.headers.append('x-ran', 'after'), only: ['index'] }]

export const around = [
  {
    action: async ({ response }: Context, next: () => Promise<Response>) => {
      response.headers.append('x-ran', 'around')

      return next()
    },
    only: ['create'],
  },
]

export const rescue = [{ action: () => new Response('rescued', { status: 409 }), only: ['create'] }]

export const index = () => []

export const show = ({ order }: Action & { order: Order }) => order

export function create({ query }: Action): object {
  if (query.has('fail')) throw new Error('known')

  return {}
}

export const destroy = ({ order }: Action & { order: Order }) => ({ gone: order.id })
`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ resources }) => resources('orders'))\n",
  'app/actions/orders.ts': ORDERS,
}

const withOrders = (from: string, to: string): Files => {
  expect(ORDERS).toContain(from)

  return { ...FILES, 'app/actions/orders.ts': ORDERS.replace(from, to) }
}

async function serve(files: Files) {
  const root = await makeApp(files)
  const { entry, manifest, config, assets } = await prepare(root)
  const { modules } = await import(entry)
  const { fetch, stop } = await createServer({ modules, manifest, config, assets }, root, { SESSION_SECRET: SECRET })

  return { root, stop, ask: (method: string, path: string, headers = {}) => fetch(new Request(`https://example.com${path}`, { method, headers })) }
}

test('a hook is for all the functions, or for those of "only", "except", "if" and "unless"', async () => {
  const { root, ask, stop } = await serve(FILES)

  await checkTypes(root)

  const of = async (method: string, path: string, headers = {}) => {
    const response = await ask(method, path, headers)

    return [response.status, response.headers.get('x-ran'), await response.text()]
  }

  expect(await of('GET', '/orders')).toEqual([200, 'all, loud, after', '[]'])
  expect(await of('GET', '/orders?quiet')).toEqual([200, 'all, after', '[]'])
  expect(await of('POST', '/orders')).toEqual([200, 'around, all, loud', '{}'])
  expect(await of('POST', '/orders?fail')).toEqual([409, 'around, all, loud', 'rescued'])

  expect(await of('GET', '/orders/7')).toEqual([200, 'all, load, loud', '{"id":"7"}'])
  expect(await of('GET', '/orders/7?full')).toEqual([200, 'all, load, full, loud', '{"id":"7"}'])
  expect(await of('GET', '/orders/0')).toEqual([404, 'all, load', ''])

  expect(await of('DELETE', '/orders/7')).toEqual([403, 'all, load', ''])
  expect(await of('DELETE', '/orders/7', { 'x-admin': '1' })).toEqual([200, 'all, load, loud', '{"gone":"7"}'])

  await stop()
})

test('a wrong name stops the build', async () => {
  for (const [from, to, message] of [
    ["only: ['destroy']", "only: ['destory']", '"only" has "destory", but the file exports no function with this name. It has: '],
    ["except: ['index', 'create']", "except: ['list']", '"except" has "list"'],
    ["only: ['destroy']", 'only: []', '"only" must be a list of names'],
    ["only: ['destroy']", "only: 'destroy'", '"only" must be a list of names'],
    ["only: ['destroy']", "only: ['destroy'], except: ['show']", 'has "only" and "except" in the same hook'],
  ] as const) {
    await expect(serve(withOrders(from, to))).rejects.toThrow(message)
  }
})

test('the types know what a hook gives', async () => {
  const wrong = async (files: Files) => {
    const root = await makeApp(files)

    await prepare(root)

    return checkTypes(root).then(() => '', String)
  }

  // With a condition, the value can be missing.
  expect(await wrong(withOrders("except: ['index', 'create'] }", "except: ['index', 'create'], if: ({ query }: Context) => query.has('full') }"))).toContain("Type 'undefined' is not assignable to type 'Order'")
  expect(await wrong(withOrders('action: loadOrder', "action: mark('none')"))).toContain("Property 'order' is missing")

  // TypeScript knows the names only with "as const".
  const index = 'export const index = ({ order }: Action & { order: Order }) => [order]'
  const asking = withOrders('export const index = () => []', index)

  expect(await wrong(asking)).toBe('')

  const fixed = asking['app/actions/orders.ts']!.replace("query.has('quiet') },\n]", "query.has('quiet') },\n] as const")

  expect(await wrong({ ...asking, 'app/actions/orders.ts': fixed })).toContain("Property 'order' is missing")
  expect(await wrong({ ...asking, 'app/actions/orders.ts': fixed.replace(index, 'export const index = () => []') })).toBe('')
})

test('the same function runs one time, and a condition that is false does not stop it in another line', async () => {
  const ran: string[] = []
  const check = () => void ran.push('check')
  const wrap = (_: unknown, next: () => Promise<Response>) => (ran.push('wrap'), next())
  const run = (...parts: Array<Partial<HookSet>>) => runHooks(joinHooks(parts), {}, async () => new Response('ok'))

  await run({ before: [{ action: check }], around: [{ action: wrap }], after: [{ action: check }] }, { before: [{ action: check }], around: [{ action: wrap }], after: [{ action: check }] })

  expect(ran.splice(0)).toEqual(['wrap', 'check', 'check'])

  await run({ before: [{ action: check, if: () => false }], around: [{ action: wrap, unless: () => true }] }, { before: [{ action: check }], around: [{ action: wrap }] })

  expect(ran.splice(0)).toEqual(['wrap', 'check'])

  // The condition sees what the line above gave.
  await run({ before: [{ action: () => ({ user: 'ana' }) }, { action: check, if: ({ user }) => user === 'ana' }] })

  expect(ran.splice(0)).toEqual(['check'])
})

test('an "around" that tries again does not go past a hook that stopped the first time', async () => {
  const stop = () => new Response(null, { status: 401 })
  const again = async (_: unknown, next: () => Promise<Response>) => ((await next()).ok ? new Response('open') : next())
  const handler = async () => new Response('secret')

  expect((await runHooks({ ...NO_HOOKS, around: [{ action: again }], before: [{ action: stop }] }, {}, handler)).status).toBe(401)
  expect((await runHooks({ ...NO_HOOKS, around: [{ action: again }, { action: stop }] }, {}, handler)).status).toBe(401)
})

test('a condition with an error does not open the page', async () => {
  const broken = { action: () => {}, if: () => { throw new Error('no database') } }

  await expect(runHooks({ ...NO_HOOKS, before: [broken] }, {}, async () => new Response('secret'))).rejects.toThrow('no database')
})
