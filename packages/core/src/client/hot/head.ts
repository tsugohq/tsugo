import { KEEP } from '@tsugo/core/client/events'

/** The elements that the server made. The others are from a script, for example the styles of a library. */
const fromServer = new WeakSet<Element>()

export function rememberHead(selector = '*') {
  for (const element of document.head.querySelectorAll(`:scope > ${selector}`)) fromServer.add(element)
}

/** Adds the new elements of the head, and waits for the new CSS. Gives a function that removes the old ones. */
export async function addToHead(next: Document): Promise<() => void> {
  const old = new Map([...document.head.children].map(element => [element.outerHTML, element]))
  const wanted = new Set([...next.head.children].map(({ outerHTML }) => outerHTML))
  const added = [...next.head.children].filter(({ outerHTML }) => !old.has(outerHTML)).map(element => document.importNode(element, true))

  const styles = added.filter(element => element.matches('link[rel=stylesheet]')).map(loaded)

  for (const element of added) fromServer.add(element)

  document.head.append(...added)

  await Promise.all(styles)

  return () => {
    for (const [html, element] of old) {
      if (fromServer.has(element) && !wanted.has(html) && !element.hasAttribute(KEEP)) element.remove()
    }
  }
}

/** A file that does not load must not stop the change. */
function loaded(link: Element) {
  return new Promise<void>(done => {
    link.addEventListener('load', () => done(), { once: true })
    link.addEventListener('error', () => done(), { once: true })
  })
}
