import { expect, test } from 'bun:test'

import type { LayerContext, LayerPlace, LayerView } from '@tsugo/core'
import { around, loaded } from '@tsugo/plugins/i18n/layer'
import { i18n } from '@tsugo/plugins/i18n/server'

type Asked = { path: string; headers?: Record<string, string>; method?: string; cookies?: Record<string, string> | null; session?: string; detect?: string[]; to?: string }

/** /cart is a page, /help is one of content/, /pt/about is a file of the app, and /orders is an action. */
function find(address: string): LayerPlace {
  const prefix = ['/en', '/pt'].find(name => address === name || address.startsWith(`${name}/`)) ?? ''
  const isOwn = address === '/pt/about'
  const path = isOwn ? address : address.slice(prefix.length) || '/'

  return { prefix, path, isOwn, page: isOwn || path === '/help' ? 'content' : path === '/cart' ? 'view' : undefined }
}

/** Runs the layer alone, without the build. */
async function run({ path, headers, method, cookies = {}, session, detect = ['url', 'cookie', 'session', 'browser'], to }: Asked) {
  const saved: string[] = []

  let seen = ''
  let view: LayerView | undefined

  const ctx = {
    request: new Request(`http://10.0.0.1${path}`, { method, headers: { host: 'shop.com', ...headers } }),
    options: { languages: ['en', 'pt'], detect },
    url: 'https://shop.com',
    find,
    ...(cookies && { cookies: { get: (name: string) => cookies[name], set: (...parts: unknown[]) => void saved.push(parts.join(' ')) }, session: async () => ({ get: () => session }) }),
  }

  const response = await around(ctx as unknown as LayerContext, async given => {
    view = given
    seen = i18n.language

    return new Response(null, to ? { status: 302, headers: { location: to } } : undefined)
  })

  return { seen, saved, lang: view?.lang?.(), head: view?.head?.({ isPublic: true }) ?? '', status: response.status, to: response.headers.get('location'), vary: response.headers.get('vary') }
}

test('each source gives the language, in the order of the config', async () => {
  loaded!()

  const all = { headers: { 'accept-language': 'pt' }, cookies: { language: 'en' }, session: 'pt' }

  expect(await run({ path: '/orders', ...all })).toMatchObject({ seen: 'en', lang: 'en', vary: null })
  expect(await run({ path: '/orders', ...all, detect: ['session', 'cookie'] })).toMatchObject({ seen: 'pt' })
  expect(await run({ path: '/orders', ...all, cookies: {}, session: undefined })).toMatchObject({ seen: 'pt' })
  expect(await run({ path: '/orders', method: 'POST', ...all, headers: { referer: 'http://shop.com/pt/cart' } })).toMatchObject({ seen: 'pt' })
  expect(await run({ path: '/orders', method: 'POST', cookies: { language: 'pt' }, headers: { referer: 'http://shop.com/cart' } })).toMatchObject({ seen: 'en' })
  expect(await run({ path: '/orders', headers: { referer: 'http://other.com/pt/cart' } })).toMatchObject({ seen: 'en' })
  expect(await run({ path: '/cart', ...all, detect: ['cookie'] })).toMatchObject({ seen: 'en', vary: 'cookie, accept-language' })
})

test('a page has one address in each language', async () => {
  expect(await run({ path: '/cart', cookies: { language: 'pt' } })).toMatchObject({ status: 307, to: '/pt/cart', seen: '' })
  expect(await run({ path: '/en/cart?a=1' })).toMatchObject({ status: 307, to: '/cart?a=1', saved: ['language en [object Object]'] })
  expect(await run({ path: '/pt/cart', cookies: { language: 'pt' } })).toMatchObject({ status: 200, seen: 'pt', saved: [] })
  expect(await run({ path: '/pt/help' })).toMatchObject({ status: 307, to: '/help' })
  expect(await run({ path: '/help', cookies: { language: 'pt' } })).toMatchObject({ status: 200, seen: 'en' })
  expect(await run({ path: '/pt/about' })).toMatchObject({ status: 200, seen: 'pt' })

  // A static site.
  expect(await run({ path: '/pt/cart', cookies: null })).toMatchObject({ status: 200, seen: 'pt' })
  expect(await run({ path: '/cart', cookies: null, headers: { 'accept-language': 'pt' } })).toMatchObject({ status: 200, seen: 'en', vary: null })
})

test('only a page of the app has links to its other languages', async () => {
  expect((await run({ path: '/pt/cart' })).head).toContain('<link rel="alternate" hreflang="pt" href="https://shop.com/pt/cart"/>')
  expect((await run({ path: '/pt/about' })).head).toBe('<meta name="language" content="pt" data-turbo-track="reload"/>')
  expect((await run({ path: '/cart', detect: ['cookie'] })).head).not.toContain('hreflang')
})

test.each([
  ['/cart?a=1#b', '/pt/cart?a=1#b'],
  ['https://shop.com/cart', 'https://shop.com/pt/cart'],
  ['http://10.0.0.1/cart', 'http://10.0.0.1/pt/cart'],
  ['/en/cart', '/en/cart'],
  ['/orders', '/orders'],
  ['/help', '/help'],
  ['https://other.com/cart', 'https://other.com/cart'],
  ['//other.com/cart', '//other.com/cart'],
])('from a page in Portuguese, a redirect to %p goes to %p', async (to, address) => {
  expect((await run({ path: '/pt/orders', method: 'POST', to })).to).toBe(address)
})
