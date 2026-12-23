import type { ComponentType } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'

import { islandsOf } from '@tsugo/core/client/children'
import { elementOf } from '@tsugo/core/client/element'

const components = new Map<string, ComponentType<object>>()
const started = new Map<HTMLElement, Root>()

/** Starts all the islands with this name that are on the page. */
export function hydrate(name: string, Component: ComponentType<object>) {
  components.set(name, Component)

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
}

/** Also runs when an island shows or hides its children, because other islands can be in them. */
function start() {
  for (const [element, root] of started) {
    if (element.isConnected) continue

    root.unmount()
    started.delete(element)
  }

  for (const element of islandsOf(document)) {
    const { name, id } = element.dataset
    const Component = components.get(name!)

    if (Component && !started.has(element)) started.set(element, hydrateRoot(element, elementOf(element, Component, start), { identifierPrefix: id }))
  }
}
