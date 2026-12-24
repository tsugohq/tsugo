import { morphTurboFrameElements, session, type Visit } from '@hotwired/turbo'

import { ERRORS } from '@tsugo/core/runtime/visit'

type Refresh = { refresh: { method: 'morph'; scroll: 'preserve' } }

/** A form with errors keeps its text, and a form that waits for its answer cannot go a second time. */
export function followForms() {
  let hasErrors = false

  // Turbo turns the button off. But a form can have no button, or a script can send it.
  document.addEventListener('submit', event => {
    const form = event.target as HTMLFormElement

    if (form.getAttribute('aria-busy') !== 'true' || form.method === 'get') return

    event.preventDefault()
    event.stopImmediatePropagation()
  }, { capture: true })

  document.addEventListener('turbo:before-fetch-response', ({ detail }) => {
    hasErrors = detail.fetchResponse.response.headers.has(ERRORS)
  })

  // A new page, or a new frame, would have empty fields. So only the different parts change.
  document.addEventListener('turbo:visit', () => {
    const visit = (session as unknown as { navigator: { currentVisit?: Visit & Partial<Refresh> } }).navigator.currentVisit

    if (hasErrors && visit) visit.refresh = { method: 'morph', scroll: 'preserve' }

    hasErrors = false
  })

  document.addEventListener('turbo:before-frame-render', ({ detail }) => {
    if (hasErrors) detail.render = morphTurboFrameElements

    hasErrors = false
  })
}
