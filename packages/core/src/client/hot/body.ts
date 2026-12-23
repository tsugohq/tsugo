import { Idiomorph } from 'idiomorph'

import { childrenOf, htmlOf, setChildren } from '@tsugo/core/client/children'

type Attributes = Map<string, string>

/** An element, and its new HTML. */
type Work = { element: HTMLElement; html: string }

const fromServer = new WeakSet<Node>()
const roots = new Map<Element, Attributes>()

/** The attributes that the server gave to <html> or <body>. A script can add others, for example the dark mode. */
export function rememberAttributes(element: Element) {
  roots.set(element, attributesOf(element))
}

export function rememberBody() {
  for (const node of document.body.childNodes) fromServer.add(node)
}

/** Changes only what is different, so the scroll, the focus and the islands stay. */
export function changeBody(next: Document) {
  changeAttributes(document.documentElement, next.documentElement)
  changeAttributes(document.body, next.body)

  const release = protectAdded()

  // The children of an island can contain other islands, so a change can add more work.
  const work: Work[] = [{ element: document.body, html: next.body.innerHTML }]

  for (const { element, html } of work) {
    Idiomorph.morph(element, html, {
      morphStyle: 'innerHTML',

      callbacks: {
        beforeNodeMorphed: (old: Node, node: Node) => !isIsland(old) || !isIsland(node) || changeIsland(old, node, work),
        beforeNodeRemoved: (node: Node) => node.parentNode !== document.body || fromServer.has(node),
        beforeAttributeUpdated: (name: string, element: Element) => !isOfPerson(name, element),
      },
    })
  }

  release()

  for (const node of document.body.childNodes) {
    if (!added.has(node)) fromServer.add(node)
  }
}

const added = new WeakSet<Node>()

/** A modal of a library is often a new element in <body>. With an id, it never becomes an element of the page. */
function protectAdded(): () => void {
  const elements = [...document.body.children].filter(element => !fromServer.has(element))
  const nameless = elements.filter(element => !element.id)

  for (const element of elements) added.add(element)

  for (const [i, element] of nameless.entries()) element.id = `tsugo-added-${i}`

  return () => {
    for (const element of nameless) element.removeAttribute('id')
  }
}

/** Only React changes the inside of an island. Another island in the same place starts from the new HTML. */
function changeIsland(old: HTMLElement, next: HTMLElement, work: Work[]): boolean {
  if (old.dataset.name === next.dataset.name) {
    old.dataset.props = next.dataset.props
    changeChildren(old, htmlOf(next), work)

    return false
  }

  window.__tsugo.unmount?.(old)

  return true
}

/** React does not change the inside of the children, so they keep the state of their islands. */
function changeChildren(island: HTMLElement, html: string | null, work: Work[]) {
  const children = childrenOf(island)

  if (children?.html === (html ?? undefined)) return

  // The island had no children before, or has none now.
  if (!children || html === null) return setChildren(island, html)

  children.html = html

  for (const element of children.shown) work.push({ element, html })
}

/** The person wrote in this field, or opened this element. */
function isOfPerson(name: string, element: Element): boolean {
  if (name === 'open') return true

  if (element instanceof HTMLInputElement) {
    return (name === 'value' && element.value !== element.defaultValue) || (name === 'checked' && element.checked !== element.defaultChecked)
  }

  return element instanceof HTMLTextAreaElement && name === 'value' && element.value !== element.defaultValue
}

function changeAttributes(element: Element, next: Element) {
  const before = roots.get(element) ?? new Map()
  const after = attributesOf(next)

  for (const [name, value] of after) {
    if (before.get(name) !== value) element.setAttribute(name, value)
  }

  for (const name of before.keys()) {
    if (!after.has(name)) element.removeAttribute(name)
  }

  roots.set(element, after)
}

function attributesOf(element: Element): Attributes {
  return new Map([...element.attributes].map(({ name, value }) => [name, value]))
}

function isIsland(node: Node): node is HTMLElement {
  return node instanceof HTMLElement && node.localName === 'tsugo-island'
}
