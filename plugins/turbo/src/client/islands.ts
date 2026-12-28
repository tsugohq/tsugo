import { morphChildren } from '@hotwired/turbo'

import { fromServer } from '@tsugo/core/client/added'
import { changeIsland, isIsland, prepareCopy } from '@tsugo/core/client/children'
import { ISLANDS } from '@tsugo/core/client/events'

/** Starts and stops the islands when a page, a frame or a stream changes the document. */
export function followIslands() {
  const start = () => document.dispatchEvent(new Event(ISLANDS))

  // Turbo takes a permanent element out of the page for a moment. It must be back before the islands start and stop.
  const observer = new MutationObserver(records => {
    const added = records.flatMap(({ addedNodes }) => [...addedNodes]).flatMap(islandsIn)
    const removed = records.flatMap(({ removedNodes }) => [...removedNodes]).flatMap(islandsIn)

    if (!added.length && !removed.length) return

    // A frame and a stream have no <head>, so the page can be without the script of a new island. The browser loads each one only one time.
    for (const src of new Set(added.map(({ dataset }) => dataset.src))) {
      if (src) import(src).catch(reportError)
    }

    setTimeout(start)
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
      queueMicrotask(() => fromServer(() => old.replaceWith(copy)))

      return
    }

    for (const { element, html } of changeIsland(old, next)) morphChildren(element, bodyWith(html))

    setTimeout(start)
  })
}

const islandsIn = (node: Node) => (node instanceof Element ? [...(isIsland(node) ? [node] : []), ...node.querySelectorAll<HTMLElement>('tsugo-island')] : [])

const bodyWith = (html: string) => new DOMParser().parseFromString(html, 'text/html').body
