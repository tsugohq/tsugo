import { Idiomorph } from 'idiomorph'

import { fromServer, isAdded, isOfScript, protectAdded, rememberNext } from '@tsugo/core/client/added'
import { type Change, changeIsland, isIsland } from '@tsugo/core/client/children'
import { isOfPerson } from '@tsugo/core/client/person'

type Attributes = Map<string, string>

const roots = new Map<Element, Attributes>()

/** The attributes that the server gave to <html> or <body>. A script can add others, for example the dark mode. */
export function rememberAttributes(element: Element) {
  roots.set(element, attributesOf(element))
}

/** Changes only what is different, so the scroll, the focus and the islands stay. */
export function changeBody(next: Document) {
  changeAttributes(document.documentElement, next.documentElement)
  changeAttributes(document.body, next.body)

  const release = protectAdded()

  // The children of an island can contain other islands, so a change can add more work.
  const work: Change[] = [{ element: document.body, html: next.body.innerHTML }]

  const change = ({ element, html }: Change) => {
    Idiomorph.morph(element, html, {
      morphStyle: 'innerHTML',

      callbacks: {
        beforeNodeMorphed(old: Node, node: Node) {
          if (isIsland(old) && isIsland(node) && !changeOrStop(old, node, work)) return false

          if (old instanceof Element && node instanceof Element) rememberNext(old, node)

          return true
        },

        beforeNodeRemoved: (node: Node) => !isAdded(node),
        beforeAttributeUpdated: (name: string, element: Element) => !isOfPerson(name, element) && !isOfScript(name, element),
      },
    })
  }

  fromServer(() => {
    for (const item of work) change(item)
  })

  release()
}

/** Only React changes the inside of an island. Another island in the same place starts from the new HTML. */
function changeOrStop(old: HTMLElement, next: HTMLElement, work: Change[]): boolean {
  if (old.dataset.name === next.dataset.name) {
    work.push(...changeIsland(old, next))

    return false
  }

  window.__tsugo.unmount?.(old)

  return true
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
