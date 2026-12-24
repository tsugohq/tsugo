import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { build } from '@tsugo/core/build/build'

import { type Files, makeApp, removeApps, TSCONFIG, writeFiles } from '@test/app'

afterAll(removeApps)

const counter = "import { useState } from 'react'\nexport default function Counter() { const [count, setCount] = useState(5); return <button type=\"button\" onClick={() => setCount(count + 1)}>{count}</button> }"

const base: Files = {
  'tsconfig.json': TSCONFIG,
  'app/components/counter.tsx': `'use client'\n\n${counter}`,
  'app/views/index.tsx': 'import Counter from "@/components/counter"\nexport default () => <main><Counter /></main>',
}

async function pageOf(files: Files): Promise<string> {
  const root = await makeApp({ ...base, ...files })

  await build(root)

  return Bun.file(`${root}/out/index.html`).text()
}

const errorOf = (files: Files) => pageOf(files).then(() => 'no error', (error: Error) => error.message)

test("outside app/views, 'use client' makes a live component with any name", async () => {
  const html = await pageOf({})

  expect(html).toContain('data-name="counter_')
  expect(html).toContain('>5</button>')
  expect(html).toMatch(/<script async="" type="module" src="\/_tsugo\/counter_/)
})

test('without it, the message says what to write', async () => {
  const error = await errorOf({ 'app/components/counter.tsx': counter })

  expect(error).toContain("app/components/counter.tsx: useState, onClick of <button>\n    Write 'use client' at the top of the file.")
  expect(error).not.toContain('.client')
})

test('a live component can use another one, and a file with more exports', async () => {
  const html = await pageOf({
    'app/components/box.tsx': "'use client'\nimport Counter from './counter'\nimport { Label, useOpen } from './parts'\nexport default function Box() { const isOpen = useOpen(); return <div><Label />{isOpen && <Counter />}</div> }",
    'app/components/parts.tsx': "'use client'\nimport { useState } from 'react'\nexport const useOpen = () => useState(true)[0]\nexport function Label() { return <b>label</b> }",
    'app/views/index.tsx': 'import Box from "@/components/box"\nexport default () => <Box />',
  })

  expect(html.match(/<tsugo-island/g)).toHaveLength(1)
  expect(html).toContain('<b>label</b>')
  expect(html).toContain('>5</button>')
})

test('a page cannot use a live file with more exports', async () => {
  expect(await errorOf({ 'app/components/counter.tsx': `'use client'\n${counter}\nexport const a = 1` })).toContain("It has 'use client', but a live file must export only a default component.")
})

test("a layout stays on the server, also with 'use client'", async () => {
  const html = await pageOf({ 'app/views/_layout.tsx': "'use client'\nexport default ({ children }: { children: React.ReactNode }) => <html><body>{children}</body></html>".replace('React.ReactNode', 'import("react").ReactNode') })

  expect(html.match(/<tsugo-island/g)).toHaveLength(1)
  expect(html).toStartWith('<!DOCTYPE html><html>')
})

test("dev sees 'use client' when a person writes it", async () => {
  const root = await makeApp({ ...base, 'app/components/counter.tsx': '\nexport default () => <p>plain</p>' })
  const dev = await createDev(root, () => {})
  const text = async () => (await dev.fetch(new Request('http://localhost:3000/'))).text()

  try {
    expect(await text()).not.toContain('<tsugo-island')

    await writeFiles(root, { 'app/components/counter.tsx': base['app/components/counter.tsx']! })

    const limit = Date.now() + 5000

    while (!(await text()).includes('<tsugo-island') && Date.now() < limit) await Bun.sleep(20)

    expect(await text()).toContain('<tsugo-island')
  } finally {
    await dev.close()
  }
})
