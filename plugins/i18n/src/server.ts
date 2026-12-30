import { AsyncLocalStorage } from 'node:async_hooks'

import { TsugoError } from '@tsugo/core/errors'
import { addressIn, requireLanguage } from '@tsugo/plugins/i18n/address'
import { detect, languages, texts } from '@tsugo/plugins/i18n/locales'
import type { Translation } from '@tsugo/plugins/i18n/types'
import { createInstance, type i18n as I18n } from 'i18next'

export type { Translation }

type Now = { language: string }

const requests = new AsyncLocalStorage<Now>()

const first = languages[0] ?? 'en'
const base = createInstance()

// The texts are already here, so this ends at once.
void base.init({
  lng: first,
  fallbackLng: first,
  supportedLngs: languages.length ? languages : false,
  resources: Object.fromEntries(Object.entries(texts).map(([language, translation]) => [language, { translation }])),
  initAsync: false,

  // React already makes each text safe for HTML.
  interpolation: { escapeValue: false },
})

/** One for each language. They share the texts and the formats. */
const instances = new Map([[first, base]])

const languageNow = () => requests.getStore()?.language ?? first

function instanceNow(): I18n {
  const language = languageNow()
  const instance = instances.get(language) ?? base.cloneInstance({ lng: language })

  instances.set(language, instance)

  return instance
}

let isLoaded = languages.length === 0

/** The files of the app loaded, so a text that somebody asks for now belongs to a request or to a worker. */
export function finishLoading() {
  isLoaded = true
}

/** Runs a request in a language. "changeLanguage" changes it only for this request. */
export const withLanguage = <T>(now: Now, run: () => T): T => requests.run(now, run)

function requireLoaded(name: string, [key]: unknown[]) {
  if (isLoaded) return

  const call = `i18n.${name}(${typeof key === 'string' ? `'${key}'` : ''})`

  throw new TsugoError(`${call} runs when its file loads, before the first request. So it would always be in "${first}". Put it in a function, for example () => ${call}`)
}

async function changeLanguage(language?: string) {
  const now = requests.getStore()

  if (language === undefined) return base.getFixedT(languageNow())

  requireLanguage(languages, language)

  if (!now && !languages.length) return base.getFixedT(first)

  if (!now) throw new Error(`i18n.changeLanguage works only in a request. In other code, use i18n.getFixedT('${language}')`)

  now.language = language

  return base.getFixedT(language)
}

const functions = new Map<PropertyKey, (...args: unknown[]) => unknown>([['changeLanguage', changeLanguage as (...args: unknown[]) => unknown]])

/** The function looks for the language when it runs, so "const { t } = i18n" works at the top of a file. */
function functionOf(name: PropertyKey) {
  const made = functions.get(name) ?? ((...args: unknown[]) => {
    if (name === 't') requireLoaded(name, args)

    const instance = instanceNow()

    return (Reflect.get(instance, name) as (...args: unknown[]) => unknown).apply(instance, args)
  })

  functions.set(name, made)

  return made
}

/** The complete i18next, in the language of the request that runs now. */
export const i18n: I18n = new Proxy(base, {
  get(_, name) {
    const instance = instanceNow()
    const value: unknown = Reflect.get(instance, name, instance)

    return typeof value === 'function' ? functionOf(name) : value
  },
})

/** For a component. In the browser, it renders again when the language changes. */
export const useI18n = (): Translation => ({ t: i18n.t, i18n, language: languageNow() })

/**
 * The address of a page in the language of now: /shop, or /pt/shop. With a language, it is a link that chooses this language.
 *
 * @example
 * <a href={localePath('/cart')}>…</a>
 * <a href={localePath('/cart', 'pt')}>Português</a>
 */
export const localePath = (path: string, language?: string): string => addressIn({ languages, detect }, languageNow(), path, language)
