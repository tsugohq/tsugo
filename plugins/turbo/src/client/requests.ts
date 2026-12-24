import { GO, VISIT, type Visit } from '@tsugo/core/runtime/visit'
import { bar } from '@tsugo/turbo/client/progress_bar'

/** Tells the server why Turbo asks for a page, and opens the addresses that "fetch" cannot open. */
export function followRequests() {
  const waiting = new WeakSet<Response>()

  document.addEventListener('turbo:before-fetch-request', ({ detail }) => {
    const headers = detail.fetchOptions.headers as Record<string, string>

    headers[VISIT] = visitOf(headers)
  })

  document.addEventListener('turbo:before-fetch-response', event => {
    const { response } = event.detail.fetchResponse
    const address = response.headers.get(GO)

    if (!address) return

    event.preventDefault()

    // The pointer is on the link. Turbo gives the same response again if the person clicks.
    if (response.headers.get(VISIT) === 'prefetch' && !waiting.has(response)) return void waiting.add(response)

    // The address can be a file, and then this page stays.
    bar.hide()

    location.assign(address)
  })
}

function visitOf(headers: Record<string, string>): Visit {
  if (headers['X-Sec-Purpose']) return 'prefetch'

  return headers['Turbo-Frame'] ? 'frame' : 'page'
}
