import { afterAll, expect, test } from 'bun:test'

import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { type Groups, routes, type Verbs } from '@tsugo/core/config/routes'

import { makeApp, removeApps, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const linesOf = (draw: (verbs: Verbs & Groups) => void) => routes(draw).map(({ method, path, action }) => `${method} ${path} ${action}`)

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
