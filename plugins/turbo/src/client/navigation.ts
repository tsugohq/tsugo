import { type FormSubmission, session, visit, type Visit } from '@hotwired/turbo'

import { NAVIGATE } from '@tsugo/core/client/events'
import { type Move, setNavigation } from '@tsugo/core/client/navigation'

type Current = Visit & { refresh?: { method?: string }; willRender?: boolean }

const { navigator } = session as unknown as { navigator: { currentVisit?: Current; formSubmission?: FormSubmission } }

/** Opens the pages of useNavigate(), and tells useNavigation() what the page waits for. */
export function followNavigation() {
  window.addEventListener(NAVIGATE, event => {
    const { href, replace } = (event as CustomEvent<Move>).detail

    event.preventDefault()

    visit(href, { action: replace ? 'replace' : 'advance' })
  })

  // A form of a frame changes only its part, so the page does not wait.
  document.addEventListener('turbo:submit-start', ({ detail: { formSubmission } }) => {
    if (formSubmission === navigator.formSubmission) setNavigation(formSubmission.isSafe ? 'loading' : 'submitting')
  })

  document.addEventListener('turbo:submit-end', ({ detail: { formSubmission, success, fetchResponse } }) => {
    if (formSubmission !== navigator.formSubmission) return

    // Turbo reads the page of the answer, and shows it a moment later.
    const hasPage = success && (fetchResponse?.redirected || formSubmission.isSafe) && fetchResponse?.contentType?.startsWith('text/html')

    setNavigation(hasPage ? 'loading' : 'idle')
  })

  document.addEventListener('turbo:visit', () => {
    const { refresh, willRender } = navigator.currentVisit ?? {}

    // A live refresh is not of the person, and a frame that changes the address already has its content.
    if (!refresh?.method && willRender !== false) setNavigation('loading')
  })

  // The window comes after the document, so the app already chose.
  window.addEventListener('turbo:before-visit', event => {
    if (event.defaultPrevented) setNavigation('idle')
  })

  document.addEventListener('turbo:load', () => setNavigation('idle'))

  // The browser can give back a page as it was when the person left it.
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) setNavigation('idle')
  })
}
