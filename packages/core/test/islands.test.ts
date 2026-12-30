import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'

import { createPreview } from '@tsugo/core/adapters/preview'
import { build } from '@tsugo/core/build/build'

import { type Files, makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const counter = `
  import { useEffect, useId, useState } from 'react'
  import styles from './counter.module.css'
  import Badge from './badge.client'

  export default function Counter({ start }) {
    const [count, setCount] = useState(start)
    const [ready, setReady] = useState(false)

    useEffect(() => setReady(true), [])

    return <button id={useId()} className={styles.counter} data-ready={ready} onClick={() => setCount(count + 1)}>{count}<Badge /></button>
  }
`

const files: Files = {
  'app/views/_layout.tsx': `
    import '../site.css'
    const watch = 'window.errors = []; addEventListener("error", e => errors.push(String(e.message)))'
    export default ({ children }) => <html><head><script dangerouslySetInnerHTML={{ __html: watch }} /></head><body>{children}</body></html>
  `,
  'app/views/index.tsx': `
    import Counter from '../counter.client'
    import Badge from '../badge.client'
    export default () => <><Counter start={1} /><Counter start={5} /><Badge /></>
  `,
  'app/views/plain.tsx': page('plain'),
  'app/counter.client.tsx': counter,
  'app/badge.client.tsx': 'import { value } from "./value"\nexport default () => <i>{value}</i>',
  'app/value.ts': 'export const value = typeof process.env.TSUGO_TEST_SECRET',
  'app/site.css': '@import "./base.css";\nbody { margin: 0; background: url(./big.png) }',
  'app/base.css': 'html { color: navy }',
  'app/big.png': 'x'.repeat(200_000),
  'app/counter.module.css': '.counter { color: red }',
}

let root: string

beforeAll(async () => {
  root = await makeApp(files)

  await build(root)
})

test('only a page with an island has a script', async () => {
  expect(await read(root, 'out/plain.html')).not.toContain('type="module"')
  expect((await read(root, 'out/index.html')).match(/type="module"/g)).toHaveLength(2)
})

test('an island inside an island is not a second island', async () => {
  expect((await read(root, 'out/index.html')).match(/<tsugo-island/g)).toHaveLength(3)
})

test('CSS has a name with a hash, and its files are in out/', async () => {
  const names = readdirSync(join(root, 'out/_tsugo'))
  const [css, ...others] = names.filter(name => name.endsWith('.css'))
  const text = await read(root, `out/_tsugo/${css}`)

  expect(others).toEqual([])
  expect(await read(root, 'out/plain.html')).toContain(`href="/_tsugo/${css}"`)
  expect(text).toContain('navy')

  const image = /url\("?\/_tsugo\/(big-\w+\.png)"?\)/.exec(text)?.[1]

  expect(names).toContain(image!)
})

test.if(process.platform === 'darwin')('islands start in a real browser, with no hydration error', async () => {
  const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: await createPreview(root) })

  await using view = new Bun.WebView({ width: 800, height: 600 })

  await view.navigate(server.url.href)

  for (let i = 0; i < 200 && (await view.evaluate('document.querySelectorAll("[data-ready=true]").length')) !== 2; i++) await Bun.sleep(10)

  await view.evaluate('document.querySelectorAll("button")[1].click()')
  await Bun.sleep(50)

  const state = await view.evaluate(`({
    text: [...document.querySelectorAll('button')].map(b => b.firstChild.textContent),
    ids: new Set([...document.querySelectorAll('button')].map(b => b.id)).size,
    color: getComputedStyle(document.querySelector('button')).color,
    errors,
  })`)

  await server.stop(true)

  expect(state).toEqual({ text: ['1', '6'], ids: 2, color: 'rgb(255, 0, 0)', errors: [] })
})

test('the value of an environment variable does not go to the browser', async () => {
  process.env.TSUGO_TEST_SECRET = 'very-secret'

  const other = await makeApp(files)

  await build(other)

  delete process.env.TSUGO_TEST_SECRET

  for (const name of readdirSync(join(other, 'out/_tsugo'))) expect(await read(other, `out/_tsugo/${name}`)).not.toContain('very-secret')
})

test('a browser can load the main file of the library, so an island can use a function of it', async () => {
  const root = await makeApp({ 'a.ts': 'import { invalid, redirect } from "@tsugo/core"\n\nexport default [typeof invalid, typeof redirect]' })
  const { outputs } = await Bun.build({ entrypoints: [join(root, 'a.ts')], target: 'browser', outdir: join(root, 'browser') })

  expect(await outputs[0]!.text()).not.toContain('AsyncLocalStorage')
  expect((await import(outputs[0]!.path)).default).toEqual(['function', 'function'])
})

const island = 'export default () => null'

const refused: Array<[string, Files, string]> = [
  ['a function', { 'app/i.client.tsx': island, 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I a={{ b: () => 1 }} />' }, '.a.b is a function'],
  ['a Date', { 'app/i.client.tsx': island, 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I at={new Date()} />' }, '.at is a Date'],
  ['JSX that is not in the children', { 'app/i.client.tsx': island, 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I icon={<b />} />' }, '.icon is JSX'],
  ['a function as the children', { 'app/i.client.tsx': island, 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I>{() => 1}</I>' }, '.children is a function'],
  ['two exports', { 'app/i.client.tsx': `${island}\nexport const a = 1`, 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />' }, 'app/i.client.tsx must export only'],
  ['an environment variable in an island', { 'app/i.client.tsx': '// process.env.A\nexport default () => process.env.B', 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />' }, 'uses process.env.B'],
  ['the environment in an island', { 'app/i.client.tsx': 'import { type Action, env } from "@tsugo/core"\nexport default ({ a }: { a?: Action }) => String(env.production)', 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />' }, 'uses the environment, but a browser does not know it'],
  ['the environment in an island, with the default import', { 'app/i.client.tsx': 'import app from "@tsugo/core"\nexport default () => app.env.name', 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />' }, 'uses the environment, but a browser does not know it'],
  ['the old import of "call"', { 'app/i.client.tsx': 'import { call } from "@tsugo/core/call"\nexport default () => <p>{String(call)}</p>', 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />' }, "import { http } from '@tsugo/core/http'"],
  ['a file that does not exist', { 'app/views/index.tsx': '\nimport a from "../nothing"\nexport default () => a' }, 'app/views/index.tsx:2:'],
  ['wrong syntax', { 'app/views/index.tsx': 'export default () => <p>' }, 'app/views/index.tsx:1:'],
]

test.each(refused)('the build stops: %s', async (_, wrong, message) => {
  await expect(build(await makeApp(wrong))).rejects.toThrow(message)
})

test('the server gives the parameters to the islands, and the address only to an island that reads it', async () => {
  const root = await makeApp({
    'app/views/orders/[id].tsx': `
      import { useParams } from '@tsugo/core/location'
      import Plain from '../../plain.client'
      import Where from '../../where.client'
      export const paths = () => [{ id: '42' }]
      export default () => <><h1>{useParams().id}</h1><Plain /><Where /></>
    `,
    'app/plain.client.tsx': 'export default () => <i>plain</i>',
    'app/where.client.tsx': 'import { useLocation, useParams } from "@tsugo/core/location"\nexport default () => <b>{useLocation().pathname + " " + useParams().id}</b>',
  })

  await build(root)

  const html = await read(root, 'out/orders/42.html')

  expect(html).toContain('<h1>42</h1>')
  expect(html).toContain('<b>/orders/42 42</b>')
  expect(html.match(/data-params="{&quot;id&quot;:&quot;42&quot;}"/g)).toHaveLength(2)
  expect(html.match(/data-address="\/orders\/42"/g)).toHaveLength(1)
})
