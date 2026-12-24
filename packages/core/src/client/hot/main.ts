import { createSignatureFunctionForTransform, injectIntoGlobalHook, register } from 'react-refresh/runtime'

import { rememberBody } from '@tsugo/core/client/added'
import { PAGE } from '@tsugo/core/client/events'
import { rememberAttributes } from '@tsugo/core/client/hot/body'
import { rememberHead } from '@tsugo/core/client/hot/head'
import { update } from '@tsugo/core/client/hot/update'

/** Runs in each page of "dev", before React and before the islands. */
export function startHot(address: string) {
  // Another script can put a page here that has this script too.
  if (window.__tsugo) return

  injectIntoGlobalHook(window)

  window.__tsugo = { islands: new Map(), isBusy: false }
  window.$RefreshReg$ = register
  window.$RefreshSig$ = createSignatureFunctionForTransform

  rememberAttributes(document.documentElement)

  const ready = new Promise<void>(done => {
    document.addEventListener('DOMContentLoaded', () => {
      rememberHead()
      rememberAttributes(document.body)
      rememberBody()
      done()
    }, { once: true })
  })

  document.addEventListener(PAGE, () => {
    // A <style> of the new page looks the same as the one of a library, so it stays.
    rememberHead(':not(style)')
    rememberAttributes(document.body)
  })

  const events = new EventSource(address)
  let isLost = false

  events.onmessage = async ({ data }) => {
    if (data === 'reload') return location.reload()

    await ready
    await update()
  }

  events.onerror = () => {
    isLost = true
  }

  // The server started again, and it can have another version of everything.
  events.onopen = () => {
    if (isLost) location.reload()
  }
}
