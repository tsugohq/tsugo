import { afterAll, expect, test } from 'bun:test'

import { build } from '@tsugo/core/build/build'
import { scan } from '@tsugo/core/manifest/scan'

import { type Files, makeApp, page, read, removeApps, TSCONFIG } from '@test/app'

afterAll(removeApps)

const COUNTER = 'import { useState } from "react"\nexport default function Counter() { const [a, set] = useState(7); return <button type="button" onClick={() => set(a + 1)}>{a}</button> }'

test('.server.tsx is the same page, layout and 404 as .tsx', async () => {
  const root = await makeApp({
    'app/views/_layout.server.tsx': 'export default ({ children }) => <html><body><nav>menu</nav>{children}</body></html>',
    'app/views/_404.server.tsx': page('nothing here'),
    'app/views/index.server.tsx': page('home'),
    'app/views/orders/_layout.server.tsx': 'export default ({ children }) => <section>{children}</section>',
    'app/views/orders/index.server.tsx': page('orders'),
    'app/views/plain.tsx': page('plain'),
  })

  expect(scan(root, 'static').views.map(({ path }) => path)).toEqual(['/', '/orders', '/plain'])

  await build(root)

  expect(await read(root, 'out/index.html')).toContain('<nav>menu</nav>')
  expect(await read(root, 'out/orders.html')).toContain('<section>')
  expect(await read(root, 'out/404.html')).toContain('nothing here')
})

test('outside app/views, .web.tsx is the same as .client.tsx', async () => {
  const root = await makeApp({
    'app/views/index.tsx': 'import A from "@/a.web"\nimport B from "./b.client"\nexport default () => <main><A /><B /></main>',
    'app/a.web.tsx': COUNTER,
    'tsconfig.json': TSCONFIG,
    'app/views/b.client.tsx': COUNTER,
  })

  expect(scan(root, 'static').views.map(({ path }) => path)).toEqual(['/'])

  await build(root)

  const html = await read(root, 'out/index.html')

  expect(html.match(/<tsugo-island /g)).toHaveLength(2)
  expect(html).toMatch(/src="\/_tsugo\/a_\w+-\w+\.js"/)
})

const SECRET = 'export const secret = "very-secret"\nexport default () => <b>{secret}</b>'

const refused: Array<[title: string, files: Files, message: string]> = [
  ['two files are the same page', { 'app/views/index.tsx': page('a'), 'app/views/index.server.tsx': page('b') }, 'Two files are the same view. Keep one of them:\n  app/views/index.server.tsx\n  app/views/index.tsx'],
  ['a page and a live page are the same', { 'app/views/a.tsx': page('a'), 'app/views/a.web.tsx': COUNTER }, 'for example in app/components'],
  ['a layout is live', { 'app/views/index.tsx': page('a'), 'app/views/_layout.web.tsx': COUNTER }, 'only _layout.tsx'],
  ['a live page has a load', { 'app/views/index.web.tsx': `${COUNTER}\nexport const load = () => ({})` }, 'app/views/index.web.tsx is a live page, and its code goes to the browser. So it cannot export "load"'],
  ['a page with "use client" has a load', { 'app/views/index.tsx': `'use client'\n${COUNTER}\nexport const load = () => ({})` }, 'app/views/index.tsx is a live page'],
  ['a .server.tsx file has code for the browser', { 'app/views/index.tsx': 'import P from "../components/part.server"\nexport default () => <P />', 'app/components/part.server.tsx': COUNTER }, 'Change the name of the file to app/components/part.client.tsx'],
  ['an island imports a .server.ts file', { 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />', 'app/i.client.tsx': 'import { key } from "./keys.server"\nexport default () => <p>{key}</p>', 'app/keys.server.ts': 'export const key = "SECRET"' }, 'app/i.client.tsx imports app/keys.server.ts, and its code goes to the browser'],
  ['an island imports a .server.tsx file', { 'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <I />', 'app/i.client.tsx': 'import S from "./s.server"\nexport default () => <S />', 'app/s.server.tsx': SECRET }, 'app/i.client.tsx imports app/s.server.tsx, and its code goes to the browser'],
  ['another file brings it to the island', { 'tsconfig.json': TSCONFIG, 'app/views/index.tsx': 'import I from "../i.web"\nexport default () => <I />', 'app/i.web.tsx': 'import M from "./middle"\nexport default () => <M />', 'app/middle.tsx': 'import S from "@/s.server"\nexport default () => <S />', 'app/s.server.tsx': SECRET }, 'app/middle.tsx imports app/s.server.tsx'],
]

test.each(refused)('the build stops: %s', async (_, files, message) => {
  await expect(build(await makeApp(files))).rejects.toThrow(message)
})

test('a page can use a .server.tsx component, and an island can use its types', async () => {
  const root = await makeApp({
    'app/views/index.tsx': 'import S from "../s.server"\nimport I from "../i.client"\nexport default () => <main><S /><I /></main>',
    'app/i.client.tsx': 'import type { Row } from "./s.server"\nexport default () => { const row: Row = { id: 1 }; return <i>{row.id}</i> }',
    'app/s.server.tsx': `export type Row = { id: number }\n${SECRET}`,
  })

  await build(root)

  expect(await read(root, 'out/index.html')).toContain('very-secret')
})
