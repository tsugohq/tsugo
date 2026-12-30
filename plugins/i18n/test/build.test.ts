import { afterAll, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { createDev } from '@tsugo/core/adapters/dev'
import { build } from '@tsugo/core/build/build'
import { checkTypes } from '@tsugo/core/build/check'
import { prepare } from '@tsugo/core/build/prepare'
import { i18n } from '@tsugo/plugins/i18n/plugin'

import { configWith, FILES, type Files, makeApp, removeApps } from '@test/app'

afterAll(removeApps)

const read = (root: string, name: string) => Bun.file(join(root, name)).text()

test('a key that does not exist stops the build', async () => {
  const root = await makeApp()

  await prepare(root)
  await checkTypes(root)

  await Bun.write(join(root, 'app/views/cart.tsx'), "import { i18n } from '@tsugo/plugins/i18n'\n\nexport default () => <h1>{i18n.t('shop.titel')}</h1>\n")
  await expect(checkTypes(root)).rejects.toThrow('shop.titel')
})

test('a static site has one file for each language', async () => {
  // A static site has no server for them.
  const files = Object.fromEntries(Object.entries(FILES).filter(([name]) => !/^(config\/routes|app\/hooks|app\/actions)/.test(name)))

  const root = await makeApp({ 'tsugo.config.ts': configWith(undefined, "output: 'static'"), 'app/views/products/[id].tsx': "import { i18n } from '@tsugo/plugins/i18n'\n\nexport const paths = () => [{ id: '7' }]\n\nexport default () => <h1>{i18n.t('shop.title')}</h1>\n" }, files)
  const result = await build(root)

  expect(result.output === 'static' && result.pages.toSorted()).toEqual(['/', '/admin', '/cart', '/help', '/products/7', '/pt', '/pt/about', '/pt/admin', '/pt/cart', '/pt/products/7'])
  expect(await read(root, 'out/pt/products/7.html')).toContain('Loja')
  expect(await read(root, 'out/cart.html')).toContain('Shop')
  expect(await read(root, 'out/_redirects')).toContain('/en/cart /cart 307')
  expect(await read(root, 'out/sitemap.xml')).toContain('<loc>https://shop.com/pt/cart</loc>')
  expect(await read(root, 'out/sitemap.xml')).not.toContain('/en/')

  const dev = await createDev(root, () => {})
  const ask = async (path: string, language = 'en') => dev.fetch(new Request(`http://localhost${path}`, { headers: { 'accept-language': language }, redirect: 'manual' }))

  expect(await (await ask('/pt/cart')).text()).toContain('Loja')

  // A static site cannot know the language of the browser, so dev does not use it too.
  expect(await (await ask('/cart', 'pt')).text()).toContain('Shop')

  await dev.close()
})

test('the browser gets only the texts of its language', async () => {
  const { files } = await prepare(await makeApp({ 'config/locales/pt.yml': FILES['config/locales/en.yml']!.replace('Shop', 'Loja') }))
  const scripts = await Promise.all(files.map(async ({ name, content }) => ({ name, text: await content.text() })))
  const having = (text: string) => scripts.filter(script => script.text.includes(text)).length

  expect([having('Loja'), having('"Shop"')]).toEqual([1, 1])
  expect(scripts.some(({ text }) => text.includes('Loja') && text.includes('"Shop"'))).toBe(false)
  expect(scripts.some(({ text }) => text.includes('AsyncLocalStorage'))).toBe(false)
})

test('the server has the texts, and the sitemap has each language', async () => {
  const root = await makeApp()

  await build(root)

  expect(existsSync(join(root, 'out/server'))).toBe(true)

  const sitemap = await read(root, 'out/public/sitemap.xml')

  // A page with a hook, and one with a parameter, are not there.
  expect([...sitemap.matchAll(/<loc>https:\/\/shop\.com(.*?)<\/loc>/g)].map(([, path]) => path).toSorted()).toEqual(['/', '/cart', '/help', '/pt', '/pt/about', '/pt/cart'])
})

test('a text that nobody can translate later stops the start', async () => {
  const root = await makeApp({ 'app/views/cart.tsx': "import { i18n } from '@tsugo/plugins/i18n'\n\nconst title = i18n.t('shop.title')\n\nexport default () => <h1>{title}</h1>\n" })

  await expect(prepare(root)).rejects.toThrow(`i18n.t('shop.title') runs when its file loads, before the first request. So it would always be in "en". Put it in a function, for example () => i18n.t('shop.title')`)
})

test.each<[Files, string]>([
  [{ 'tsugo.config.ts': configWith("languages: ['en', 'fr']") }, 'there is no config/locales/fr.yml'],
  [{ 'config/locales/pt.yml': 'shop:\n  title: "a' }, 'config/locales/pt.yml is not valid YAML'],
  [{ 'config/locales/pt.yml': '- a' }, 'config/locales/pt.yml must have keys with texts'],
  [{ 'config/locales/pt.yml': 'shop:\n  yes: true' }, `config/locales/pt.yml: "shop.yes" is not a text. If it is one, write it in quotes: yes: 'true'`],
])('a problem in the texts says where it is: %#', async (files, message) => {
  await expect(prepare(await makeApp(files))).rejects.toThrow(message)
})

test.each([
  [{ languages: [] }, 'needs one or more'],
  [{ languages: ['en', 'en'] }, '"en" is not a language, or it is there two times'],
  [{ languages: ['../a'] }, '"../a" is not a language'],
  [{ languages: ['en'], detect: ['header' as 'url'] }, '"detect" has "header"'],
])('a wrong option says what is wrong: %#', (options, message) => {
  expect(() => i18n(options)).toThrow(message)
})

test('dev shows a new text without a restart, and says what is wrong in a file', async () => {
  const root = await makeApp()
  const dev = await createDev(root, () => {})
  const ask = async () => (await dev.fetch(new Request('http://localhost/pt/cart'))).text().then(text => text.replaceAll('<!-- -->', ''))

  const until = async (text: string) => {
    for (let i = 0; i < 100; i++) {
      if ((await ask()).includes(text)) return true

      await Bun.sleep(50)
    }

    return false
  }

  expect(await until('Loja cart')).toBe(true)

  await Bun.write(join(root, 'config/locales/pt.yml'), 'shop:\n  title: Mercado\n')
  expect(await until('Mercado cart')).toBe(true)

  await Bun.write(join(root, 'config/locales/pt.yml'), 'shop:\n  title: "a\n')
  expect(await until('config/locales/pt.yml is not valid YAML')).toBe(true)

  await dev.close()
})
