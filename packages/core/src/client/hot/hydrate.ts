import { hydrateRoot, type Root } from 'react-dom/client'

import { childrenOf, islandsOf } from '@tsugo/core/client/children'
import { elementOf } from '@tsugo/core/client/element'
import type { Island } from '@tsugo/core/client/hot/state'
import type { Children } from '@tsugo/core/runtime/slot'

type Started = { root: Root; props: string; children: Children | null; Component: Island }

const started = new Map<HTMLElement, Started>()

/** The "hydrate" of dev. It also accepts a new version of an island that is already on the page. */
export function hydrate(name: string, Component: Island) {
  const hot = window.__tsugo

  // This file runs again only when React itself changed, and two copies of React do not work together.
  if (hot.mount && hot.mount !== mount) return location.reload()

  hot.islands.set(name, Component)
  hot.mount = mount
  hot.unmount = unmount

  if (hot.isBusy) return

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  } else {
    mount()
  }
}

function mount() {
  for (const element of started.keys()) {
    if (!element.isConnected) unmount(element)
  }

  for (const element of islandsOf(document)) {
    const { name, id, props } = element.dataset
    const Component = window.__tsugo.islands.get(name!)

    if (!Component) continue

    const children = childrenOf(element)
    const old = started.get(element)

    // The same values in a new object would start the effects of the component again.
    if (old?.props === props && old?.children === children && old?.Component === Component) continue

    const view = elementOf(element, Component, mountLater)
    const root = old?.root ?? hydrateRoot(element, view, { identifierPrefix: id })

    if (old) root.render(view)

    started.set(element, { root, props: props!, children, Component })
  }
}

/** During a change, the update calls "mount" at the end. */
function mountLater() {
  if (!window.__tsugo.isBusy) mount()
}

function unmount(element: HTMLElement) {
  started.get(element)?.root.unmount()
  started.delete(element)
}
