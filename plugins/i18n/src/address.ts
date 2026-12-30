import type { Source } from '@tsugo/plugins/i18n/types'

type Site = { languages: string[]; detect: Source[] }

/** /shop in the first language, and /pt/shop in the others. With `language`, it is a link that chooses this language: /en/shop. */
export function addressIn({ languages, detect }: Site, current: string, path: string, language?: string): string {
  if (language !== undefined) requireLanguage(languages, language)

  if (!detect.includes('url') || !path.startsWith('/')) return path

  const old = languages.map(name => `/${name}`).find(prefix => path.startsWith(prefix) && /^([/?#]|$)/.test(path.slice(prefix.length)))
  const plain = (old ? path.slice(old.length) : path).replace(/^\/(?=$|[?#])/, '')
  const target = language ?? (current === languages[0] ? '' : current)

  return (target && `/${target}`) + plain || '/'
}

/** A test of a component does not have the app, so it has no languages, and there each one is correct. */
export function requireLanguage(languages: string[], language: string) {
  if (languages.length && !languages.includes(language)) throw new Error(`The app has no language "${language}". It has: ${languages.join(', ')}`)
}
