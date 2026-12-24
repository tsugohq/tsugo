import { session } from '@hotwired/turbo'

import { LOCATION } from '@tsugo/core/client/events'

type State = { turbo?: { restorationIdentifier: string } } | null

/** Tells useLocation() that the address changed, and lets setSearchParams() work on one page. */
export function followAddress() {
  const tell = () => window.dispatchEvent(new Event(LOCATION))

  document.addEventListener('turbo:load', tell)

  // setSearchParams() keeps the number of the page. "Back" then changes only the filter, so Turbo must not load a page.
  window.addEventListener('popstate', event => {
    if ((event.state as State)?.turbo?.restorationIdentifier !== session.history.restorationIdentifier) return

    event.stopImmediatePropagation()

    tell()
  }, { capture: true })
}
