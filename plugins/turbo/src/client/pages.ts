import { fromServer, isAdded, isOfScript, protectAdded, rememberBody, rememberNext } from '@tsugo/core/client/added'
import { PAGE } from '@tsugo/core/client/events'
import { isOfPerson } from '@tsugo/core/client/person'
import { ERRORS } from '@tsugo/core/runtime/visit'

/** Keeps what the person wrote, the open modals, and what a script changed, when Turbo changes only the different parts of a page. */
export function followPages() {
  let sent: HTMLFormElement | undefined
  let release: (() => void) | undefined

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', rememberBody, { once: true })
  } else {
    rememberBody()
  }

  // The server has the text of this form now, so the new page decides what its fields show.
  document.addEventListener('turbo:submit-end', ({ detail: { success, fetchResponse, formSubmission } }) => {
    if (success && fetchResponse?.redirected && !fetchResponse.response.headers.has(ERRORS)) sent = formSubmission.formElement
  })

  document.addEventListener('turbo:before-render', ({ detail }) => {
    if (detail.renderMethod === 'morph') release = protectAdded()
  })

  document.addEventListener('turbo:before-morph-element', event => {
    const { currentElement, newElement } = event.detail

    if (!newElement && isAdded(currentElement)) event.preventDefault()
  })

  document.addEventListener('turbo:before-morph-attribute', event => {
    const element = event.target as Element

    if (sent?.contains(element)) return

    if (isOfPerson(event.detail.attributeName, element) || isOfScript(event.detail.attributeName, element)) event.preventDefault()
  })

  // The window comes after the document, so another part of the plugin or a script of the app already chose what happens.
  window.addEventListener('turbo:before-morph-element', event => {
    const { currentElement, newElement } = event.detail

    if (newElement && !event.defaultPrevented) rememberNext(currentElement, newElement)
  })

  for (const name of ['turbo:before-render', 'turbo:before-frame-render', 'turbo:before-stream-render'] as const) {
    window.addEventListener(name, ({ detail }) => {
      const { render } = detail as { render: (...parts: unknown[]) => unknown }

      Object.assign(detail, { render: (...parts: unknown[]) => fromServer(() => render(...parts)) })
    })
  }

  document.addEventListener('turbo:render', () => {
    if (release) release()
    else rememberBody()

    sent = undefined
    release = undefined

    document.dispatchEvent(new Event(PAGE))
  })
}
