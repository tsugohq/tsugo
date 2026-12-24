import type { ComponentType } from 'react'
import type { Root } from 'react-dom/client'

import { childrenOf, islandsOf } from '@tsugo/core/client/children'
import { elementOf, startIsland } from '@tsugo/core/client/element'
import type { Children } from '@tsugo/core/runtime/children'

export type Island = ComponentType<object>

const STARTED = Symbol.for('tsugo.started')

type Marked = HTMLElement & { [STARTED]?: boolean }

type Started = { root: Root; props: string; children: Children | null; Component: Island }

/** The islands of the page. "onChange" runs when an island shows or hides its children, because other islands can be in them. */
export function createIslands(componentOf: (name: string) => Island | undefined, onChange: () => void) {
  const started = new Map<Marked, Started>()

  /** Stops the islands that are not on the page, starts the new ones, and gives the new values to the others. */
  function mount() {
    for (const element of started.keys()) {
      if (!element.isConnected) unmount(element)
    }

    for (const element of islandsOf(document) as Marked[]) {
      const { name, props } = element.dataset
      const Component = componentOf(name!)

      if (!Component || isOfOther(element)) continue

      const children = childrenOf(element)
      const old = started.get(element)

      // The same values in a new object would start the effects of the component again.
      if (old?.props === props && old?.children === children && old?.Component === Component) continue

      const view = elementOf(element, Component, onChange)
      const root = old?.root ?? startIsland(element, view)

      if (old) root.render(view)

      element[STARTED] = true
      started.set(element, { root, props: props!, children, Component })
    }
  }

  /** After a deploy, an open page can have the scripts of two versions. Only one can own an island. */
  const isOfOther = (element: Marked) => element[STARTED] && !started.has(element)

  function unmount(element: Marked) {
    const html = element.dataset.copy === undefined ? '' : element.innerHTML

    delete element[STARTED]

    started.get(element)?.root.unmount()
    started.delete(element)

    // The copy of the page can come a moment later, and React leaves the element empty.
    if (html) element.innerHTML = html
  }

  return { mount, unmount }
}
