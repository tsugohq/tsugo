import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'

import { makeApp, removeApps, writeFiles } from '@test/app'

afterAll(removeApps)

const FILES = {
  'app/views/_layout.tsx': `
    import "@/site.css"
    export default ({ children }) => <html lang="en"><head><title>One</title></head><body className="a">{children}</body></html>`,

  'app/site.css': 'h1 { color: rgb(1, 1, 1) }',

  'app/views/index.tsx': `
    import Counter from "@/counter.client"
    export default () => (
      <main>
        <h1>first</h1>
        <input id="free" />
        <input id="same" defaultValue="old" />
        <details><summary>more</summary>text</details>
        <Counter label="A" />
      </main>
    )`,

  'app/theme.ts': 'import { createContext } from "react"\nexport const Theme = createContext("none")',

  'app/label.tsx': `
    import { useContext } from "react"
    import { Theme } from "@/theme"
    export const Label = ({ text }) => <i>{text} {useContext(Theme)} v1</i>`,

  'app/counter.client.tsx': `
    import { useState } from "react"
    import { createPortal } from "react-dom"
    import { Label } from "@/label"
    import { Theme } from "@/theme"
    export default function Counter({ label }) {
      const [count, setCount] = useState(0)
      const [isOpen, setOpen] = useState(false)
      return (
        <Theme value="dark">
          <button id="add" onClick={() => setCount(value => value + 1)}>{label} {count}</button>
          <button id="open" onClick={() => setOpen(true)}>open</button>
          <Label text="label" />
          {isOpen && createPortal(<div className="modal">modal {count}<input className="in-modal" /></div>, document.body)}
        </Theme>
      )
    }`,
}

const change = (name: keyof typeof FILES, from: string, to: string) => ({ [name]: FILES[name].replace(from, to) })

test.if(process.platform === 'darwin')('a change keeps the state of the page, in a real browser', async () => {
  const root = await makeApp({ ...FILES, 'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "paths": { "@/*": ["./app/*"] } } }' })
  const dev = await createDev(root, () => {})
  const server = Bun.serve({ port: 0, hostname: 'localhost', idleTimeout: 0, fetch: dev.fetch })

  await using view = new Bun.WebView({ width: 800, height: 600 })

  const read = <T>(code: string) => view.evaluate(code) as Promise<T>

  const until = async (code: string) => {
    for (let i = 0; i < 150; i++) {
      if (await read(`Boolean(${code})`).catch(() => false)) return

      await Bun.sleep(20)
    }

    throw new Error(`Never true: ${code}\n${await read('document.documentElement.outerHTML')}`)
  }

  /** What the person did. A page that loads again does not have it. */
  const state = () =>
    read(`({
      isSamePage: window.isSamePage === true,
      count: document.querySelector('#add')?.textContent,
      modal: document.querySelector('.modal')?.textContent,
      inModal: document.querySelector('.in-modal')?.value,
      free: document.querySelector('#free').value,
      same: document.querySelector('#same').value,
      isOpen: document.querySelector('details').open,
      mode: document.documentElement.style.colorScheme,
      class: document.body.className,
      style: Boolean(document.querySelector('style#library')),
      modals: document.querySelectorAll('.modal').length,
    })`)

  await view.navigate(server.url.href)
  await until(`Object.keys(document.querySelector('tsugo-island')).some(key => key.startsWith('__reactContainer'))`)

  await read(`(() => {
    window.isSamePage = true
    document.querySelector('#add').click()
    document.querySelector('#add').click()
    document.querySelector('#open').click()
    document.querySelector('#free').value = 'typed'
    document.querySelector('details').open = true
    document.documentElement.style.colorScheme = 'dark'
    document.body.classList.add('by-script')
    document.head.append(Object.assign(document.createElement('style'), { id: 'library' }))
  })()`)

  await until(`document.querySelector('.in-modal')`)
  await read(`document.querySelector('.in-modal').value = 'in modal'`)

  const kept = { isSamePage: true, count: 'A 2', modal: 'modal 2', inModal: 'in modal', free: 'typed', same: 'old', isOpen: true, mode: 'dark', class: 'a by-script', style: true, modals: 1 }

  expect(await state()).toEqual(kept)

  // A component that the island uses.
  await writeFiles(root, change('app/label.tsx', 'v1', 'v2'))
  await until(`document.querySelector('i').textContent.includes('dark v2')`)
  expect(await state()).toEqual(kept)

  // The island.
  await writeFiles(root, change('app/counter.client.tsx', '{label} {count}', '{label}: {count}'))
  await until(`document.querySelector('#add').textContent === 'A: 2'`)
  expect(await state()).toEqual({ ...kept, count: 'A: 2' })

  // CSS.
  await writeFiles(root, change('app/site.css', '1, 1, 1', '2, 2, 2'))
  await until(`getComputedStyle(document.querySelector('h1')).color === 'rgb(2, 2, 2)'`)
  await until(`document.querySelectorAll('link[rel=stylesheet]').length === 1`)
  expect(await state()).toEqual({ ...kept, count: 'A: 2' })

  // An error, and then the correction, which also changes the page, the props and a new element after the modal.
  await writeFiles(root, { 'app/views/index.tsx': 'export default () => <p>' })
  await until(`document.querySelector('tsugo-error')?.shadowRoot.textContent.includes('does not compile')`)
  expect(await state()).toEqual({ ...kept, count: 'A: 2' })

  const page = FILES['app/views/index.tsx'].replace('first', 'second').replace('label="A"', 'label="B"').replace('"old"', '"new"').replace('<main>', '<><main>').replace('</main>', '<Counter label="C" /></main><div id="last">last</div></>')

  await writeFiles(root, { 'app/views/index.tsx': page })
  await until(`document.querySelector('h1').textContent === 'second' && !document.querySelector('tsugo-error')`)
  await until(`document.querySelectorAll('#add').length === 2 && document.querySelector('#add').textContent === 'B: 2'`)
  expect(await state()).toEqual({ ...kept, count: 'B: 2', same: 'new' })
  expect(await read(`document.querySelectorAll('#add')[1].textContent`)).toBe('C: 0')
  expect(await read(`document.querySelector('#last').textContent`)).toBe('last')

  await read(`document.querySelectorAll('#add')[1].click()`)
  await until(`document.querySelectorAll('#add')[1].textContent === 'C: 1'`)

  // The layout.
  await writeFiles(root, { 'app/views/_layout.tsx': FILES['app/views/_layout.tsx'].replace('One', 'Two').replace('lang="en"', 'lang="pt"') })
  await until(`document.title === 'Two' && document.documentElement.lang === 'pt'`)
  expect(await state()).toMatchObject({ isSamePage: true, count: 'B: 2', mode: 'dark', modals: 1 })

  // public/ and the config load the page again.
  await writeFiles(root, { 'public/a.txt': 'a' })
  await until(`window.isSamePage === undefined && document.querySelector('#add')`)

  await dev.close()
  await server.stop(true)
}, 30000)
