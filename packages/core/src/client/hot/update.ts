import { performReactRefresh } from 'react-refresh/runtime'

import { HOT } from '@tsugo/core/client/events'
import { changeBody } from '@tsugo/core/client/hot/body'
import { addToHead } from '@tsugo/core/client/hot/head'
import { hideError, showError } from '@tsugo/core/client/hot/overlay'

/** The page of an error has this element, and the other pages do not. */
const ERROR = 'pre[data-tsugo-error]'

let isRunning = false
let hasNews = false

/** Gets the new version of this page, and puts it in the place of the old one. */
export async function update() {
  hasNews = true

  if (isRunning) return

  isRunning = true

  try {
    while (hasNews) {
      hasNews = false

      await change()
    }
  } catch (error) {
    console.error(error)

    // A new page is always correct.
    location.reload()
  } finally {
    isRunning = false
  }
}

async function change() {
  const response = await fetch(location.href, { headers: { accept: 'text/html' }, cache: 'no-store' })
  const isPage = response.headers.get('content-type')?.startsWith('text/html')

  if (!isPage || response.redirected || document.querySelector(ERROR)) return location.reload()

  const next = new DOMParser().parseFromString(await response.text(), 'text/html')
  const error = next.querySelector(ERROR)

  if (error) return showError(error.textContent)

  const hot = window.__tsugo

  hot.isBusy = true

  try {
    const removeOld = await addToHead(next)

    // The scripts have the same address when their code is the same, and then they do not run again.
    await Promise.all([...next.querySelectorAll<HTMLScriptElement>('script[type=module][src]')].map(({ src }) => import(src)))

    changeBody(next)
    removeOld()
  } finally {
    hot.isBusy = false
  }

  performReactRefresh()
  hot.mount?.()
  document.dispatchEvent(new Event(HOT))
  hideError()
}
