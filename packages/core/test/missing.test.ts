import { afterAll, expect, test } from 'bun:test'
import { symlinkSync } from 'node:fs'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'
import { closest, didYouMean } from '@tsugo/core/suggest'

import { type Files, makeApp, removeApps, routesFile, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const base: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'package.json': '{ "dependencies": { "zod": "1", "@acme/tools": "1", "left-over": "1" } }',
  'pnpm-lock.yaml': '',
  'app/lib/price.ts': 'export const total = 1\nexport const tax = 2',
  'app/lib/Money.ts': 'export default 1',
  'app/lib/text/index.ts': 'export default "a"',
  'app/components/counter.web.tsx': 'export default () => <p>a</p>',
  'app/components/menu.server.tsx': 'export default () => <p>a</p>',
  'app/site.css': 'p { color: red }',
  'app/actions/orders/create.ts': 'export default () => 1',
  'app/actions/orders/list.ts': 'export default () => 1',
  'config/routes.ts': routesFile("post('/orders', 'orders/create')", "destroy('/orders/:id', 'orders/create')"),
  'app/views/index.tsx': 'export default () => <p>a</p>',
}

async function errorOf(files: Files): Promise<string> {
  const root = await makeApp({ ...base, 'node_modules/@tsugo/.keep': '', ...files })

  // With its own package.json, the app is not a part of this package.
  symlinkSync(join(import.meta.dir, '..'), join(root, 'node_modules/@tsugo/core'))

  return build(root).then(() => 'no error', (error: Error) => error.message)
}

const page = (code: string): Files => ({ 'app/views/index.tsx': `${code}\nexport default () => <p>a</p>` })
const imports = (name: string) => page(`import a from "${name}"\nconsole.log(a)`)

test.each([
  ['the end of the name is not there', '@/components/counter', 'there is no file "@/components/counter" (app/components/counter)\n    Did you mean "@/components/counter.web"?'],
  ['another end', '@/components/counter.client', 'Did you mean "@/components/counter.web"?'],
  ['with .tsx', '@/components/counter.tsx', 'Did you mean "@/components/counter.web"?'],
  ['another folder', '@/counter.web', 'Did you mean "@/components/counter.web"?'],
  ['wrong letters', '@/components/conuter.web', 'Did you mean "@/components/counter.web"?'],
  ['wrong letters in the folder', '@/component/countr', 'Did you mean "@/components/counter.web"?'],
  ['a relative name', '../lib/prices', 'there is no file "../lib/prices" (app/lib/prices)\n    Did you mean "../lib/price"?'],
  ['a folder with index', '../lib/txt', 'Did you mean "../lib/text"?'],
  ['CSS', '@/sites.css', 'Did you mean "@/site.css"?'],
  ['a package with wrong letters', 'zdo/v4', 'the package "zdo" is not installed\n    Did you mean "zod/v4"?'],
  ['a package that is not in package.json', 'some-other-thing/sub', 'the package "some-other-thing" is not installed. Run: pnpm add some-other-thing'],
  ['a package that is only in package.json', 'left-over', 'the package "left-over" is in package.json, but it is not installed. Run: pnpm install'],
  ['no paths', '~/lib/price', 'tsconfig.json has no "paths" for it. Add: "paths": { "~/*": ["./app/*"] }'],
])('an import that is not found: %s', async (_, name, message) => {
  const error = await errorOf(imports(name))

  expect(error).toStartWith('The app does not compile:\n  app/views/index.tsx:1:')
  expect(error).toContain(message)
  expect(error).not.toContain('bun install')
})

test('says nothing more when no name is near', async () => {
  expect(await errorOf(imports('@/lib/calendar'))).toEndWith('there is no file "@/lib/calendar" (app/lib/calendar)')
})

test('an island gets no name of a file for the server, and has no "?original"', async () => {
  const error = await errorOf({
    'app/components/counter.web.tsx': 'import Menu from "./menu"\nimport { htp } from "@tsugo/core/htp"\nexport default () => <Menu a={htp} />',
    'app/views/index.tsx': 'import Counter from "@/components/counter.web"\nexport default () => <Counter />',
  })

  expect(error).toContain('app/components/counter.web.tsx:1:')
  expect(error).toContain('there is no file "./menu" (app/components/menu)')
  expect(error).not.toContain('menu.server')
})

test('a part of a package that does not exist', async () => {
  const error = await errorOf({
    'app/components/counter.web.tsx': 'import { http } from "@tsugo/core/htpp"\nexport default () => <p>{String(http)}</p>',
    'app/views/index.tsx': 'import Counter from "@/components/counter.web"\nexport default () => <Counter />',
  })

  expect(error).toContain('the package "@tsugo/core" has no "@tsugo/core/htpp"\n    Did you mean "@tsugo/core/http"?')
})

test.each([
  ['import { a } from "@tsugo/core/htpp"', 'app/views/index.tsx: the package "@tsugo/core" has no "@tsugo/core/htpp"\n    Did you mean "@tsugo/core/http"?'],
  ['import { useStat as a } from "react"', 'app/views/index.tsx: "react" does not export "useStat"\n    Did you mean "useState"?'],
  ['import { rediret as a } from "@tsugo/core"', 'app/views/index.tsx: "@tsugo/core" does not export "rediret"\n    Did you mean "redirect"?'],
])('a wrong name of a package outside the bundle: %s', async (code, message) => {
  expect(await errorOf(page(`${code}\nconsole.log(a)`))).toBe(`The app does not compile:\n  ${message}`)
})

test('an error of the code itself stays as it is', async () => {
  expect(await errorOf(page('throw new Error("Cannot find module \'mine\'")'))).toBe("Cannot find module 'mine'")
  expect(await errorOf(page('throw new Error("no database")'))).toBe('no database')
})

test.each([
  ['wrong letters', 'import { totl } from "@/lib/price"', 'app/lib/price.ts does not export "totl"\n    Did you mean "total"?'],
  ['nothing near', 'import { something } from "@/lib/price"', 'app/lib/price.ts does not export "something". It exports: tax, total'],
  ['no default', 'import price from "@/lib/price"', 'app/lib/price.ts has no default export\n    Did you mean import { tax } or import { total }?'],
  ['only a default', 'import { Money } from "@/lib/Money"', 'app/lib/Money.ts does not export "Money", but it has a default export\n    Did you mean import Money?'],
])('an export that does not exist: %s', async (_, code, message) => {
  const name = /import \{? ?(\w+)/.exec(code)![1]

  expect(await errorOf(page(`${code}\nconsole.log(${name})`))).toContain(message)
})

test('an action that does not exist in config/routes.ts', async () => {
  expect(await errorOf({ 'config/routes.ts': routesFile("post('/orders', 'orders/creat')") })).toBe('config/routes.ts: there is no app/actions/orders/creat.ts and no app/actions/orders/creat.go\n    Did you mean "orders/create"?')
  expect(await errorOf({ 'config/routes.ts': routesFile("post('/orders', 'payments')") })).toEndWith('. The actions are: orders/create, orders/list')
})

test.each([
  ['wrong letters', "http.post('/order')", "there is no action POST /order\n    Did you mean http.post('/orders')?"],
  ['another method', "http.get('/orders')", "there is no action GET /orders\n    Did you mean http.post('/orders')?"],
  ['a parameter', "http.delete('/order/:id', { params: { id: '1' } })", "Did you mean http.delete('/orders/:id')?"],
  ['the other name of delete', "http.destroy('/order/:id', { params: { id: '1' } })", "Did you mean http.destroy('/orders/:id')?"],
  ['a query in the address', "http.get('/orders/list?page=1')", 'Put the part after "?" in "query".'],
  ['nothing near', "http.put('/something')", 'there is no action PUT /something'],
])('an address that does not exist: %s', async (_, call, message) => {
  const error = await errorOf(page(`import type { Load } from "@tsugo/core"\nexport const load = async ({ http }: Load) => ({ a: await ${call} })`))

  expect(error).toContain(`app/views/index.tsx(2,`)
  expect(error).toContain(message)
  expect(error).not.toContain('overload')
  expect(error).not.toContain('URL')
})

test('a correct address with a wrong value keeps the text of TypeScript', async () => {
  const error = await errorOf(page('import type { Load } from "@tsugo/core"\nexport const load = async ({ http }: Load) => ({ a: await http.delete("/orders/:id") })'))

  expect(error).toContain('error TS')
  expect(error).not.toContain('there is no action')
})

test('the nearest names', () => {
  expect(closest('conuter', ['counter', 'center', 'countries'])).toEqual(['counter'])
  expect(closest('AB', ['ab', 'abc'])).toEqual(['ab'])
  expect(closest('cat', ['cut', 'car', 'dog'])).toEqual(['car', 'cut'])
  expect(closest('a', ['b'])).toEqual([])
  expect(didYouMean([])).toBe('')
  expect(didYouMean(['a', 'b', 'c', 'd'])).toBe('')
})
