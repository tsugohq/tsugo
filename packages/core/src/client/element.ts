import { type ComponentType, createElement, type ReactNode } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'

import { childrenOf } from '@tsugo/core/client/children'
import { PlaceContext } from '@tsugo/core/runtime/place'
import { Slot } from '@tsugo/core/runtime/slot'

/** The component of an island, with the values that the server wrote in its element. */
export function elementOf(element: HTMLElement, Component: ComponentType<object>, onChange: () => void) {
  const { params = '{}', address, props } = element.dataset
  const children = childrenOf(element)
  const values = JSON.parse(props!)

  const view = children ? createElement(Component, values, createElement(Slot, { value: children, onChange })) : createElement(Component, values)

  return createElement(PlaceContext, { value: { params: JSON.parse(params), address } }, view)
}

/** Connects React to the HTML that the server made. */
export function startIsland(element: HTMLElement, view: ReactNode): Root {
  return hydrateRoot(element, view, {
    identifierPrefix: element.dataset.id,

    // An island can close its children before an island inside them starts. That is not an error.
    onRecoverableError: error => {
      if (element.isConnected) reportError(error)
    },
  })
}
