import { afterAll, expect, test } from 'bun:test'

import { describeAll } from '@tsugo/core/build/describe_child'
import { readApp } from '@tsugo/core/build/read'
import { loadConfig } from '@tsugo/core/config/load'
import type { ActionShape } from '@tsugo/core/plugin'

import { type Files, makeApp, makeGoApp, page, removeApps, routesFile, SERVER, TSCONFIG, writeFiles } from '@test/app'

afterAll(removeApps)

/** What a plugin gets when it asks for these addresses. */
async function ask(root: string, ...addresses: string[]): Promise<Record<string, ActionShape>> {
  const config = await loadConfig(root)
  let found: ActionShape[] = []

  config.plugins = [{
    name: 'test',

    pages: {
      async make(_, app) {
        found = await app.actions(addresses)

        return []
      },
    },
  }]

  await readApp(root, config)

  return Object.fromEntries(found.map(shape => [`${shape.method} ${shape.path}`, shape]))
}

const text = { type: 'string' }
const number = { type: 'number' }

const TYPES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'app/views/index.tsx': page('Home'),
  'config/routes.ts': routesFile("post('/api/all', 'api/all')", "get('/api/users/:id', 'api/users/show', { constraints: { id: 'number' } })", "post('/api/date', 'api/many/date')", "get('/api/own', 'api/many/own')", "get('/api/part', 'api/many/part')", "get('/other', 'other')"),

  'app/actions/api/all.ts': `
type Tree = { name: string; children: Tree[]; up: Tree | null }

export default async function all() {
  return {} as {
    text: string
    maybe?: number
    none: string | null
    yes: boolean
    fixed: 'a'
    fixedOrNull: 'a' | null
    state: 'open' | 'paid'
    level: 1 | 2 | null
    mixed: string | number
    when: Date
    code: \`order-\${string}\`
    pair: [string, number]
    list: Array<{ id: string }>
    map: Record<string, number>
    any: any
    tree: Tree
  }
}
`,

  'app/actions/api/users/show.ts': "import { type Action, notFound } from '@tsugo/core'\n\nexport default ({ params }: Action) => (params.id === '1' ? { id: params.id } : notFound())",

  'app/actions/api/many.tsx': `
import { type Action, redirect } from '@tsugo/core'
import { z } from 'zod'

export const schemas = { date: z.object({ from: z.date(), photo: z.file().optional() }) }

export function date({ input }: Action<typeof schemas.date>) {
  console.log(input.from)
}

export const own = () => redirect('/')
export const part = () => <p>Hi</p>
`,

  'app/actions/other.ts': 'export default () => 1',
}

test('the type of each value becomes JSON Schema', async () => {
  const actions = await ask(await makeApp(TYPES), '/api/*')
  const { output, isEmpty, input } = actions['POST /api/all']!
  const { properties, required } = output as { properties: Record<string, unknown>; required: string[] }

  expect(Object.keys(actions).sort()).toEqual(['GET /api/own', 'GET /api/part', 'GET /api/users/:id', 'POST /api/all', 'POST /api/date'])
  expect([isEmpty, input]).toEqual([false, undefined])

  expect(properties).toEqual({
    text,
    maybe: number,
    none: { type: ['string', 'null'] },
    yes: { type: 'boolean' },
    fixed: { type: 'string', const: 'a' },
    fixedOrNull: { anyOf: [{ type: 'string', const: 'a' }, { type: 'null' }] },
    state: { type: 'string', enum: expect.arrayContaining(['open', 'paid']) },
    level: { type: ['number', 'null'], enum: [1, 2, null] },
    mixed: { anyOf: [text, number] },
    when: text,
    code: text,
    pair: { type: 'array', items: { anyOf: [text, number] } },
    list: { type: 'array', items: { type: 'object', properties: { id: text }, required: ['id'] } },
    map: { type: 'object', additionalProperties: number },
    any: {},
    tree: { type: 'object', properties: { name: text, children: { type: 'array', items: { type: 'object' } }, up: { type: ['object', 'null'] } }, required: ['name', 'children', 'up'] },
  })

  expect(required).not.toContain('maybe')

  expect(actions['GET /api/users/:id']).toMatchObject({ params: { id: '\\d+' }, output: { type: 'object', properties: { id: text } } })
  expect(actions['GET /api/own']).toMatchObject({ isEmpty: false })
  expect(actions['GET /api/own']!.output ?? actions['GET /api/part']!.output).toBeUndefined()

  // JSON Schema has no date, so the type gives it.
  expect(actions['POST /api/date']).toMatchObject({ isEmpty: true, input: { type: 'object', properties: { from: { type: 'string', format: 'date-time' }, photo: { format: 'binary' } }, required: ['from'] } })
})

test('a change in a file is there the next time, and a file that does not start says its name', async () => {
  const root = await makeApp({ ...TYPES, 'app/actions/other.ts': "import { z } from 'zod'\n\nexport const schema = z.object({ a: z.string() })\n\nexport default () => 1" })

  expect((await ask(root, '/other'))['GET /other']!.input).toMatchObject({ properties: { a: text } })

  await writeFiles(root, { 'app/actions/other.ts': "import { z } from 'zod'\n\nexport const schema = z.object({ b: z.string().max(3) })\n\nexport default () => 'x'" })

  expect((await ask(root, '/other'))['GET /other']).toMatchObject({ input: { properties: { b: { maxLength: 3 } } }, output: text })

  await writeFiles(root, { 'app/actions/other.ts': "throw new Error('no key')\n\nexport default () => 1" })

  expect(ask(root, '/other')).rejects.toThrow('tsugo cannot describe the actions:\n  app/actions/other.ts does not start: no key')
  expect(await ask(root, '/nothing/*')).toEqual({})
})

test('without TypeScript 7, it says what to install', async () => {
  const root = await makeApp(TYPES)
  const resolve = Bun.resolveSync

  Bun.resolveSync = () => {
    throw new Error('not there')
  }

  await expect(ask(root, '/api/*').finally(() => { Bun.resolveSync = resolve })).rejects.toThrow('pnpm add -D typescript@7')
})

test('the program for the other process gives the same in this one', async () => {
  const root = await makeApp(TYPES)

  await ask(root, '/api/all')

  const [all] = await describeAll({ root, compiler: Bun.resolveSync('typescript/async', root), actions: [{ file: 'app/actions/api/all.ts' }] })

  expect(all!.output).toMatchObject({ type: 'object', properties: { text } })
})

test('Go says its own types', async () => {
  const root = await makeGoApp({
    'tsconfig.json': TSCONFIG,
    'tsugo.config.ts': SERVER,
    'app/views/index.tsx': page('Home'),
    'config/routes.ts': routesFile("post('/api/orders', 'api/orders')", "destroy('/api/orders/:id', 'api/remove')"),
    'app/actions/api/orders.go': `
package api

import "go.tsugo.dev/sdk"

type OrdersInput struct {
	Total float64           \`json:"total" validate:"required"\`
	State string            \`json:"state" validate:"oneof=open paid"\`
	Note  *string           \`json:"note"\`
	Tags  map[string]string \`json:"tags,omitempty"\`
}

type Item struct {
	Name string \`json:"name"\`
}

type OrdersOutput struct {
	Items []Item \`json:"items"\`
	Any   any    \`json:"any"\`
}

func Orders(c *tsugo.Ctx[tsugo.None], in OrdersInput) (OrdersOutput, error) {
	return OrdersOutput{}, nil
}
`,
    'app/actions/api/remove.go': `
package api

import "go.tsugo.dev/sdk"

func Remove(c *tsugo.Ctx[tsugo.None], in tsugo.None) (tsugo.None, error) {
	return tsugo.None{}, nil
}
`,
  })

  const { 'POST /api/orders': orders, 'DELETE /api/orders/:id': remove } = await ask(root, '/api/*')

  expect(orders!.input).toMatchObject({ type: 'object', properties: { total: number, state: { type: 'string', enum: ['open', 'paid'] }, note: { type: ['string', 'null'] }, tags: { type: 'object', additionalProperties: text } } })
  expect(orders!.output).toMatchObject({ properties: { items: { items: { type: 'object', properties: { name: text }, required: ['name'] } }, any: {} } })
  expect(remove).toEqual({ method: 'DELETE', path: '/api/orders/:id', params: {}, isEmpty: true } as unknown as ActionShape)
})
