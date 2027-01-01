import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { build } from '@tsugo/core/build/build'

import { makeApp, removeApps, SHOP } from '@test/app'

afterAll(removeApps)

let root: string

const read = (name: string) => Bun.file(join(root, 'out', name)).text()

beforeAll(async () => {
  root = await makeApp({
    'openapi.yml': SHOP,
    'api/staging.yml': SHOP.replace('title: Shop API', 'title: Staging API'),
    'api/dev.json': JSON.stringify(Bun.YAML.parse(SHOP)),
    'tsconfig.json': JSON.stringify({ compilerOptions: { jsx: 'react-jsx' } }),
    'app/views/index.tsx': 'export default () => <p>home</p>',
    'content/docs/index.md': '# Start',
    'content/docs/dev/index.md': '---\ntitle: Our own page\n---\n\nWe wrote this.',

    'tsugo.config.ts': `
      import { docs } from '@tsugo/plugins/docs'
      import { openapi } from '@tsugo/plugins/openapi'

      export default {
        name: 'Shop',
        url: 'https://example.com',
        csp: true,
        plugins: [
          docs(),
          openapi(),
          openapi({ file: 'api/staging.yml', path: '/docs/staging', page: { title: 'Staging', order: 1 }, sandbox: 'https://sandbox.example.com' }),
          openapi({ file: 'api/dev.json', path: '/docs/dev' }),
        ],
      }`,
  })

  await build(root)
})

test('an app can have many files, each one with its address', async () => {
  const page = await read('docs/staging/orders/create-order.html')

  for (const path of ['/docs/api', '/docs/staging', '/docs/dev']) expect(page).toContain(`href="${path}/orders/create-order"`)

  expect(page).toContain('<span>Staging</span>')

  // A page of the app replaces the page of the plugin.
  expect(await read('docs/dev.html')).toContain('We wrote this.')
})

test('the page of an operation has its two columns, and nothing to send a request', async () => {
  const page = await read('docs/api/orders/create-order.html')
  const text = page.replaceAll(/<!-- -->/g, '')

  expect(text).toContain('data-wide="true"')
  expect(text).toContain('<span class="docs-badge" data-badge="POST">POST</span><code><span>https://api.example.com/v2</span>/orders</code>')
  expect(text).toContain('{This text} is not code, and <b>this</b> is HTML.')
  expect(text).toContain('<h2 id="body">Body<em class="api-required">required</em></h2>')
  expect(text).toContain('<summary>2 options</summary>')
  expect(text).toContain('<strong id="422" data-status="4">422</strong>')
  expect(text).toContain('shiki')
  // The search has its own <input>, before the text.
  expect(text.slice(text.indexOf('<main'))).not.toMatch(/<form|<textarea|<input(?! type="radio")|Try it/)
})

test('with a sandbox, an operation has the button, and the policy has the address', async () => {
  expect(await read('docs/staging/orders/create-order.html')).toContain('Try it')
  expect(await read('_headers')).toContain("connect-src 'self' https://sandbox.example.com;")
})

test('a response without a content does not open, and one with only headers does', async () => {
  const page = await read('docs/api/orders/delete-order.html')

  expect(page).toContain('This operation is deprecated.')
  expect(page).toContain('The request is also good without it.')
  expect(page).toContain('Use one of these.')
  expect(page).toContain('<div class="api-response"><strong id="204"')
  expect(await read('docs/api/orders/list-orders.html')).toContain('X-Total')
})

test('the search, the .md files and the files for language models have the operations', async () => {
  const index = await Bun.file(join(root, 'out/docs/search.json')).json() as string[][]

  expect(index.find(([href]) => href === '/docs/api/orders/list-orders#query-parameters')).toEqual(['/docs/api/orders/list-orders#query-parameters', 'List orders', 'Query parameters', expect.stringContaining('How many orders.')])
  expect(await read('docs/api/orders/list-orders.md')).toStartWith('# List orders\n\nGives the newest orders first.\n\n`GET https://api.example.com/v2/orders`')
  expect(await read('llms.txt')).toContain('[List orders](https://example.com/docs/api/orders/list-orders.md)')
  expect(await read('sitemap.xml')).toContain('https://example.com/docs/api/orders/list-orders')
})

test('each heading of the search is on the page', async () => {
  const index = await Bun.file(join(root, 'out/docs/search.json')).json() as string[][]
  const links = index.map(([href = '']) => href.split('#')).filter(([path = '', id]) => id && path.startsWith('/docs/api'))

  expect(links.length).toBeGreaterThan(20)

  for (const [path, id] of links) expect(await read(`${path}.html`)).toContain(`id="${id}"`)
})
