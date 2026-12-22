import { createContext } from 'react'

/** The addresses of the files that the browser needs. */
export type Assets = {
  css: string[]

  /** The script of each island, by the name of the island. */
  islands: Record<string, string>
}

export const NO_ASSETS: Assets = { css: [], islands: {} }

export const AssetsContext = createContext(NO_ASSETS)
