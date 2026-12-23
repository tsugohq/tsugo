import { type Children, SLOT } from '@tsugo/core/runtime/slot'

/** The value is in the element, because in dev the page and the islands have different bundles. */
const KEY = Symbol.for('tsugo.children')

type WithChildren = HTMLElement & { [KEY]?: Children | null }

/** The children that the server gave to an island. Read them before an island inside them starts and changes its HTML. */
export function childrenOf(element: WithChildren): Children | null {
  if (element[KEY] === undefined) setChildren(element, htmlOf(element))

  return element[KEY]!
}

export function setChildren(element: WithChildren, html: string | null) {
  element[KEY] = html === null ? null : { html, shown: new Set() }
}

/** The HTML of the children, as the server wrote it. */
export function htmlOf(element: HTMLElement): string | null {
  const slot = [...element.querySelectorAll(SLOT)].find(slot => slot.closest('tsugo-island') === element)

  return element.dataset.children ?? slot?.innerHTML ?? null
}

/** All the islands of the page, with their children already read. */
export function islandsOf(document: Document): HTMLElement[] {
  const islands = [...document.querySelectorAll<HTMLElement>('tsugo-island')]

  islands.forEach(childrenOf)

  return islands
}
