import { afterAll, expect, test } from 'bun:test'

import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'

import { type Files, makeApp, page, read, removeApps, routesFile, SECRET, SERVER, TSCONFIG } from '@test/app'

afterAll(removeApps)

const FILES: Files = {
  'tsconfig.json': TSCONFIG,
  'tsugo.config.ts': SERVER,
  'config/routes.ts': routesFile("post('/save', 'save')").replace('{ get,', '{ subdomain, get,').replace("post('/save'", "subdomain('admin')\n  post('/save'"),
  'app/actions/save.ts': 'export default () => ({ ok: true })',
  'app/hooks/account.ts': 'import { redirect } from "@tsugo/core"\nexport const before = [{ action: () => redirect("/sign-in") }]',
  'app/views/_layout.tsx': `
    import type { ReactNode } from 'react'
    const watch = 'window.errors = []; addEventListener("error", e => errors.push(String(e.message))); const old = console.error; console.error = (...a) => { errors.push(a.join(" ")); old(...a) }'
    export default function Layout({ children }: { children: ReactNode }) { return <html><head><script dangerouslySetInnerHTML={{ __html: watch }} /></head><body>{children}</body></html> }`,
  'app/views/orders/[id].web.tsx': `
    import { useState } from 'react'
    import { useParams, useSearchParams } from '@tsugo/core/location'
    import Badge from '@/badge.client'
    export default function Order() {
      const { id } = useParams()
      const [query] = useSearchParams()
      const [count, setCount] = useState(0)
      return <main><title>{'Order ' + id}</title><button id="add" onClick={() => setCount(count + 1)}>{id} {query.get('tab')} {count}</button><Badge /></main>
    }`,
  'app/badge.client.tsx': 'export default function Badge() { return <i>badge</i> }',
  'app/views/account/index.web.tsx': 'export default function Private() { return <p>private</p> }',
  'app/views/admin/index.tsx': "'use client'\nimport { useState } from 'react'\nexport default function Admin() { const [a] = useState('admin'); return <p>{a}</p> }",
  'app/modal.client.tsx': `
    import { type ReactNode, useState } from 'react'
    import { createPortal } from 'react-dom'
    export default function Modal({ children }: { children: ReactNode }) {
      const [isOpen, setOpen] = useState(false)
      return <><button id="open" onClick={() => setOpen(!isOpen)}>open</button>{isOpen && createPortal(<div id="modal">{children}</div>, document.body)}</>
    }`,
  'app/twice.client.tsx': "import type { ReactNode } from 'react'\nexport default function Twice({ children }: { children: ReactNode }) { return <div id=\"twice\">{children}<hr />{children}</div> }",
  'app/fast.client.tsx': `
    import { type ReactNode, useLayoutEffect, useState } from 'react'
    export default function Fast({ children }: { children: ReactNode }) {
      const [isOpen, setOpen] = useState(true)
      useLayoutEffect(() => setOpen(false), [])
      return <div id="fast">{isOpen ? children : 'closed'}</div>
    }`,
  'app/add.client.tsx': `
    import { useState } from 'react'
    export default function Add({ label }: { label: string }) {
      const [count, setCount] = useState(0)
      return <button className="add" onClick={() => setCount(count + 1)}>{label} {count}</button>
    }`,
  'app/views/index.tsx': `
    import Add from '@/add.client'
    import Modal from '@/modal.client'
    import Twice from '@/twice.client'
    export default function Home() {
      return <main><Modal><form method="post" action="/save"><input name="a" /></form><Add label="in modal" /></Modal><Twice>{['x', 'y'].map(name => <Add key={name} label={name} />)}</Twice></main>
    }`,
  'app/views/fast.tsx': "import Add from '@/add.client'\nimport Fast from '@/fast.client'\nexport default function Page() { return <Fast><Add label=\"never\" /></Fast> }",
  'content/guide.mdx': "---\ntitle: Guide\n---\n\nimport Twice from '@/twice.client'\nimport Add from '@/add.client'\n\n<Twice>\n\n**bold** text\n\n<Add label=\"mdx\" />\n\n</Twice>\n",
}

async function serve() {
  const root = await makeApp(FILES)
  const { config, manifest, assets, entry, files } = await prepare(root)

  await checkTypes(root)

  const app = await createServer({ modules: (await import(entry)).modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })
  const scripts = new Map(files.map(({ name, content }) => [`/_tsugo/${name}`, content]))

  return async (request: Request) => {
    const script = scripts.get(new URL(request.url).pathname)

    return script ? new Response(script) : app.fetch(request)
  }
}

test('a live page on the server has its parameters, its query, its hooks and its subdomain', async () => {
  const fetch = await serve()
  const get = async (address: string) => fetch(new Request(address))

  const order = await (await get('https://example.com/orders/42?tab=open')).text()

  expect(order).toMatch(/<title>Order 42<\/title>.*<\/head>/)
  expect(order).toContain('data-params="{&quot;id&quot;:&quot;42&quot;}"')
  expect(order).toMatch(/42<!-- --> <!-- -->open/)

  const account = await get('https://example.com/account')

  expect([account.status, account.headers.get('location')]).toEqual([302, '/sign-in'])
  expect(await (await get('https://admin.example.com/')).text()).toContain('<p>admin</p>')
})

test('MDX gives its text to an island as children', async () => {
  const text = await (await (await serve())(new Request('https://example.com/guide'))).text()

  expect(text.match(/<strong>bold<\/strong>/g)).toHaveLength(2)
  expect(text).toContain('mdx')
})

test.if(process.platform === 'darwin')('difficult cases in a real browser', async () => {
  const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: await serve() })

  await using view = new Bun.WebView({ width: 800, height: 600 })

  const until = async (code: string) => {
    for (let i = 0; i < 150; i++) {
      if (await view.evaluate(`Boolean(${code})`).catch(() => false)) return

      await Bun.sleep(20)
    }

    throw new Error(`Never true: ${code}\n${await view.evaluate('JSON.stringify(window.errors) + document.body.outerHTML')}`)
  }

  const labels = 'JSON.stringify([...document.querySelectorAll(".add")].map(e => e.textContent))'

  await view.navigate(server.url.href)
  await until(`(document.querySelector('.add').click(), document.querySelector('.add').textContent !== 'x 0')`)

  // Each copy of the children has its own state.
  const [first, ...others] = JSON.parse(await view.evaluate(labels) as string) as string[]

  expect(first).toMatch(/^x [1-9]/)
  expect(others).toEqual(['y 0', 'x 0', 'y 0'])

  await until(`(document.querySelector('#modal') || document.querySelector('#open').click(), document.querySelector('#modal form input'))`)
  await until(`(document.querySelector('#modal .add').click(), document.querySelector('#modal .add').textContent !== 'in modal 0')`)
  await view.evaluate(`document.querySelector('#open').click()`)
  await until(`!document.querySelector('#modal')`)

  expect(await view.evaluate('errors')).toEqual([])

  // The island hides its children before the island inside them starts.
  for (let i = 0; i < 5; i++) {
    await view.navigate(`${server.url.href}fast?${i}`)
    await until(`document.querySelector('#fast').textContent === 'closed'`)
    await Bun.sleep(50)

    expect(await view.evaluate('errors')).toEqual([])
  }

  await view.navigate(`${server.url.href}orders/7?tab=a`)
  await until(`(document.querySelector('#add').click(), document.querySelector('#add').textContent !== '7 a 0')`)

  expect(await view.evaluate('errors')).toEqual([])

  await server.stop(true)
}, 40000)

test('the useful errors of a live page in a static site', async () => {
  const live = (body: string) => ({ 'app/views/a/[id].web.tsx': body, 'app/views/index.tsx': page('a') })

  await expect(build(await makeApp(live('export default () => <p>a</p>')))).rejects.toThrow('paths')
  await expect(build(await makeApp(live('export const paths = () => [{ id: "1" }]\nexport default () => <p>a</p>')))).rejects.toThrow('cannot export "paths"')

  const root = await makeApp({ 'app/views/index.web.tsx': 'import { useSearchParams } from "@tsugo/core/location"\nexport default () => <p>{useSearchParams()[0].get("a") ?? "none"}</p>' })

  await build(root)

  expect(await read(root, 'out/index.html')).toContain('<p>none</p>')
})
