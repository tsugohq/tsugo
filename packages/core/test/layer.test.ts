import { afterAll, beforeAll, expect, test } from 'bun:test'
import { join } from 'node:path'

import { createServer } from '@tsugo/core/adapters/server'
import { build } from '@tsugo/core/build/build'
import { prepare } from '@tsugo/core/build/prepare'
import { findPlace, matcherOf, withLang, withPrefixes } from '@tsugo/core/runtime/layer'

import { makeApp, page, read, removeApps, routesFile, SECRET } from '@test/app'

const config = (more = "output: 'server'") => `
import { join } from 'node:path'
import { defineConfig } from '@tsugo/core'

const layer = (name, more) => ({ name, layer: { file: join(import.meta.dir, 'layers', name + '.ts'), ...more } })

export default defineConfig({
  name: 'Test',
  url: 'https://example.com',
  headers: { '/shop': { 'x-shop': 'yes' } },
  ${more},
  plugins: [
    { ...layer('one', { options: { word: 'hello' }, prefixes: ['/pt'], redirects: ['/en'] }), types: root => 'interface Words {\\n  root: ' + JSON.stringify(typeof root) + '\\n}\\n' },
    layer('two'),
  ],
})
`

const FILES = {
  'tsugo.config.ts': config(),

  'layers/one.ts': `
export const loaded = () => { globalThis.loadedLayers = (globalThis.loadedLayers ?? 0) + 1 }

export async function around({ request, options, find, url, cookies, session }, next) {
  const { pathname } = new URL(request.url)
  const place = find(pathname)

  if (pathname === '/place') return Response.json({ url, options, places: request.headers.get('x-ask').split(' ').map(find) })
  if (pathname === '/broken') throw new Error('the layer broke')
  if (pathname === '/seen') cookies.set('seen', String((await session()).get('name') ?? 'nobody'))
  if (place.prefix === '/en') return Response.redirect(url + place.path, 307)

  const response = await next({ lang: () => place.prefix.slice(1) || 'en', head: ({ isPublic }) => '<meta name="one" content="' + isPublic + '"/>' })

  response.headers.append('x-order', 'one')

  return response
}`,

  'layers/two.ts': `
export async function around(ctx, next) {
  const response = await next({ head: () => '<meta name="two"/>' })

  response.headers.append('x-order', 'two')

  return response
}`,

  'config/routes.ts': routesFile("get('/report', 'report')", "get('/files/*path', 'report')", "post('/shop', 'report')"),
  'app/actions/report.ts': 'export default ({ request, params }) => ({ url: request.url, params })',
  'app/views/_layout.tsx': 'export default ({ children }) => <html className="a" lang="xx"><head /><body>{children}</body></html>',
  'app/views/index.tsx': page('home'),
  'app/views/shop.tsx': 'export const load = ({ fullUrl, route }) => ({ fullUrl, route })\nexport default ({ fullUrl, route }) => <p>{`${fullUrl} ${route}`}</p>',
  'app/views/hidden.tsx': `export const seo = { index: false }\n${page('hidden')}`,
  'app/views/[page].tsx': page('any'),
  'app/views/pt/own.tsx': page('own'),
  'content/help.md': '# Help',
}

let ask: (path: string, init?: RequestInit) => Promise<Response>
let stop: () => Promise<void>

beforeAll(async () => {
  const root = await makeApp(FILES)
  const { manifest, assets, entry, config } = await prepare(root)
  const { modules } = await import(entry)
  const server = await createServer({ modules, manifest, assets, config }, root, { SESSION_SECRET: SECRET })

  expect(await read(root, '.tsugo/types.d.ts')).toContain('    interface Words {\n      root: "string"\n    }')

  ask = async (path, init) => server.fetch(new Request(`https://example.com${path}`, init))
  stop = server.stop
})

afterAll(async () => {
  await stop()

  removeApps()
})

test('a layer runs around each request, the first plugin outside', async () => {
  const response = await ask('/shop')
  const text = await response.text()

  expect(response.headers.get('x-order')).toBe('two, one')
  expect(text).toContain('<html lang="en" class="a">')
  expect(text).toContain('<meta name="one" content="true"/><meta name="two"/>')
  expect((globalThis as { loadedLayers?: number }).loadedLayers).toBeGreaterThan(0)
})

test('an address with a prefix gets the same page, and the page knows the complete address', async () => {
  const response = await ask('/pt/shop?a=1')
  const text = await response.text()

  expect(text).toContain('<html lang="pt" class="a">')
  expect(text).toContain('<p>https://example.com/pt/shop?a=1 /shop</p>')
  expect(text).toContain('<link rel="canonical" href="https://example.com/pt/shop"/>')

  // The headers of the config are for the page, in each language.
  expect(response.headers.get('x-shop')).toBe('yes')
  expect(await (await ask('/pt/files/a/b')).json()).toEqual({ url: 'https://example.com/pt/files/a/b', params: { path: 'a/b' } })
  expect(await (await ask('/pt/own')).text()).toContain('<p>own</p>')
  expect((await ask('/pt/shop/', { redirect: 'manual' })).headers.get('location')).toBe('/pt/shop')
})

test('a layer can answer before the routes', async () => {
  expect((await ask('/en/shop')).headers.get('location')).toBe('https://example.com/shop')

  const seen = await ask('/seen')

  expect(seen.headers.get('set-cookie')).toContain('seen=nobody')
})

test('a page that is not public does not get the tags for search engines', async () => {
  expect(await (await ask('/hidden')).text()).toContain('<meta name="one" content="false"/>')
  expect(await (await ask('/not/here', { headers: { accept: 'text/html' } })).text()).toContain('<meta name="one" content="false"/>')
})

test('an error in a layer is an error 500', async () => {
  const log = console.error

  console.error = () => {}

  const { status } = await ask('/broken').finally(() => (console.error = log))

  expect(status).toBe(500)
})

test('a layer finds the page of an address', async () => {
  const response = await ask('/place', { headers: { 'x-ask': '/shop /report /any /pt/help /pt/own /ptx /pt /en//evil.com' } })
  const { places, ...others } = (await response.json()) as { places: object[] }

  expect(others).toEqual({ url: 'https://example.com', options: { word: 'hello' } } as never)

  expect(places).toEqual([
    { prefix: '', path: '/shop', isOwn: false, page: 'view' },

    // An action, and not the page /:page.
    { prefix: '', path: '/report', isOwn: false },
    { prefix: '', path: '/any', isOwn: false, page: 'view' },
    { prefix: '/pt', path: '/help', isOwn: false, page: 'content' },
    { prefix: '/pt', path: '/pt/own', isOwn: true, page: 'view' },
    { prefix: '', path: '/ptx', isOwn: false, page: 'view' },
    { prefix: '/pt', path: '/', isOwn: false, page: 'view' },
    { prefix: '/en', path: '/evil.com', isOwn: false, page: 'view' },
  ])
})

test('a static site and the sitemap have the pages with a prefix', async () => {
  // A static site has no server for them.
  const files = Object.fromEntries(Object.entries(FILES).filter(([name]) => !/routes|report|\[page\]/.test(name)))
  const root = await makeApp({ ...files, 'tsugo.config.ts': config("output: 'static'").replace(/headers: .*\n/, '') })
  const result = await build(root)

  expect(result.output === 'static' && result.pages.toSorted()).toEqual(['/', '/help', '/hidden', '/pt', '/pt/hidden', '/pt/own', '/pt/shop', '/shop'])
  expect(await read(root, 'out/pt/shop.html')).toContain('<html lang="pt"')
  expect(await Bun.file(join(root, 'out/en/shop.html')).exists()).toBe(false)
  expect(await read(root, 'out/sitemap.xml')).toContain('https://example.com/pt/shop')
})

test('the small functions', () => {
  const none = { all: [], pages: [] }

  expect(findPlace('/pt/a', [], none)).toEqual({ prefix: '', path: '/pt/a', isOwn: false, page: undefined })
  expect(matcherOf('/a.b/:id')('/a.b/1')).toBe(true)
  expect(matcherOf('/a.b/:id')('/axb/1')).toBe(false)
  expect(withPrefixes('/', false, [], ['/pt'])).toEqual(['/', '/pt'])
  expect(withPrefixes('/a', false, ['/pt/a'], ['/pt'])).toEqual(['/a'])
  expect(withPrefixes('/a', true, [], ['/pt'])).toEqual(['/a'])
  expect(withLang('<html>', undefined)).toBe('<html>')
  expect(withLang('<!DOCTYPE html><html dir="ltr"><p lang="x">', 'pt')).toBe('<!DOCTYPE html><html lang="pt" dir="ltr"><p lang="x">')
})
