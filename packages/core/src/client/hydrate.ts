import { type ComponentType, createElement } from 'react'
import { hydrateRoot } from 'react-dom/client'

/** Starts all the islands with this name that are on the page. */
export function hydrate(name: string, Component: ComponentType<object>) {
  const start = () => {
    for (const element of document.querySelectorAll<HTMLElement>('tsugo-island')) {
      const { name: found, id, props } = element.dataset

      if (found === name) hydrateRoot(element, createElement(Component, JSON.parse(props!)), { identifierPrefix: id })
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true })
  } else {
    start()
  }
}
