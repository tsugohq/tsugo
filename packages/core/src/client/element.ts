import { type ComponentType, createElement } from 'react'

import { PlaceContext } from '@tsugo/core/runtime/place'

/** The component of an island, with the values that the server wrote in its element. */
export function elementOf({ dataset }: HTMLElement, Component: ComponentType<object>) {
  const place = { params: JSON.parse(dataset.params ?? '{}'), address: dataset.address }

  return createElement(PlaceContext, { value: place }, createElement(Component, JSON.parse(dataset.props!)))
}
