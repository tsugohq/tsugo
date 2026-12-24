import { createContext } from 'react'

import type { PwaHead } from '@tsugo/core/pwa/head'
import type { SeoSite } from '@tsugo/core/runtime/seo'

/** The addresses of the files that the browser needs. */
export type Assets = {
  css: string[]

  /** The script of each island, by the name of the island. */
  islands: Record<string, string>

  /** The app has an icon, so a person can install it. */
  pwa?: PwaHead

  /** The values for the tags that search engines and shared links use. */
  seo?: SeoSite
}

export const NO_ASSETS: Assets = { css: [], islands: {} }

export const AssetsContext = createContext(NO_ASSETS)
