/** The mark is on the node, because in dev the page and the plugins have different bundles. */
const SERVER = Symbol.for('tsugo.server')

type Marked = Node & { [SERVER]?: boolean }

/** The server did not make this node of <body>. It can be the modal of an island. */
export const isAdded = (node: Node) => node.parentNode === document.body && !(node as Marked)[SERVER]

/** All that is in <body> now came from the server. */
export function rememberBody() {
  document.body.childNodes.forEach(remember)
}

/**
 * Call it before a change of the page. An added element often has no name, and then it could become an element of the new page.
 * Call the result after the change.
 */
export function protectAdded(): () => void {
  const elements = [...document.body.children].filter(isAdded)
  const nameless = elements.filter(element => !element.id)

  for (const [i, element] of nameless.entries()) element.id = `tsugo-added-${i}`

  return () => {
    for (const element of nameless) element.removeAttribute('id')

    for (const node of document.body.childNodes) {
      if (!elements.includes(node as Element)) remember(node)
    }
  }
}

function remember(node: Marked) {
  node[SERVER] = true
}
