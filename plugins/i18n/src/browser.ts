import { useMemo, useSyncExternalStore } from 'react'

import { addressIn, requireLanguage } from '@tsugo/plugins/i18n/address'
import { detect, languages, loaders } from '@tsugo/plugins/i18n/browser_locales'
import { COOKIE, LIFE } from '@tsugo/plugins/i18n/cookie'
import type { Translation } from '@tsugo/plugins/i18n/types'
import { createInstance, type i18n as I18n } from 'i18next'

export type { Translation }

const first = languages[0] ?? 'en'

/** The server wrote it in the page. */
const lang = typeof document === 'undefined' ? '' : document.documentElement.lang
const language = languages.includes(lang) ? lang : first

export const i18n: I18n = createInstance()

async function load(name: string) {
  for (const [key, translation] of Object.entries((await loaders[name]?.()) ?? {})) i18n.addResourceBundle(key, 'translation', translation)
}

await i18n.init({ lng: language, fallbackLng: first, supportedLngs: languages.length ? languages : false, resources: {}, initAsync: false, interpolation: { escapeValue: false } })

// An island waits for this line, so its first render has the same texts as the HTML of the server.
await load(language)

const change = i18n.changeLanguage.bind(i18n)

/** Loads the texts, and all the islands render again. The browser keeps the language for the next pages. */
i18n.changeLanguage = async (next, ...others) => {
  if (next === undefined) return change(next, ...others)

  requireLanguage(languages, next)

  await load(next)

  const t = await change(next, ...others)

  document.documentElement.lang = next

  if (detect.includes('cookie')) document.cookie = `${COOKIE}=${next}; Path=/; Max-Age=${LIFE}; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`

  return t
}

function subscribe(onChange: () => void) {
  i18n.on('languageChanged', onChange)

  return () => i18n.off('languageChanged', onChange)
}

const languageNow = () => i18n.language

export function useI18n(): Translation {
  const now = useSyncExternalStore(subscribe, languageNow, languageNow)
  const t = useMemo(() => i18n.getFixedT(now), [now])

  return { t, i18n, language: now }
}

export const localePath = (path: string, language?: string): string => addressIn({ languages, detect }, i18n.language, path, language)
