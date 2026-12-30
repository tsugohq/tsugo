import { afterAll, beforeAll, expect, test } from 'bun:test'

import { openServer } from '@tsugo/core/adapters/server'
import { prepare } from '@tsugo/core/build/prepare'

import { configWith, makeApp, placeOf, removeApps, serve } from '@test/app'

type Served = Awaited<ReturnType<typeof serve>>

let app: Served

beforeAll(async () => {
  app = await serve(await makeApp())
})

afterAll(async () => {
  await app.stop()

  removeApps()
})

const PT = { 'accept-language': 'pt-BR,pt;q=0.9,en;q=0.8' }

test('one page is in each language, with one address for each', async () => {
  const en = await app.ask('/')
  const pt = await app.ask('/pt')

  expect(placeOf(en)).toBe('Shop')
  expect(en.html).toContain('<html lang="en" class="a">')
  expect(en.html).toContain('<p>1 item</p>')

  expect(placeOf(pt)).toBe('Loja')
  expect(pt.html).toContain('<html lang="pt" class="a">')
  expect(pt.html).toContain('<title>Loja</title>')
  expect(pt.html).toContain('<link rel="canonical" href="https://shop.com/pt"/>')
  expect(pt.html).toContain('<meta name="language" content="pt" data-turbo-track="reload"/>')
  expect(pt.html).toContain('<link rel="alternate" hreflang="en" href="https://shop.com/"/><link rel="alternate" hreflang="pt" href="https://shop.com/pt"/><link rel="alternate" hreflang="x-default" href="https://shop.com/"/>')

  // An island, and a text that only the first language has.
  expect(pt.html.replaceAll('<!-- -->', '')).toContain('<a href="/pt/cart" data-language="pt">2 itens Only in English</a>')
  expect(en.html.replaceAll('<!-- -->', '')).toContain('<a href="/cart" data-language="en">2 items Only in English</a>')
  expect(pt.html).toContain('<a href="/en">English</a>')
})

test('the parameters and the name of the route are the same in each language', async () => {
  expect(placeOf(await app.ask('/products/a%20b'))).toBe('Shop /products/:id a b')
  expect(placeOf(await app.ask('/pt/products/a%20b?c=1'))).toBe('Loja /products/:id a b')
  expect(placeOf(await app.ask('/pt/products/7/'))).toBe('307 /pt/products/7')
})

test('a person goes to the page in their language', async () => {
  const sent = await app.ask('/cart?a=1', PT)

  expect(placeOf(sent)).toBe('307 /pt/cart?a=1')
  expect(sent.headers.get('cache-control')).toBe('private, no-store')
  expect(sent.headers.get('vary')).toContain('accept-language')

  expect(placeOf(await app.ask('/cart', { 'accept-language': 'fr, en;q=0.2, pt;q=0.1' }))).toBe('Shop cart')
  expect(placeOf(await app.ask('/cart', { 'accept-language': 'pt;q=0, *' }))).toBe('Shop cart')
  expect(placeOf(await app.ask('/cart', { cookie: 'language=pt' }))).toBe('307 /pt/cart')
  expect(placeOf(await app.ask('/cart', { ...PT, cookie: 'language=en' }))).toBe('Shop cart')
  expect(placeOf(await app.ask('/cart', { cookie: 'language=xx' }))).toBe('Shop cart')
})

test('an address with a language is a choice, and the browser remembers it', async () => {
  const pt = await app.ask('/pt/cart')

  expect(pt.headers.get('set-cookie')).toMatch(/^language=pt; Max-Age=34560000; Path=\/; Secure; SameSite=Lax$/)

  const en = await app.ask('/en/cart?a=1', PT)

  expect(placeOf(en)).toBe('307 /cart?a=1')
  expect(en.headers.get('set-cookie')).toStartWith('language=en;')

  // The person already has this language, or did not click yet.
  expect((await app.ask('/pt/cart', PT)).headers.get('set-cookie')).toBeNull()
  expect((await app.ask('/pt/cart', { 'x-sec-purpose': 'prefetch' })).headers.get('set-cookie')).toBeNull()
})

test('a redirect never leaves the site', async () => {
  expect(placeOf(await app.ask('/en//evil.com'))).toBe('404 Shop')
  expect(placeOf(await app.ask('/pt//evil.com/'))).not.toContain('307 //')
  expect(placeOf(await app.ask('/en//cart'))).toBe('307 /cart')
})

test('an action has the language of the page that called it', async () => {
  const post = (headers: Record<string, string>, path = '/orders') => app.ask(path, { method: 'POST', ...headers })

  expect((await post({ referer: 'https://shop.com/pt/cart?a=1' })).html).toBe('{"text":"2 itens"}')
  expect((await post({ ...PT, referer: 'https://shop.com/cart' })).html).toBe('{"text":"2 items"}')
  expect((await post(PT)).html).toBe('{"text":"2 itens"}')
  expect((await post({}, '/pt/orders')).html).toBe('{"text":"2 itens"}')
  expect((await post({})).html).toBe('{"text":"2 items"}')

  // The app calls its own action.
  expect((await app.ask('/inside', PT)).html).toBe('{"text":"2 itens"}')

  // A redirect stays in the language.
  expect(placeOf(await post({ 'x-go': '1', 'referer': 'https://shop.com/pt/cart' }))).toBe('302 /pt/cart?a=1')
  expect(placeOf(await post({ 'x-go': '1' }))).toBe('302 /cart?a=1')
})

test('the message of a schema is in the language of the request', async () => {
  const post = (language: string) => app.ask('/names', { 'method': 'POST', 'body': '{"name":""}', 'content-type': 'application/json', 'accept-language': language })

  expect((await post('pt')).html).toBe('{"ok":false,"errors":{"name":["Escreva um nome"]}}')
  expect((await post('en')).html).toBe('{"ok":false,"errors":{"name":["Write a name"]}}')

  const form = await app.ask('/names', { 'method': 'POST', 'body': 'name=', 'content-type': 'application/x-www-form-urlencoded', 'referer': 'https://shop.com/pt/cart' })

  expect(placeOf(form)).toBe('303 /pt/cart')
})

test('a hook changes the language only for its request', async () => {
  const page = await app.ask('/admin', { 'x-user-language': 'pt' })

  expect(placeOf(page)).toBe('Loja admin')
  expect(page.html).toContain('<html lang="pt"')
  expect(placeOf(await app.ask('/admin'))).toBe('Shop admin')
})

test('a page of content/ has one language and one address', async () => {
  expect((await app.ask('/help', PT)).html).toContain('<html lang="en"')
  expect((await app.ask('/help')).html).not.toContain('hreflang')
  expect(placeOf(await app.ask('/pt/help'))).toBe('307 /help')

  // The app has a file for this one.
  const about = await app.ask('/pt/about')

  expect(about.status).toBe(200)
  expect(about.html).toContain('<html lang="pt"')
})

test('the page of an error is in the language of the person', async () => {
  const pt = await app.ask('/pt/nothing')

  expect([pt.status, placeOf(pt)]).toEqual([404, '404 Loja'])
  expect(pt.html).not.toContain('hreflang')
  expect(placeOf(await app.ask('/nothing', PT))).toBe('404 Loja')
  expect(placeOf(await app.ask('/ptx'))).toBe('404 Shop')
})

test('many people at the same time never get the language of another one', async () => {
  const pages = await Promise.all(Array.from({ length: 200 }, (_, i) => app.ask(i % 2 ? '/pt' : '/')))

  expect(pages.filter(({ html }, i) => html.includes('<h1>Loja</h1>') !== Boolean(i % 2))).toEqual([])
})

test('without "url", the address is the same, and the session can have the language', async () => {
  const { ask, stop } = await serve(await makeApp({
    'tsugo.config.ts': configWith("languages: ['en', 'pt'], detect: ['session', 'cookie']"),
    'app/actions/choose.ts': `import type { Action } from '@tsugo/core'

declare global {
  namespace Tsugo {
    interface Session { language: string }
  }
}

export default ({ session }: Action) => session.set('language', 'pt')
`,
  }))

  const first = await ask('/cart', PT)

  expect(placeOf(first)).toBe('Shop cart')
  expect(first.headers.get('vary')).toContain('cookie')
  expect(first.html).not.toContain('hreflang')
  expect((await ask('/pt/cart')).status).toBe(404)

  const cookie = (await ask('/choose')).headers.get('set-cookie')!.split(';')[0]!

  expect(placeOf(await ask('/cart', { cookie }))).toBe('Loja cart')
  expect(placeOf(await ask('/cart', { cookie: 'language=pt' }))).toBe('Loja cart')
  expect((await ask('/', { cookie })).html).toContain('<a href="/cart" data-language="pt">')

  await stop()
})

test('outside a request, the language is the first one, and getFixedT gives another one', async () => {
  const { ask, stop } = await serve(await makeApp({
    'config/initializers/first.ts': `import { i18n } from '@tsugo/plugins/i18n'

export default async function first() {
  const wrong = await i18n.changeLanguage('pt').catch((error: Error) => error.message)

  Object.assign(globalThis, { firstTexts: [i18n.t('shop.title'), i18n.getFixedT('pt')('shop.title'), wrong] })
}
`,
    'app/actions/now.ts': `import { i18n } from '@tsugo/plugins/i18n'

export default async function now() {
  const t = await i18n.changeLanguage('pt')
  const again = await i18n.changeLanguage()
  const wrong = await i18n.changeLanguage('fr').catch((error: Error) => error.message)

  return [t('shop.title'), again('shop.title'), i18n.language, i18n.dir(), wrong]
}
`,
  }))

  expect((globalThis as { firstTexts?: string[] }).firstTexts).toEqual(['Shop', 'Loja', "i18n.changeLanguage works only in a request. In other code, use i18n.getFixedT('pt')"])
  expect(await (await ask('/now')).json()).toEqual(['Loja', 'Loja', 'pt', 'ltr', 'The app has no language "fr". It has: en, pt'])

  await stop()
})

test('a WebSocket keeps the language of the request that opened it', async () => {
  const root = await makeApp({
    'app/actions/room.ts': `import { type Action, socket } from '@tsugo/core'
import { i18n } from '@tsugo/plugins/i18n'

export default (_: Action) => socket(connection => ({ message: () => connection.send(i18n.t('shop.title')) }))
`,
  })

  const { config, manifest, assets, entry } = await prepare(root)
  const { modules } = await import(entry)
  const { url, close } = await openServer({ modules, manifest, assets, config }, root, { PORT: '0', SESSION_SECRET: 'a-secret-of-32-characters-or-more!', APP_URL: 'http://localhost' })

  const talk = (language: string) =>
    new Promise(resolve => {
      const client = new WebSocket(`${url.replace('http', 'ws').replace('0.0.0.0', 'localhost')}room`, { headers: { 'accept-language': language } } as never)

      client.onopen = () => client.send('a')
      client.onmessage = ({ data }) => {
        client.close()
        resolve(data)
      }
      client.onerror = client.onclose = () => resolve('closed')
    }).then(String)

  expect(await Promise.all([talk('pt'), talk('en'), talk('pt')])).toEqual(['Loja', 'Shop', 'Loja'])

  await close()
})

test('a subdomain has the languages too', async () => {
  const { ask, stop } = await serve(await makeApp({ 'config/routes.ts': "import { routes } from '@tsugo/core'\n\nexport default routes(({ post, subdomain }) => {\n  subdomain('admin')\n  post('/orders', 'orders')\n})\n" }))

  const page = await ask('/pt', { host: 'admin.shop.com' })

  expect(placeOf(page)).toBe('Loja admin')
  expect(page.html).toContain('hreflang="pt" href="https://admin.shop.com/pt"')
  expect(placeOf(await ask('/', { ...PT, host: 'admin.shop.com' }))).toBe('307 /pt')
  expect(placeOf(await ask('/en', { host: 'admin.shop.com' }))).toBe('307 /')
  expect(placeOf(await ask('/pt'))).toBe('Loja')

  await stop()
})
