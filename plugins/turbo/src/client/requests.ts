import { setNavigation } from '@tsugo/core/client/navigation'
import { FROM, GO, isCode, VISIT, type Visit } from '@tsugo/core/runtime/visit'
import { bar } from '@tsugo/plugins/turbo/client/progress_bar'

/** Tells the server why Turbo asks for a page, and opens the addresses that "fetch" cannot open. */
export function followRequests() {
  const waiting = new WeakSet<Response>()

  document.addEventListener('turbo:before-fetch-request', ({ target, detail }) => {
    const headers = detail.fetchOptions.headers as Record<string, string>

    headers[VISIT] = visitOf(headers)

    if (detail.fetchOptions.method !== 'GET') headers[FROM] = addressOf(target)
  })

  document.addEventListener('turbo:before-fetch-response', event => {
    const { response } = event.detail.fetchResponse
    const address = response.headers.get(GO)

    if (!address || isCode(new URL(address, location.href))) return

    event.preventDefault()

    // The pointer is on the link. Turbo gives the same response again if the person clicks.
    if (response.headers.get(VISIT) === 'prefetch' && !waiting.has(response)) return void waiting.add(response)

    // The address can be a file, and then this page stays.
    bar.hide()

    setNavigation('idle')

    location.assign(address)
  })
}

/** A form in a frame goes back to the address of the frame, for example to the page that edits one message. */
function addressOf(form: EventTarget | null): string {
  const src = form instanceof Element && form.closest('turbo-frame[src]')?.getAttribute('src')

  return new URL(src || location.href, location.href).href
}

function visitOf(headers: Record<string, string>): Visit {
  if (headers['X-Sec-Purpose']) return 'prefetch'

  return headers['Turbo-Frame'] ? 'frame' : 'page'
}
