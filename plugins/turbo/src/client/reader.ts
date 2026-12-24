
const NAME = 'tsugo-announcer'

/** A reader notices only a change of the text, and not a text that is new together with its element. */
const WAIT = 100

/** After a normal load, a screen reader says the title of the page. Turbo loads no page, so this element says it. */
export function announcePages() {
  let last = location.pathname

  // A copy of the page must not have the old title.
  document.addEventListener('turbo:before-cache', () => document.querySelector(NAME)?.remove())

  document.addEventListener('turbo:load', () => {
    if (location.pathname === last) return

    last = location.pathname

    document.querySelector(NAME)?.remove()

    const element = document.createElement(NAME)

    element.role = 'status'
    element.style.cssText = 'position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap'

    document.body.append(element)

    setTimeout(() => (element.textContent = document.title), WAIT)
  })
}
