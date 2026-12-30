import type { Source, Texts } from '@tsugo/plugins/i18n/types'

/** The same for the browser, which loads only the texts of its language. The build replaces this file too. */
export const languages: string[] = []
export const detect: Source[] = []
export const loaders: Record<string, () => Promise<Record<string, Texts>>> = {}
