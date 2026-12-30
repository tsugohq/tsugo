import { afterAll, beforeAll, expect, mock, test } from 'bun:test'

import { GlobalRegistrator } from '@happy-dom/global-registrator'
import type * as Browser from '@tsugo/plugins/i18n/browser'

const loaded: string[] = []

const load = (...names: string[]) => async () => {
  loaded.push(...names)

  return Object.fromEntries(names.map(name => [name, TEXTS[name]!]))
}

const TEXTS: Record<string, Record<string, string>> = {
  en: { title: 'Shop', only: 'Only in English', items_one: '{{count}} item', items_other: '{{count}} items' },
  pt: { title: 'Loja', items_one: '{{count}} item', items_other: '{{count}} itens' },
}

let browser: typeof Browser

beforeAll(async () => {
  const { setImmediate, setTimeout, clearTimeout, queueMicrotask } = globalThis

  GlobalRegistrator.register({ url: 'https://shop.com/pt/cart' })

  // React keeps the first timers that it finds, and those of the test browser close with it.
  Object.assign(globalThis, { setImmediate, setTimeout, clearTimeout, queueMicrotask, IS_REACT_ACT_ENVIRONMENT: true })

  document.documentElement.lang = 'pt'

  // Without the build, there are no languages. A mock stays for all the test files, so only this one can look at the real module.
  expect({ ...(await import('@tsugo/plugins/i18n/browser_locales')) }).toEqual({ languages: [], detect: [], loaders: {} })

  // As the build makes it. Portuguese does not have all the texts, so it also needs the first language.
  await mock.module('@tsugo/plugins/i18n/browser_locales', () => ({ languages: ['en', 'pt'], detect: ['url', 'cookie'], loaders: { en: load('en'), pt: load('en', 'pt') } }))

  browser = await import('@tsugo/plugins/i18n/browser')
})

afterAll(() => GlobalRegistrator.unregister())

test('the texts of the page are ready before the first render, and a component follows the language', async () => {
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { i18n, localePath, useI18n } = browser

  expect(loaded).toEqual(['en', 'pt'])

  function Cart() {
    const { t, language } = useI18n()

    return <a href={localePath('/cart')}>{[language, t('title' as never), t('only' as never), t('items' as never, { count: 2 })].join(', ')}</a>
  }

  const place = document.body.appendChild(document.createElement('div'))
  const root = createRoot(place)

  await act(async () => root.render(<Cart />))

  expect(place.innerHTML).toBe('<a href="/pt/cart">pt, Loja, Only in English, 2 itens</a>')

  await act(async () => void (await i18n.changeLanguage('en')))

  expect(place.innerHTML).toBe('<a href="/cart">en, Shop, Only in English, 2 items</a>')
  expect(document.documentElement.lang).toBe('en')
  expect(document.cookie).toContain('language=en')
  expect(i18n.t('title' as never) as string).toBe('Shop')
  expect(localePath('/cart', 'pt')).toBe('/pt/cart')

  await act(async () => root.unmount())
})

test('a language that the app does not have is an error, and nothing changes', async () => {
  const { i18n } = browser

  await expect(i18n.changeLanguage('fr')).rejects.toThrow('The app has no language "fr". It has: en, pt')

  await i18n.changeLanguage()

  expect(document.documentElement.lang).toBe('en')
})
