import { ISLANDS } from '@tsugo/core/client/events'
import { createIslands, type Island } from '@tsugo/core/client/mount'

const components = new Map<string, Island>()
const { mount } = createIslands(name => components.get(name), () => mount())

// A plugin can change the page.
if (typeof document !== 'undefined') document.addEventListener(ISLANDS, mount)

/** Starts all the islands with this name that are on the page. */
export function hydrate(name: string, Component: Island) {
  components.set(name, Component)

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  } else {
    mount()
  }
}
