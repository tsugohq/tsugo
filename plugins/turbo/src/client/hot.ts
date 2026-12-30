import { cache } from '@hotwired/turbo'

import { HOT, KEEP } from '@tsugo/core/client/events'
import { bar } from '@tsugo/plugins/turbo/client/progress_bar'

/** Turbo and the hot reload of dev change the same page. */
export function followHotReload() {
  const { stylesheetElement: style } = bar

  style.setAttribute(KEEP, '')

  // An error page brings its own <head>, and then the progress bar has no style.
  document.addEventListener('turbo:load', () => {
    if (!style.isConnected) document.head.prepend(style)
  })

  // The copies of the other pages are from before the change.
  document.addEventListener(HOT, () => cache.clear())
}
