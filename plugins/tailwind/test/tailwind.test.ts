import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'
import { readLibrary } from '@tsugo/plugins/tailwind/library'

const roots: string[] = []

afterAll(() => roots.forEach(root => rmSync(root, { recursive: true, force: true })))

const base = {
  'tsugo.config.ts': `import { tailwind } from '${join(import.meta.dir, '../src/index.ts')}'\nexport default { name: 'Test', url: 'https://example.com', plugins: [tailwind()] }`,
  'tsconfig.json': '{ "compilerOptions": { "jsx": "react-jsx", "paths": { "@/*": ["./app/*"] } } }',
  'app/site.css': '@import "tailwindcss";',
  'app/views/index.tsx': 'import "@/site.css"\nexport default () => <p className="mt-[13px]">text</p>',
}

async function built(files: Record<string, string>) {
  const root = mkdtempSync(join(import.meta.dir, '.tmp-'))

  roots.push(root)

  await Promise.all(Object.entries({ ...base, ...files }).map(([name, text]) => Bun.write(join(root, name), text)))
  await build(root)

  const read = (name: string) => Bun.file(join(root, 'out', name)).text()
  const html = await read('index.html')
  const css = /href="(\/_tsugo\/[^"]+\.css)"/.exec(html)![1]!

  return { root, html, css: await read(css) }
}

test('the classes of the pages, the islands and the content are in the CSS', async () => {
  const { css } = await built({
    'app/box.client.tsx': 'export default () => <b className="mb-[17px]" />',
    'content/post.mdx': '# Post\n\n<p className="pt-[19px]">Text</p>',
    'app/site.css': '@import "tailwindcss";\n@theme { --color-brand: #123456; }\n.button { @apply bg-brand; }',
  })

  for (const value of ['13px', '17px', '19px', '#123456']) expect(css).toContain(value)
})

test('an old build, and the folders that the CSS refuses, are not source', async () => {
  const { css } = await built({
    'out/old.html': '<p class="mt-[91px]">',
    '.tsugo/old.js': '"mt-[92px]"',
    'app/lib/other.ts': 'export const name = "mt-[93px]"',
    'app/site.css': '@import "tailwindcss" source("./views");',
  })

  expect(css).toContain('13px')

  for (const value of ['91px', '92px', '93px']) expect(css).not.toContain(value)
})

test('without automatic source, the CSS says what it needs', async () => {
  const { css } = await built({ 'app/site.css': '@import "tailwindcss" source(none);\n@source inline("mt-[21px]");' })

  expect(css).toContain('21px')
  expect(css).not.toContain('13px')
})

test('CSS Modules, normal CSS and images continue to work', async () => {
  const { html, css } = await built({
    'app/views/index.tsx': 'import "@/site.css"\nimport "@/plain.css"\nimport styles from "@/a.module.css"\nexport default () => <p className={styles.title}>text</p>',
    'app/a.module.css': '@reference "tailwindcss";\n.title { @apply mt-[23px]; }',
    'app/plain.css': '.plain { color: red }',
    'app/parts/image.css': '.image { background: url(./dot.svg) }',
    'app/parts/dot.svg': '<svg xmlns="http://www.w3.org/2000/svg"><!-- a comment that makes this file larger than an address in the CSS --></svg>',
    'app/site.css': '@import "tailwindcss";\n@import "./parts/image.css";',
  })

  const name = /<p class="([^"]+)"/.exec(html)![1]!

  expect(name).not.toBe('title')
  expect(css).toContain(`.${name}`)
  expect(css).toContain('23px')
  expect(css).toContain('.plain')
  expect(css).toMatch(/url\("?(data:image\/svg|\/_tsugo\/dot-)/)
})

test('the documentation keeps its look, and the page can use classes', async () => {
  const { css } = await built({
    'tsugo.config.ts': `import { docs } from '@tsugo/plugins/docs'\nimport { tailwind } from '${join(import.meta.dir, '../src/index.ts')}'\nexport default { name: 'Test', url: 'https://example.com', plugins: [docs(), tailwind()] }`,
    'app/views/_layout.tsx': 'import "@/site.css"\nexport default ({ children }) => <html><body>{children}</body></html>',
    'app/views/index.tsx': 'export default () => <p>text</p>',
    'content/docs/index.mdx': '# Start\n\n<p className="mt-[29px]">Text</p>',
  })

  expect(css).toContain('29px')

  // The later layer wins: the reset of Tailwind must not remove the look of the documentation.
  expect(css.indexOf('@layer base')).toBeGreaterThan(-1)
  expect(css.indexOf('@layer tsugo-docs')).toBeGreaterThan(css.indexOf('@layer base'))
})

test('an error has the name of the file', async () => {
  expect(built({ 'app/site.css': '@import "tailwindcss";\n.a { @apply nothing-here; }' })).rejects.toThrow('app/site.css: Cannot apply unknown utility class `nothing-here`')
})

test('without the packages of Tailwind, the error says what to install', async () => {
  const missing = () => Promise.reject(new Error("Cannot find module '@tailwindcss/node'"))

  await expect(readLibrary(missing)).rejects.toThrow('pnpm add -D tailwindcss @tailwindcss/node @tailwindcss/oxide')
})
