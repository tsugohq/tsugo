import { isAdded, protectAdded, rememberBody } from '@tsugo/core/client/added'
import { PAGE } from '@tsugo/core/client/events'
import { isOfPerson } from '@tsugo/core/client/person'
import { ERRORS } from '@tsugo/core/runtime/visit'

/** Keeps what the person wrote, and the open modals, when Turbo changes only the different parts of a page. */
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

    if (isOfPerson(event.detail.attributeName, element) && !sent?.contains(element)) event.preventDefault()
  })

  document.addEventListener('turbo:render', () => {
    if (release) release()
    else rememberBody()

    sent = undefined
    release = undefined

    document.dispatchEvent(new Event(PAGE))
  })
}
