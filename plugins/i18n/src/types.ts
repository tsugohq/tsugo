import type { i18n as I18n, TFunction } from 'i18next'

/** Where the language comes from. The first one that has an answer wins. */
export type Source = 'url' | 'cookie' | 'session' | 'browser'

/** The texts of one language, as i18next reads them. */
export type Texts = { [key: string]: string | string[] | Texts }

export type Translation = {
  /** Gives a text: t('cart.items', { count: 2 }). */
  t: TFunction

  /** The complete i18next. */
  i18n: I18n

  /** For example "pt". */
  language: string
}

declare global {
  namespace Tsugo {
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type -- .tsugo/types.d.ts has the keys
    interface Texts {}
  }
}

declare module 'i18next' {
  interface CustomTypeOptions {
    /** Before the first build, there are no keys, and i18next accepts each text. */
    resources: [keyof Tsugo.Texts] extends [never] ? object : { translation: Tsugo.Texts }
  }
}
