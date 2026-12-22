import { createSignatureFunctionForTransform, injectIntoGlobalHook, register } from 'react-refresh/runtime'

import { rememberAttributes, rememberBody } from '@tsugo/core/client/hot/body'
import { rememberHead } from '@tsugo/core/client/hot/head'
import { update } from '@tsugo/core/client/hot/update'

/** Runs in each page of "dev", before React and before the islands. */
export function startHot(address: string) {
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
