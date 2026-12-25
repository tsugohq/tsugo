import type { FrameElement } from '@hotwired/turbo'

/** Milliseconds. More than one change of a frame in this time is one request. */
const JOIN = 150

const waiting = new WeakSet<FrameElement>()

/** Three things that Turbo leaves to the app: a redirect to a page without the frame, a frame with a "src" in a page, and a frame in a morph. */
export function followFrames() {
  document.addEventListener('turbo:frame-missing', leaveFrame)

  // The answer is a complete page, for example the dashboard, and there the frame has only its "Loading".
  document.addEventListener('turbo:before-frame-render', event => {
    const { detail } = event
    const frame = event.target as FrameElement
    const src = detail.newFrame.getAttribute('src')

    if (!src || isSame(src, frame.src)) return

    detail.render = () => void setTimeout(() => (frame.src = src))
  })

  // Turbo does this when a page changes. A <turbo-stream method="morph"> would show an empty frame first.
  document.addEventListener('turbo:before-morph-element', event => {
    const { currentElement: old, newElement: next } = event.detail

    if (!isSameFrame(old, next)) return

    event.preventDefault()

    reload(old)
  })
}

/**
 * Opens the page of a redirect, for example the sign-in, or the list after the person removed one of its items.
 * Without a redirect it is a mistake in the app, and the message of Turbo stays.
 */
function leaveFrame(event: DocumentEventMap['turbo:frame-missing']) {
  const frame = event.target as FrameElement
  const { response, visit } = event.detail

  if (!response.redirected) return

  event.preventDefault()

  // Its address is now the one of the new page. A page that changes would load it again, also when it has no such frame.
  frame.removeAttribute('src')

  // The answer was for a frame, so the messages of flash still wait for a page that the person sees.
  void visit(response.url, { action: isSame(response.url, location.href) ? 'replace' : 'advance' })
}

/** Turbo stops the request that waits, so a slow frame with many changes would never show one of them. This waits for it. */
function reload(frame: FrameElement) {
  if (waiting.has(frame)) return

  waiting.add(frame)

  setTimeout(() => {
    waiting.delete(frame)

    if (frame.hasAttribute('busy')) reload(frame)
    else if (frame.isConnected) void frame.reload()
  }, JOIN)
}

function isSameFrame(old: Element, next?: Element): old is FrameElement {
  if (old.localName !== 'turbo-frame' || old.id !== next?.id || old.getAttribute('refresh') !== 'morph') return false

  const [before, after] = [old, next].map(element => element.getAttribute('src'))

  return Boolean(before && after && isSame(before, after))
}

const isSame = (one: string, other: string | null) => new URL(one, document.baseURI).href === new URL(other ?? '', document.baseURI).href
