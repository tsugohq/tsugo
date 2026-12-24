import { ISLANDS } from '@tsugo/core/client/events'
import { createIslands, type Island } from '@tsugo/core/client/mount'

const { mount, unmount } = createIslands(name => window.__tsugo.islands.get(name), mountLater)

document.addEventListener(ISLANDS, mountLater)

/** The "hydrate" of dev. It also accepts a new version of an island that is already on the page. */
export function hydrate(name: string, Component: Island) {
  const hot = window.__tsugo

  // This file runs again only when React itself changed, and two copies of React do not work together.
  if (hot.mount && hot.mount !== mount) return location.reload()

  hot.islands.set(name, Component)
  hot.mount = mount
  hot.unmount = unmount

  if (hot.isBusy) return

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mount, { once: true })
  } else {
    mount()
  }
}

/** During a change, the update calls "mount" at the end. */
function mountLater() {
  if (!window.__tsugo.isBusy) mount()
}
