/** What the server gave is on the element, because in dev the page and the plugins have different bundles. */
const SERVER = Symbol.for('tsugo.server')

type Attributes = Map<string, string>

/** "now" is from the last HTML of the server, and "before" is from the one that came before it. */
type Marked = Element & { [SERVER]?: { now: Attributes; before?: Attributes } }

/** What the person or Turbo changes has its own rules. */
const OF_FORM = new Set(['value', 'checked', 'selected', 'open'])

const ELEMENTS = { childList: true, subtree: true }

/** A script made this element, and not the server. It can be the modal of an island. Inside an island, only React decides. */
export function isAdded(node: Node): boolean {
  if (!(node instanceof Element) || isFromServer(node) || !document.body.contains(node) || node.parentElement!.closest('tsugo-island')) return false

  // A script can also put a new element around one of the server. To keep it would show the inside two times.
  return node.parentElement === document.body || ![...node.querySelectorAll('*')].some(isFromServer)
}

/** All that is in <body> now came from the server. */
export function rememberBody() {
  remember(document.body)
}

/** Runs a change that brings new HTML of the server, and remembers the elements that it adds. */
export function fromServer<T>(change: () => T): T {
  const observer = new MutationObserver(() => {})

  observer.observe(document.documentElement, ELEMENTS)

  try {
    return change()
  } finally {
    const records = observer.takeRecords()

    observer.disconnect()

    // An element that only changed its place can have one of a script inside.
    const moved = new Set(records.flatMap(({ removedNodes }) => [...removedNodes]))

    for (const { addedNodes } of records) {
      for (const node of addedNodes) {
        if (node instanceof Element && !moved.has(node)) remember(node)
      }
    }
  }
}

/** Call it before "old" takes the attributes of "next". */
export function rememberNext(old: Element, next: Element) {
  const element = old as Marked

  element[SERVER] = { before: element[SERVER]?.now, now: attributesOf(next) }
}

/**
 * True if a script changed this attribute, and the server did not. For "class", each name counts alone, so this function
 * writes the names of the two. Call it after rememberNext().
 */
export function isOfScript(name: string, element: Element): boolean {
  const { before, now } = (element as Marked)[SERVER] ?? {}

  if (!before || !now || OF_FORM.has(name) || (isOfTurbo(element) && name !== 'class' && name !== 'style')) return false

  const old = before.get(name) ?? null
  const next = now.get(name) ?? null
  const current = element.getAttribute(name)

  if (current === old) return false

  if (name === 'class' && old !== next) {
    element.setAttribute(name, joinNames(namesOf(old), namesOf(current), namesOf(next)))

    return true
  }

  return old === next
}

/**
 * Call it before a change of the page. An added element often has no name, and then it could become an element of the new page.
 * Call the result after the change.
 */
export function protectAdded(): () => void {
  const nameless = addedIn(document.body).filter(element => !element.id)

  for (const [i, element] of nameless.entries()) element.id = `tsugo-added-${i}`

  return () => {
    for (const element of nameless) element.removeAttribute('id')
  }
}

/** Without the elements inside them, because the server knows nothing there. */
function addedIn(parent: Element): Element[] {
  return [...parent.children].flatMap(element => {
    if (isAdded(element)) return [element]

    return element.localName === 'tsugo-island' ? [] : addedIn(element)
  })
}

function remember(root: Element) {
  for (const element of [root, ...root.querySelectorAll('*')]) (element as Marked)[SERVER] ??= { now: attributesOf(element) }
}

const isFromServer = (element: Element) => (element as Marked)[SERVER] !== undefined

/** Turbo writes in its own elements, for example the address of a frame. */
const isOfTurbo = ({ localName }: Element) => localName.startsWith('turbo-')

const attributesOf = (element: Element): Attributes => new Map([...element.attributes].map(({ name, value }) => [name, value]))

const namesOf = (value: string | null) => new Set(value?.split(/\s+/).filter(Boolean))

/** The names of the server, with what the script added, and without what it removed. */
function joinNames(old: Set<string>, current: Set<string>, next: Set<string>): string {
  const added = current.difference(old)
  const removed = old.difference(current)

  return [...next.difference(removed).union(added)].join(' ')
}
