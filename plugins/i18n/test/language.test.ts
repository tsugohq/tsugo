import { expect, test } from 'bun:test'

import { addressIn } from '@tsugo/i18n/address'
import * as browserLocales from '@tsugo/i18n/browser_locales'
import { closestLanguage, languageOfBrowser } from '@tsugo/i18n/detect'
import { i18n, localePath, useI18n } from '@tsugo/i18n/server'

test.each([
  ['pt', 'pt'],
  ['PT-br', 'pt'],
  ['zh-TW', 'zh-Hant'],
  ['zh-Hant', 'zh-Hant'],
  ['ptx', undefined],
  ['', undefined],
  [undefined, undefined],
  [7, undefined],
])('the language of the app for %p is %p', (value, language) => {
  expect(closestLanguage(['en', 'pt', 'zh-Hant'], value)).toBe(language)
})

test.each([
  ['pt-BR,pt;q=0.9,en;q=0.8', 'pt'],
  ['fr;q=0.9, en;q=0.1, pt;q=0.5', 'pt'],
  ['pt;q=0, en;q=0.1', 'en'],
  ['*', undefined],
  [null, undefined],
])('the language of a browser with %p is %p', (header, language) => {
  expect(languageOfBrowser(['en', 'pt'], header)).toBe(language)
})

const site = { languages: ['en', 'pt', 'pt-BR'], detect: ['url' as const] }

test.each([
  ['en', '/cart', undefined, '/cart'],
  ['pt', '/cart?a=1#b', undefined, '/pt/cart?a=1#b'],
  ['pt', '/', undefined, '/pt'],
  ['pt', '/?a=1', undefined, '/pt?a=1'],
  ['en', '/', undefined, '/'],
  ['en', '/pt/cart', undefined, '/cart'],
  ['pt', '/cart', 'en', '/en/cart'],
  ['en', '/pt', 'pt-BR', '/pt-BR'],
  ['pt', '/pt-BR/cart', undefined, '/pt/cart'],
  ['pt', '/ptx', undefined, '/pt/ptx'],
  ['pt', 'https://other.com/a', undefined, 'https://other.com/a'],
  ['pt', '#part', undefined, '#part'],
])('in %p, the address of %p for %p is %p', (current, path, language, address) => {
  expect(addressIn(site, current, path, language)).toBe(address)
})

test('without "url", an address does not change, and a wrong language is an error', () => {
  expect(addressIn({ ...site, detect: ['cookie'] }, 'pt', '/cart', 'en')).toBe('/cart')
  expect(() => addressIn(site, 'pt', '/cart', 'fr')).toThrow('The app has no language "fr"')
})

test('a function of the app works in a test without the app, and t() gives the key', async () => {
  expect(browserLocales).toEqual({ languages: [], detect: [], loaders: {} })
  expect(i18n.t('shop.title' as never) as string).toBe('shop.title')
  expect(useI18n().language).toBe('en')
  expect(localePath('/cart')).toBe('/cart')

  expect(localePath('/cart', 'pt')).toBe('/cart')

  await i18n.changeLanguage('pt')

  expect(i18n.language).toBe('en')
})
