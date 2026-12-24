import { createContext } from 'react'

import type { PwaHead } from '@tsugo/core/pwa/head'
import type { SeoSite } from '@tsugo/core/runtime/seo'

/** A script of a plugin, with more attributes for its tag. */
export type PageScript = { src: string; attributes?: Record<string, string> }

/** The addresses of the files that the browser needs. */
export type Assets = {
  css: string[]

  /** The script of each island, by the name of the island. */
  islands: Record<string, string>

  /** The scripts of the plugins, which are on each page. */
  scripts: PageScript[]

  /** The app has an icon, so a person can install it. */
  pwa?: PwaHead

  /** The values for the tags that search engines and shared links use. */
  seo?: SeoSite
}

export const NO_ASSETS: Assets = { css: [], islands: {}, scripts: [] }

export const AssetsContext = createContext(NO_ASSETS)
