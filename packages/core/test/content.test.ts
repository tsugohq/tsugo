import { afterAll, expect, test } from 'bun:test'

import { createDev } from '@tsugo/core/adapters/dev'
import { createPreview } from '@tsugo/core/adapters/preview'
import { build } from '@tsugo/core/build/build'

import { buildStatic, type Files, makeApp, page, read, removeApps } from '@test/app'

afterAll(removeApps)

const config = (plugins: string, imports = '') => `${imports}\nexport default { name: 'Test', url: 'https://example.com', plugins: [${plugins}] }`

const DOCS = config('docs()', 'import { docs } from "@tsugo/plugins/docs"')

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

test('200 pages of documentation', async () => {
  const pages = Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`content/docs/part-${i % 10}/page-${i}.mdx`, `---\ntitle: Page ${i}\n---\n\n## One\n\nWord${i}.\n\n## Two\n\n\`\`\`ts\nconst a = ${i}\n\`\`\`\n`]))
  const { root, result } = await built({ 'tsugo.config.ts': DOCS, 'content/docs/index.md': '# Start', ...pages })
  const html = await read(root, 'out/docs/part-3/page-13.html')

  // The ten folders have a page too.
  expect(result.pages).toHaveLength(211)
  expect(html).toContain('aria-current="page"><span>Page 13</span></a>')
  expect(html).toContain('<span>Part 3</span>')
  expect(await read(root, 'out/docs/search.json')).toContain('"/docs/part-3/page-13#one"')
})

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
})

const refused: Array<[string, Files, string]> = [
  ['content without a title', { 'content/a.md': 'text' }, 'content/a.md needs a title'],
  ['wrong MDX', { 'content/a.mdx': '# A\n\n<B>' }, '\n  content/a.mdx: Expected a closing tag for `<B>` (3:1'],
  ['wrong YAML', { 'content/a.md': '---\ntitle: [\n---' }, 'content/a.md: the values at the top are not valid YAML'],
  ['wrong order', { 'content/a.md': '---\ntitle: A\norder: first\n---' }, '"order" must be a number'],
  ['content and view with one address', { 'content/a.md': '# A', 'app/views/a.tsx': page('a') }, 'Two files have the address /a'],
  ['content with a parameter', { 'content/[a].md': '# A' }, 'cannot have a parameter'],
  ['a component that does not exist', { 'content/a.mdx': '# A\n\n<Nothing />' }, 'Nothing'],
  ['a plugin that is not called', { 'tsugo.config.ts': config('docs', 'import { docs } from "@tsugo/plugins/docs"'), 'content/a.md': '# A' }, 'is not a plugin'],
]

test.each(refused)('the build stops: %s', async (_, files, message) => {
  await expect(build(await makeApp(files))).rejects.toThrow(message)
})

test('an app changes the layout, a component and the colors of the docs', async () => {
  const { root } = await built({
    'tsugo.config.ts': config('docs({ layout: "app/docs/layout.tsx", components: "app/docs/parts.tsx" })', 'import { docs } from "@tsugo/plugins/docs"'),
    'app/docs/layout.tsx': `
      import '@tsugo/plugins/docs/docs.css'
      import { load, NextLinks } from '@tsugo/plugins/docs/parts'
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

const FOLDERS = config('{ name: "p", layouts: [{ path: "/docs", file: import.meta.dir + "/app/plugin.tsx", ownsTitle: true, folderPages: true }], files: ({ content }) => ({ "list.json": JSON.stringify(content) }) }')
const PLUGIN_LAYOUT = 'export const load = ({ page }) => ({ page })\nexport default ({ page, children }) => <main title={page.title} data-empty={page.isEmpty}>{children}</main>'

test('a folder without an index page has a page, if a plugin fills it', async () => {
  const { root, result } = await built({
    'tsugo.config.ts': FOLDERS,
    'app/plugin.tsx': PLUGIN_LAYOUT,
    'content/docs/big-ideas/deep/a.md': '---\ntitle: A\n---\n\nThe text.',
    'content/docs/api/b.md': '# B',
    'content/docs/api/index.md': '---\ntitle: API\n---\n',
    'content/docs/own/c.md': '# C',
    'content/blog/d.md': '# D',
    'app/views/docs/own/index.tsx': page('own'),
  })

  expect(result.pages.toSorted()).toEqual(['/blog/d', '/docs', '/docs/api', '/docs/api/b', '/docs/big-ideas', '/docs/big-ideas/deep', '/docs/big-ideas/deep/a', '/docs/own', '/docs/own/c'])
  expect(await read(root, 'out/docs/big-ideas.html')).toContain('<main title="Big ideas" data-empty="true"></main>')
  expect(await read(root, 'out/docs/api.html')).toContain('<main title="API" data-empty="true">')
  expect(await read(root, 'out/docs/own.html')).toContain('own')

  const list = JSON.parse(await read(root, 'out/list.json')) as Array<{ path: string; file: string | null; source: string }>
  const fileOf = (path: string) => list.find(page => page.path === path)

  expect(fileOf('/docs/big-ideas/deep/a')).toMatchObject({ file: 'content/docs/big-ideas/deep/a.md', source: 'The text.', isEmpty: false })
  expect(fileOf('/docs/big-ideas')).toMatchObject({ file: null, source: '' })
})

test('docs() makes a page for a folder, and a text for each page', async () => {
  const { root } = await built({ 'tsugo.config.ts': DOCS, 'content/docs/guides/a.mdx': '---\ntitle: Ação\ndescription: The first\n---\n\nText.' })
  const html = await read(root, 'out/docs/guides.html')

  expect(html).toContain('<h1>Guides</h1>')
  expect(html).toContain('href="/docs/guides/a"')
  expect(await read(root, 'out/docs/guides/a.md')).toBe('# Ação\n\nThe first\n\nText.\n')

  const preview = await createPreview(root)

  expect((await preview(new Request('http://localhost/docs/guides/a.md'))).headers.get('content-type')).toBe('text/markdown;charset=utf-8')
})

const TAGS = `
  import type { Load, Page, Paths } from '@tsugo/core'

  type Post = { tags?: string[] }

  export const paths = ({ content }: Pick<Load, 'content'>): Paths => [...new Set(content.flatMap(({ data }) => (data as Post).tags ?? []))].map(tag => ({ tag }))

  export const load = ({ params }: Load) => ({ tag: params.tag })

  export default ({ tag }: Page<typeof load>) => <h1>{tag}</h1>`

test('paths() receives the content, for one page for each tag', async () => {
  const { result } = await built({
    'app/views/tags/[tag].tsx': TAGS,
    'content/a.md': '---\ntags: [go, web]\n---\n# A',
    'content/b.md': '---\ntags: [go]\n---\n# B',
    'content/c.md': '# C',
  })

  expect(result.pages.filter(path => path.startsWith('/tags/'))).toEqual(['/tags/go', '/tags/web'])
})

test('a draft is only in dev', async () => {
  const files = { 'content/blog/ready.md': '# Ready', 'content/blog/later.md': '---\ntitle: Later\ndraft: true\n---\nNot now', 'content/blog/open.md': '---\ndraft: false\n---\n# Open' }
  const { root, result } = await built(files)

  expect(result.pages).toEqual(['/blog/open', '/blog/ready'])

  for (const name of ['sitemap.xml', 'llms.txt', 'llms-full.txt']) expect(await read(root, `out/${name}`)).not.toMatch(/later/i)

  const dev = await createDev(await makeApp(files), () => {})

  expect(await (await dev.fetch(new Request('http://localhost/blog/later'))).text()).toContain('Not now')

  await dev.close()

  await expect(built({ ...files, 'content/blog/later.md': '---\ndraft: "yes"\n---' })).rejects.toThrow('content/blog/later.md: "draft" must be true or false')
})

test('llms-full.txt has the text of all the pages, and llms.txt goes to the Markdown of a plugin', async () => {
  const { root } = await built({
    'tsugo.config.ts': "export default { name: 'My app', url: 'https://example.com', plugins: [{ name: 'texts', files: () => ({ 'docs/a.md': '# A from the plugin\\n' }) }] }",
    'content/docs/a.md': '---\ntitle: A\ndescription: The first\n---\n\nText **a**',
    'content/docs/b.md': '---\ntitle: B\ndescription: The second\n---\n\nText **b**',
    'content/index.md': '# Home\n\nHello',
  })

  const list = await read(root, 'out/llms.txt')
  const full = await read(root, 'out/llms-full.txt')

  expect(list).toStartWith('# My app\n\n> All the pages in one file: https://example.com/llms-full.txt\n\n## Pages\n\n')
  expect(list).toContain('- [A](https://example.com/docs/a.md): The first\n')
  expect(list).toContain('- [B](https://example.com/docs/b): The second\n')
  expect(full).toContain('<page url="https://example.com/docs/a">\n\n# A from the plugin\n\n</page>\n')
  expect(full).toContain('<page url="https://example.com/docs/b">\n\n# B\n\nThe second\n\nText **b**\n\n</page>\n')
  expect(full).toContain('<page url="https://example.com/">\n\n# Home\n\nHello\n\n</page>\n')
})
