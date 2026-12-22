import type { ComponentType } from 'react'

export type Island = ComponentType<object>

/** What the script of the page and the scripts of the islands share. They are different bundles. */
export type Hot = {
  /** The last version of each island, by name. */
  islands: Map<string, Island>

  /** Starts the new islands, and gives the new values to the others. The first island on the page sets it. */
  mount?: () => void
  unmount?: (element: HTMLElement) => void

  /** True during a change: the islands wait until the page has its new HTML. */
  isBusy: boolean
}

declare global {
  interface Window {
    __tsugo: Hot
    $RefreshReg$: (type: unknown, id: string) => void
    $RefreshSig$: () => unknown
  }
}
