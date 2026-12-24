import { morphChildren } from '@hotwired/turbo'

import { changeIsland, isIsland, prepareCopy } from '@tsugo/core/client/children'
import { ISLANDS } from '@tsugo/core/client/events'

/** Starts and stops the islands when a page, a frame or a stream changes the document. */
export function followIslands() {
  const start = () => document.dispatchEvent(new Event(ISLANDS))

  // Turbo takes a permanent element out of the page for a moment. It must be back before the islands start and stop.
  const observer = new MutationObserver(records => {
    if (records.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some(hasIsland))) setTimeout(start)
  })

  observer.observe(document, { childList: true, subtree: true })

  document.addEventListener('turbo:before-cache', () => prepareCopy(document))

  document.addEventListener('turbo:before-morph-element', event => {
    const { currentElement: old, newElement: next } = event.detail

    if (!isIsland(old) || !isIsland(next)) return

    // Only React changes the inside of an island.
    event.preventDefault()

    if (old.dataset.name !== next.dataset.name) {
      const copy = document.importNode(next, true)

      // Turbo still needs the old element to find its place.
      queueMicrotask(() => old.replaceWith(copy))

      return
    }

    for (const { element, html } of changeIsland(old, next)) morphChildren(element, bodyWith(html))

    setTimeout(start)
  })
}

const hasIsland = (node: Node) => isIsland(node) || (node instanceof Element && node.querySelector('tsugo-island') !== null)

const bodyWith = (html: string) => new DOMParser().parseFromString(html, 'text/html').body
