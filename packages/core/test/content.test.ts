import { afterAll, expect, test } from 'bun:test'

import { createPreview } from '@tsugo/core/adapters/preview'
import { build } from '@tsugo/core/build/build'

import { buildStatic, type Files, makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const config = (plugins: string, imports = '') => `${imports}\nexport default { name: 'Test', url: 'https://example.com', plugins: [${plugins}] }`

const DOCS = config('docs()', 'import { docs } from "@tsugo/docs"')

async function built(files: Files) {
  const root = await makeApp(files)
  const result = await buildStatic(root)

  return { root, result }
}

test('a Markdown file is a page, with the layout of its address', async () => {
  const { root, result } = await built({
    'content/notes/first.md': '# First & *best*\n\nText with `code`.\n\n| A |\n|---|\n| b |\n\n```ts\nconst a = 1\n```\n',
    'app/views/_layout.tsx': 'export default ({ children }) => <html><body>{children}</body></html>',
    'app/views/notes/_layout.tsx': 'export default ({ children }) => <section>{children}</section>',
  })

  const html = await read(root, 'out/notes/first.html')

  expect(result.pages).toEqual(['/notes/first'])
  expect(html).toContain('<title>First &amp; best</title>')
  expect(html).toMatch(/<section><h1 id="first--best">/)
  expect(html).toContain('<td>b</td>')
  expect(html).toContain('light-dark(')
  expect(await read(root, 'out/llms.txt')).toContain('- [First & best](https://example.com/notes/first)')
})

test('MDX has components and islands, and its title becomes the heading', async () => {
  const { root } = await built({
    'content/a.mdx': '---\ntitle: My page\ndescription: Short "text"\n---\n\nimport I from "../app/i.client"\n\n<I n={2} />\n\n{1 + 1}',
    'app/i.client.tsx': 'export default ({ n }) => <b>{n}</b>',
  })

  const html = await read(root, 'out/a.html')

  expect(html).toContain('<h1>My page</h1>')
  expect(html).toContain('content="Short &quot;text&quot;"')
  expect(html).toContain('<b>2</b></tsugo-island>')
  expect(html).not.toContain('title: My page')
})

test('load receives the content, in order', async () => {
  const { root } = await built({
    'app/views/index.tsx': 'export const load = ({ content }) => ({ list: content.map(p => p.title + p.data.tag).join() })\nexport default ({ list }) => <p>{list}</p>',
    'content/a.md': '---\ntitle: A\ntag: 1\n---',
    'content/b.md': '---\ntitle: B\norder: 2\ntag: 2\n---',
    'content/c.md': '---\ntitle: C\norder: 1\ntag: 3\n---',
  })

  expect(await read(root, 'out/index.html')).toContain('<p>C3,B2,A1</p>')
})

test('Tailwind works as a plugin of the bundler', async () => {
  const { root } = await built({
    'tsugo.config.ts': config('{ name: "tailwind", bundler: [tailwind] }', 'import tailwind from "bun-plugin-tailwind"'),
    'app/views/_layout.tsx': 'import "../site.css"\nexport default ({ children }) => <html><body>{children}</body></html>',
    'app/views/index.tsx': 'import I from "../i.client"\nexport default () => <p className="mt-[13px]"><I /></p>',
    'app/i.client.tsx': 'export default () => <b className="mb-[17px]" />',
    'app/site.css': '@import "tailwindcss";',
  })

  const css = /href="(\/_tsugo\/[^"]+\.css)"/.exec(await read(root, 'out/index.html'))![1]!
  const text = await read(root, `out${css}`)

  expect(text).toContain('13px')
  expect(text).toContain('17px')
}, 20000)

test('200 pages of documentation', async () => {
  const pages = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`content/docs/part-${i % 10}/page-${i}.mdx`, `---\ntitle: Page ${i}\n---\n\n## One\n\nWord${i}.\n\n## Two\n\n\`\`\`ts\nconst a = ${i}\n\`\`\`\n`]))
  const { root, result } = await built({ 'tsugo.config.ts': DOCS, 'content/docs/index.md': '# Start', ...pages })
  const html = await read(root, 'out/docs/part-3/page-13.html')

  expect(result.pages).toHaveLength(201)
  expect(html).toContain('aria-current="page">Page 13</a>')
  expect(html).toContain('<strong>Part 3</strong>')
  expect(await read(root, 'out/docs/search.json')).toContain('"/docs/part-3/page-13#one"')
}, 30000)

test.if(process.platform === 'darwin')('search, tabs and copy work in a real browser', async () => {
  const { root } = await built({
    'tsugo.config.ts': DOCS,
    'content/docs/index.mdx': '# Start\n\n<Tabs>\n<Tab label="One">first</Tab>\n<Tab label="Two">second</Tab>\n</Tabs>\n\n```sh\nls\n```',
    'content/docs/other.md': '# Outra página\n\n## Instalação\n\nTexto.',
  })

  const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: await createPreview(root) })

  await using view = new Bun.WebView({ width: 1000, height: 700 })

  await view.navigate(`${server.url.href}docs`)
  await Bun.sleep(300)

  const state = await view.evaluate(`(async () => {
    const wait = () => new Promise(done => setTimeout(done, 200))

    document.querySelectorAll('.docs-tabs label')[1].click()
    document.querySelector('.docs-search').click()

    await wait()

    const input = document.querySelector('.docs-dialog input')

    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'instalacao')
    input.dispatchEvent(new Event('input', { bubbles: true }))

    await wait()

    return {
      tabs: [...document.querySelectorAll('.docs-tabs > div')].map(tab => getComputedStyle(tab).display),
      links: [...document.querySelectorAll('.docs-dialog a')].map(link => decodeURIComponent(link.getAttribute('href'))),
      copy: document.querySelectorAll('.docs-copy').length,
    }
  })()`)

  await server.stop(true)

  expect(state).toEqual({ tabs: ['none', 'block'], links: ['/docs/other#instalação'], copy: 1 })
}, 20000)

const refused: Array<[string, Files, string]> = [
  ['content without a title', { 'content/a.md': 'text' }, 'content/a.md needs a title'],
  ['wrong MDX', { 'content/a.mdx': '# A\n\n<B>' }, '\n  content/a.mdx: Expected a closing tag for `<B>` (3:1'],
  ['wrong YAML', { 'content/a.md': '---\ntitle: [\n---' }, 'content/a.md: the values at the top are not valid YAML'],
  ['wrong order', { 'content/a.md': '---\ntitle: A\norder: first\n---' }, '"order" must be a number'],
  ['content and view with one address', { 'content/a.md': '# A', 'app/views/a.tsx': page('a') }, 'Two files have the address /a'],
  ['content with a parameter', { 'content/[a].md': '# A' }, 'cannot have a parameter'],
  ['a component that does not exist', { 'content/a.mdx': '# A\n\n<Nothing />' }, 'Nothing'],
  ['a plugin that is not called', { 'tsugo.config.ts': config('docs', 'import { docs } from "@tsugo/docs"'), 'content/a.md': '# A' }, 'is not a plugin'],
]

test.each(refused)('the build stops: %s', async (_, files, message) => {
  await expect(build(await makeApp(files))).rejects.toThrow(message)
})

test('an app changes the layout, a component and the colors of the docs', async () => {
  const { root } = await built({
    'tsugo.config.ts': config('docs({ layout: "app/docs/layout.tsx", components: "app/docs/parts.tsx" })', 'import { docs } from "@tsugo/docs"'),
    'app/docs/layout.tsx': `
      import '@tsugo/docs/docs.css'
      import { load, NextLinks } from '@tsugo/docs/parts'
      export { load }
      export default ({ children, ...docs }) => <article>{docs.menu.length}{children}<NextLinks {...docs} /></article>
    `,
    'app/docs/parts.tsx': 'export const Callout = ({ children }) => <blockquote>{children}</blockquote>',
    'app/views/_layout.tsx': 'import "../a.css"\nexport default ({ children }) => <html><body>{children}</body></html>',
    'app/a.css': '.tsugo-docs { --docs-accent: green }',
    'content/docs/a.mdx': '# A\n\n<Callout>Text</Callout>\n\n<Steps>Step</Steps>',
    'content/docs/b.md': '# B',
  })

  const html = await read(root, 'out/docs/a.html')

  expect(html).toMatch(/<article>1<h1.*<blockquote>.*Text.*<\/blockquote>.*docs-steps.*href="\/docs\/b".*<\/article>/s)
  expect(html).not.toContain('docs-menu')
  expect(html).not.toContain('<script')

  const css = await read(root, `out${/href="(\/_tsugo\/[^"]+\.css)"/.exec(html)![1]}`)

  expect(css).toMatch(/@layer tsugo-docs/)
  expect(css).toMatch(/--docs-accent: ?green/)
})
