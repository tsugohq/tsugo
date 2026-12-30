import { NAVIGATION } from '@tsugo/core/client/events'

/** "submitting": a form of the page waits for its action. "loading": the next page is on its way. */
export type NavigationState = 'idle' | 'loading' | 'submitting'

/** The detail of the event NAVIGATE. */
export type Move = { href: string; replace: boolean }

const STATE = Symbol.for('tsugo.navigation')

// The plugin that changes the pages is another script. An island that starts late must also see its state.
const shared = globalThis as { [STATE]?: NavigationState }

export const navigationNow = (): NavigationState => shared[STATE] ?? 'idle'

export function setNavigation(state: NavigationState): void {
  if (state === navigationNow()) return

  shared[STATE] = state

  dispatchEvent(new Event(NAVIGATION))
}
