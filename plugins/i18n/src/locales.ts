import type { Source, Texts } from '@tsugo/plugins/i18n/types'

/**
 * The languages of the app, for the server. The build replaces this file. In a test that imports a function without the
 * app, there are no texts, and t() gives the key.
 */
export const languages: string[] = []
export const detect: Source[] = []
export const texts: Record<string, Texts> = {}
