import { isValidElement, type ReactNode } from 'react'

import { type Assets, AssetsContext } from '@tsugo/core/runtime/assets'
import { CollectedContext } from '@tsugo/core/runtime/collect'
import { toHtml } from '@tsugo/core/runtime/html'
import { type Place, PlaceContext } from '@tsugo/core/runtime/place'

export const isJsx = (value: unknown): value is ReactNode => isValidElement(value) || (Array.isArray(value) && value.length > 0 && value.every(item => isValidElement(item)))

/** The HTML of the JSX that an action returns. It goes into a page that is already open. */
export function partToHtml(content: ReactNode, place: Place, assets: Assets): Promise<string> {
  // The page already has islands, and two of them must not have the same id.
  const prefix = `p${crypto.randomUUID().slice(0, 8)}`

  return toHtml(
    <PlaceContext value={place}>
      <CollectedContext value={{ head: new Set(), scripts: new Set() }}>
        <AssetsContext value={assets}>{content}</AssetsContext>
      </CollectedContext>
    </PlaceContext>,
    prefix,
  )
}
