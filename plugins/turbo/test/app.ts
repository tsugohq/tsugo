import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { createServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

const folder = join(import.meta.dir, '.tmp')

export const removeApps = () => rmSync(folder, { recursive: true, force: true })

export type Files = Record<string, string>

export const FILES: Files = {
  'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, module: 'esnext', moduleResolution: 'bundler', target: 'esnext', lib: ['esnext', 'dom'], jsx: 'react-jsx', skipLibCheck: true, allowImportingTsExtensions: true, noEmit: true, types: ['bun'], paths: { '@/*': ['./app/*'] } } }),

  'tsugo.config.ts': `
    import { defineConfig } from '@tsugo/core'
    import { turbo } from '@tsugo/turbo'
    export default defineConfig({ name: 'Shop', url: 'http://localhost', output: 'server', csp: true, plugins: [turbo()] })`,

  'config/routes.ts': `
    import { routes } from '@tsugo/core'
    export default routes(({ post }) => { post('/orders', 'orders/create'); post('/pay', 'pay') })`,

  'app/data.ts': `
    const all = globalThis as unknown as { shop?: { orders: string[]; paid: number; outside: string } }
    export const shop = (all.shop ??= { orders: ['pen', 'paper', 'pencil'], paid: 0, outside: '' })`,

  'app/site.css': 'body { margin: 0 } .tall { height: 3000px }',

  'app/views/_layout.tsx': `
    import type { ReactNode } from 'react'
    import '@/site.css'
    import Menu from '@/menu.client'
    export default function Layout({ children }: { children: ReactNode }) {
      return (
        <html lang="en">
          <head>
            <meta name="turbo-refresh-method" content="morph" />
            <meta name="turbo-refresh-scroll" content="preserve" />
          </head>
          <body>
            <div id="menu" data-turbo-permanent=""><Menu /></div>
            {children}
          </body>
        </html>
      )
    }`,

  'app/menu.client.tsx': `
    import { useState } from 'react'
    import { useLocation, useSearchParams } from '@tsugo/core/location'
    export default function Menu() {
      const [count, setCount] = useState(0)
      const { pathname, search } = useLocation()
      const [, setParams] = useSearchParams()
      return <><button id="tab" onClick={() => setParams({ tab: 'b' })}>tab</button><button id="menu-button" onClick={() => setCount(count + 1)}>{pathname + search} {count}</button></>
    }`,

  'app/counter.client.tsx': `
    import { type ReactNode, useEffect, useState } from 'react'
    import { createPortal } from 'react-dom'
    const life = globalThis as unknown as { life?: string[] }
    export default function Counter({ label, children }: { label: string; children?: ReactNode }) {
      const [count, setCount] = useState(0)
      const [isOpen, setOpen] = useState(false)
      useEffect(() => {
        (life.life ??= []).push('start')
        return () => void life.life!.push('stop')
      }, [])
      return (
        <section>
          <button className="count" onClick={() => setCount(count + 1)}>{label} {count}</button>
          <button className="open" onClick={() => setOpen(!isOpen)}>open</button>
          {isOpen && createPortal(<dialog open className="modal">modal</dialog>, document.body)}
          <div className="children">{children}</div>
        </section>
      )
    }`,

  'app/other.client.tsx': `
    import { useState } from 'react'
    export default function Other() {
      const [count, setCount] = useState(0)
      return <button className="other" onClick={() => setCount(count + 1)}>other {count}</button>
    }`,

  'app/views/index.tsx': `
    import type { Page } from '@tsugo/core'
    import type { Load } from '@tsugo/core'
    import Counter from '@/counter.client'
    import { shop } from '@/data'
    export function load({ flash }: Load) { return { orders: [...shop.orders], notice: flash.notice } }
    export default function Home({ orders, notice }: Page<typeof load>) {
      return (
        <main>
          <title>Home</title>
          <a id="to-orders" href="/orders">Orders</a>
          <a id="to-file" href="/file.csv">File</a>
          <a id="to-outside" href="/outside">Outside</a>
          <a id="to-missing" href="/missing">Missing</a>
          <p id="notice">{notice}</p>
          <ul id="list">{orders.map(name => <li key={name}>{name}</li>)}</ul>
          <Counter label={'orders ' + orders.length}><b className="last">{orders.at(-1)}</b><Counter label="inside" /></Counter>
          <form id="add" method="post" action="/orders"><input id="name" name="name" /><textarea id="note" name="note" /><button>Add</button></form>
          <form id="pay" method="post" action="/pay"><button>Pay</button></form>
          <input id="free" /><input id="check" type="checkbox" /><select id="size"><option>S</option><option>M</option></select>
          <details><summary>more</summary>text</details>
          <div className="tall" />
          <a id="to-orders-below" href="/orders">Orders</a>
        </main>
      )
    }`,

  'app/views/orders.tsx': `
    import type { Load, Page } from '@tsugo/core'
    import Counter from '@/counter.client'
    import Filter from '@/filter.client'
    import Other from '@/other.client'
    import { shop } from '@/data'
    export function load({ query }: Load) { return { names: shop.orders.filter(name => name.includes(query.get('q') ?? '')) } }
    export default function Orders({ names }: Page<typeof load>) {
      return (
        <main>
          <title>Orders</title>
          <a id="to-home" href="/">Home</a>
          <Filter />
          <turbo-frame id="names"><ul>{names.map(name => <li key={name}>{name}</li>)}</ul><Other /></turbo-frame>
          <Counter label="page two" />
          <div className="tall" />
        </main>
      )
    }`,

  'app/filter.client.tsx': `
    export default function Filter() {
      return (
        <form action="/orders" data-turbo-frame="names" data-turbo-action="replace" onInput={event => event.currentTarget.requestSubmit()}>
          <input id="q" name="q" />
        </form>
      )
    }`,

  'app/views/outside.tsx': `
    import { redirect } from '@tsugo/core'
    import { shop } from '@/data'
    export const load = () => redirect(shop.outside + '/from-link')
    export default () => null`,

  'app/actions/orders/create.ts': `
    import { type Action, redirect } from '@tsugo/core'
    import { shop } from '@/data'
    export default async function create({ request, flash }: Action) {
      shop.orders.push(String((await request.formData()).get('name')))
      flash.notice('Saved')
      return redirect('/', 303)
    }`,

  'app/actions/pay.ts': `
    import { redirect } from '@tsugo/core'
    import { shop } from '@/data'
    export default function pay() { shop.paid++; return redirect(shop.outside + '/checkout', 303) }`,

  'public/file.csv': 'a,b',
}

export async function makeApp(files: Files = {}) {
  mkdirSync(folder, { recursive: true })

  const root = mkdtempSync(join(folder, 'app-'))

  await writeFiles(root, { ...FILES, ...files })

  return root
}

export const writeFiles = (root: string, files: Files) => Promise.all(Object.entries(files).map(([name, text]) => Bun.write(join(root, name), text)))

/** The app as it runs in production, with its files. */
export async function serve(root: string) {
  const project = await prepare(root)
  const { config, manifest, assets, entry, files } = project
  const { fetch } = await createServer({ modules: (await import(entry)).modules, manifest, assets, config }, root, { SESSION_SECRET: 'a-secret-of-32-characters-or-more!' })
  const own = new Map(files.map(({ name, content }) => [`/_tsugo/${name}`, content]))

  const answer = (request: Request) => {
    const { pathname } = new URL(request.url)
    const file = own.get(pathname) ?? (pathname === '/file.csv' ? Bun.file(join(root, 'public/file.csv')) : undefined)

    return file ? new Response(file) : fetch(request)
  }

  return { ...project, answer }
}
