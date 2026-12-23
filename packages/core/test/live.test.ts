import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createPreview } from '@tsugo/core/adapters/preview'
import { build } from '@tsugo/core/build/build'
import { hasUseClient } from '@tsugo/core/manifest/suffix'

import { type Files, makeApp, page, read, removeApps, TSCONFIG, writeFiles } from '@test/app'

afterAll(removeApps)

const counter = (title: string) => `
  import { useState } from 'react'
  import { useLocation } from '@tsugo/core/location'

  export default function Page() {
    const [count, setCount] = useState(0)
    const { pathname } = useLocation()

    return <main><title>{"${title} " + count}</title><meta name="description" content="a > b" /><button id="page" onClick={() => setCount(count + 1)}>{pathname} {count}</button></main>
  }
`

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'app/views/_layout.tsx': `
    const watch = 'window.errors = []; addEventListener("error", e => errors.push(String(e.message))); const old = console.error; console.error = (...a) => { errors.push(a.join(" ")); old(...a) }'
    export default ({ children }) => <html><head><script dangerouslySetInnerHTML={{ __html: watch }} /></head><body><nav>menu</nav>{children}</body></html>`,
  'app/views/web.web.tsx': counter('$& web'),
  'app/views/client.tsx': `// a comment\n'use client'\n${counter('client')}`,
  'app/views/index.tsx': `
    import Tabs from '@/tabs.client'
    import Add from '@/add.client'
    import Box from '@/box.client'
    const secret = 'only-server'
    export default () => (
      <main>
        <Tabs start="open"><p title={secret.length}>one</p><Add label="A" /></Tabs>
        <Tabs start="closed"><Box><Add label="B" /></Box></Tabs>
        <Tabs start="open">only text</Tabs>
      </main>
    )`,
  'app/tabs.client.tsx': `
    import { useState } from 'react'
    export default function Tabs({ start, children }) {
      const [isOpen, setOpen] = useState(start === 'open')
      return <section><button className="toggle" onClick={() => setOpen(!isOpen)}>toggle</button>{isOpen && <div className="panel">{children}</div>}</section>
    }`,
  'app/box.client.tsx': 'export default ({ children }) => <div className="box">{children}</div>',
  'app/add.client.tsx': `
    import { useId, useState } from 'react'
    export default function Add({ label }) {
      const [count, setCount] = useState(0)
      return <button className="add" id={useId()} onClick={() => setCount(count + 1)}>{label} {count}</button>
    }`,
}

const sources: Array<[source: string, isLive: boolean]> = [
  ['"use client"\nimport a from "a"', true],
  ['/* a */ // b\n\'use client\'', true],
  ['import a from "a"\n"use client"', false],
  ['// "use client"\nexport default 1', false],
]

test.each(sources)('finds the directive in %j', (source, isLive) => {
  expect(hasUseClient(source)).toBe(isLive)
})

test('a live page has its layout, and its tags are in <head>', async () => {
  const root = await makeApp(FILES)

  await build(root)

  for (const [name, title] of [['web', '$&amp; web 0'], ['client', 'client 0']]) {
    const html = await read(root, `out/${name}.html`)
    const [head, body] = html.split('</head>') as [string, string]

    expect(head).toContain(`<title>${title}</title><meta name="description"`)
    expect(body).toContain('<nav>menu</nav>')
    expect(body).toContain('<tsugo-island')
    expect(body).not.toContain('<title>')
  }
})

test('an async component works in the children', async () => {
  const root = await makeApp({
    'app/i.client.tsx': 'export default ({ children }) => <b>{children}</b>',
    'app/views/index.tsx': 'import I from "../i.client"\nconst Slow = async () => { await Bun.sleep(1); return <i>slow</i> }\nexport default () => <main><I><Slow /><I><Slow /></I></I></main>',
    'app/views/error.tsx': page('ok'),
  })

  await build(root)

  expect((await read(root, 'out/index.html')).match(/<i>slow<\/i>/g)).toHaveLength(2)

  await writeFiles(root, { 'app/views/error.tsx': 'import I from "../i.client"\nconst Bad = async () => { throw new Error("no data") }\nexport default () => <I><Bad /></I>' })

  await expect(build(root)).rejects.toThrow('no data')
})

test('the children of an island are HTML of the server, and their islands have a script', async () => {
  const root = await makeApp(FILES)

  await build(root)

  const html = await read(root, 'out/index.html')

  expect(html).toContain('<tsugo-slot style="display:contents"><p title="11">one</p><tsugo-island')
  expect(html).toContain('data-children="')
  expect(html).toContain('<div class="panel">only text</div>')
  expect(html.match(/<script async="" type="module"/g)!.length).toBeGreaterThanOrEqual(3)

  for (const name of new Bun.Glob('**/*.js').scanSync(`${root}/out`)) expect(await read(root, `out/${name}`)).not.toContain('only-server')
})

const until = async (view: Bun.WebView, code: string) => {
  for (let i = 0; i < 200; i++) {
    if (await view.evaluate(`Boolean(${code})`).catch(() => false)) return

    await Bun.sleep(20)
  }

  throw new Error(`Never true: ${code}\n${await view.evaluate('JSON.stringify(window.errors) + document.body.outerHTML')}`)
}

const click = (selector: string, i = 0) => `document.querySelectorAll(${JSON.stringify(selector)})[${i}].click()`
const texts = 'JSON.stringify([...document.querySelectorAll(".add")].map(e => e.textContent))'
const isStarted = 'document.querySelectorAll(".toggle").length === 3 && [...document.querySelectorAll("main > tsugo-island, .panel tsugo-island")].every(e => Object.keys(e).some(key => key.startsWith("__reactContainer")))'

/** What a person does, in the built site and in dev. */
async function use(view: Bun.WebView, address: string) {
  await view.navigate(address)
  await until(view, isStarted)

  await view.evaluate(click('.add'))
  await until(view, `${texts} === '["A 1"]'`)

  // The closed one opens, and the island inside its children, two levels down, works.
  await view.evaluate(click('.toggle', 1))
  await until(view, `${texts} === '["A 1","B 0"]' && ${isStarted}`)
  await view.evaluate(click('.add', 1))
  await until(view, `${texts} === '["A 1","B 1"]'`)

  // It closes and opens again: the island starts from its first state, as in React.
  await view.evaluate(click('.toggle'))
  await until(view, `${texts} === '["B 1"]'`)
  await view.evaluate(click('.toggle'))
  await until(view, `${texts} === '["A 0","B 1"]' && ${isStarted}`)
  await view.evaluate(click('.add'))
  await until(view, `${texts} === '["A 1","B 1"]'`)

  expect(await view.evaluate('errors')).toEqual([])
}

async function useLive(view: Bun.WebView, address: string, title: string) {
  await view.navigate(address)
  await until(view, 'Object.keys(document.querySelector("tsugo-island")).some(key => key.startsWith("__reactContainer"))')
  await view.evaluate(click('#page'))
  await until(view, `document.title === '${title} 1'`)

  expect(await view.evaluate('({ errors, titles: document.querySelectorAll("title").length })')).toEqual({ errors: [], titles: 1 })
}

test.if(process.platform === 'darwin')('children and live pages work in a real browser', async () => {
  const root = await makeApp(FILES)

  await build(root)

  const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: await createPreview(root) })

  await using view = new Bun.WebView({ width: 800, height: 600 })

  await use(view, server.url.href)
  await useLive(view, `${server.url.href}web`, '$& web')
  await useLive(view, `${server.url.href}client`, 'client')

  await server.stop(true)
}, 30000)

test.if(process.platform === 'darwin')('a change of the children keeps the state in dev', async () => {
  const root = await makeApp(FILES)
  const dev = await createDev(root, () => {})
  const server = Bun.serve({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: dev.fetch })

  await using view = new Bun.WebView({ width: 800, height: 600 })

  await use(view, server.url.href)

  await writeFiles(root, { 'app/views/index.tsx': FILES['app/views/index.tsx']!.replace('>one<', '>two<').replace('label="A"', 'label="C"') })
  await until(view, `document.querySelector('.panel p').textContent === 'two' && ${texts} === '["C 1","B 1"]'`)

  // The code of an island inside the children.
  await writeFiles(root, { 'app/add.client.tsx': FILES['app/add.client.tsx']!.replace('{label} {count}', '{label}: {count}') })
  await until(view, `${texts} === '["C: 1","B: 1"]'`)

  // Without JSX in the children, and then with it again.
  await writeFiles(root, { 'app/views/index.tsx': FILES['app/views/index.tsx']!.replace(/<p title.*?label="A" \/>/, 'plain') })
  await until(view, `document.querySelector('.panel').textContent === 'plain' && ${texts} === '["B: 1"]'`)
  await writeFiles(root, { 'app/views/index.tsx': FILES['app/views/index.tsx']! })
  await until(view, `${texts} === '["A: 0","B: 1"]' && ${isStarted}`)

  // A page changes to a live page.
  await writeFiles(root, { 'app/views/index.tsx': `'use client'\n${counter('now live')}` })
  await until(view, `document.querySelector('#page')`)
  await until(view, `(${click('#page')}, document.title !== 'now live 0')`)

  await dev.close()
  await server.stop(true)
}, 40000)
