import { type Children, SLOT } from '@tsugo/core/runtime/children'

/** The value is in the element, because in dev the page and the islands have different bundles. */
const KEY = Symbol.for('tsugo.children')

type WithChildren = HTMLElement & { [KEY]?: Children | null }

/** An element, and its new HTML. */
export type Change = { element: HTMLElement; html: string }

export function isIsland(node: Node | undefined): node is HTMLElement {
  return node instanceof HTMLElement && node.localName === 'tsugo-island'
}

/** The children that the server gave to an island. Read them before an island inside them starts and changes its HTML. */
export function childrenOf(element: WithChildren): Children | null {
  if (element[KEY] === undefined) setChildren(element, htmlOf(element))

  return element[KEY]!
}

function setChildren(element: WithChildren, html: string | null) {
  element[KEY] = html === null ? null : { html, shown: new Set() }
}

/** The HTML of the children, as the server wrote it. */
function htmlOf(element: HTMLElement): string | null {
  const slot = [...element.querySelectorAll(SLOT)].find(slot => slot.closest('tsugo-island') === element)

  return element.dataset.children ?? slot?.innerHTML ?? null
}

/** All the islands of the page, with their children already read. */
export function islandsOf(document: Document): HTMLElement[] {
  const islands = [...document.querySelectorAll<HTMLElement>('tsugo-island')]

  islands.forEach(childrenOf)

  return islands
}

/**
 * Gives an island the values of a new version of the same island. React then changes the inside.
 * React does not change the children, so the result has what the caller must change in them.
 */
export function changeIsland(old: HTMLElement, next: HTMLElement): Change[] {
  old.dataset.props = next.dataset.props

  const children = childrenOf(old)
  const html = htmlOf(next)

  if (children?.html === (html ?? undefined)) return []

  // The island had no children before, or has none now.
  if (!children || html === null) {
    setChildren(old, html)

    return []
  }

  children.html = html

  return [...children.shown].map(element => ({ element, html }))
}

/** Call it before somebody makes a copy of the page. The copy has the HTML that React made, but no React, so its islands start again from their props. */
export function prepareCopy(document: Document) {
  for (const element of islandsOf(document)) {
    const children = childrenOf(element)

    element.dataset.copy = ''

    if (children) element.dataset.children = children.html
  }
}
