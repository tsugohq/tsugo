import { renderStreamMessage } from '@hotwired/turbo'

import { readSse } from '@tsugo/core/runtime/sse'
import { addressOf } from '@tsugo/turbo/channel_address'
import { refreshPage } from '@tsugo/turbo/client/refresh'

type Ending = 'closed' | 'refused' | 'old'

/** Milliseconds. */
const FIRST_WAIT = 500
const LONGEST_WAIT = 30_000

/** The old connection stays open for this time, until the new one works. */
const HANDOVER = 5000

/** These answers can be different a moment later. */
const TRY_AGAIN = new Set([408, 425, 429])

/** Listens to a channel, while the person sees the page. */
class TurboChannel extends HTMLElement {
  static readonly observedAttributes = ['name', 'connected']

  #stop?: AbortController

  /** Messages can be lost only after the first connection. */
  #wasOpen = false
  #open = 0
  readonly #known = new Set<string>()

  connectedCallback() {
    document.addEventListener('visibilitychange', this.#follow)

    this.#follow()
  }

  disconnectedCallback() {
    // Turbo can take the element out of the page for a moment.
    setTimeout(() => {
      if (this.isConnected) return

      document.removeEventListener('visibilitychange', this.#follow)

      this.#end()
    })
  }

  attributeChangedCallback(attribute: string, old: string | null, value: string | null) {
    // The HTML of the server does not have it, so a refresh removes it.
    if (attribute === 'connected') return void (value === null && this.#open && this.#show())

    if (old === null || old === value) return

    this.#wasOpen = false

    this.#end()
    this.#follow()
  }

  /** A hidden page uses no connection. */
  readonly #follow = () => {
    if (document.visibilityState === 'hidden') return this.#end()

    if (!this.isConnected || this.#stop) return

    this.#stop = new AbortController()

    void this.#listen(this.getAttribute('name') ?? '', this.#stop.signal)
  }

  #end() {
    this.#stop?.abort()
    this.#stop = undefined
  }

  async #listen(name: string, signal: AbortSignal) {
    let misses = 0

    while (!signal.aborted) {
      const ending = await new Promise<Ending>(resolve => {
        void this.#connect(name, signal, resolve, () => {
          misses = 0
        })
      })

      if (signal.aborted) return

      if (ending === 'refused') {
        // The session ended. The page goes to the sign-in, as after a click.
        if (this.#wasOpen) refreshPage()

        return
      }

      if (ending === 'closed') await pause(waitOf(misses++), signal)
    }
  }

  /** Reads one connection until its end. "onEnd" can come before that, when it is time for a new one. */
  async #connect(name: string, signal: AbortSignal, onEnd: (ending: Ending) => void, onOpen: () => void) {
    const own = new AbortController()
    const timers: Array<ReturnType<typeof setTimeout>> = []
    let silence: ReturnType<typeof setTimeout> | undefined
    let isOpen = false

    const stop = () => own.abort()

    signal.addEventListener('abort', stop)

    try {
      const response = await fetch(addressOf(name), { headers: { accept: 'text/event-stream' }, cache: 'no-store', redirect: 'manual', signal: own.signal })

      if (!response.ok || !response.body) {
        const isRefused = response.type === 'opaqueredirect' || (response.status >= 400 && response.status < 500 && !TRY_AGAIN.has(response.status))

        if (isRefused && !this.#wasOpen) console.error(`<turbo-channel name="${name}"> cannot listen: ${response.status || 'the server sent it to another page'}`)

        return onEnd(isRefused ? 'refused' : 'closed')
      }

      let limit = 0

      for await (const { event, data, id } of readSse(response.body)) {
        // The rest of a part that arrived before the end.
        if (signal.aborted) return

        if (event === 'open') {
          const { life, ping } = JSON.parse(data) as { life: number; ping: number }

          limit = ping * 2.5
          isOpen = true

          timers.push(
            setTimeout(() => {
              onEnd('old')
              timers.push(setTimeout(stop, HANDOVER))
            }, life),
          )

          onOpen()
          this.#opened()
        }

        // A phone can lose its network, and the browser does not see it.
        clearTimeout(silence)
        silence = setTimeout(stop, limit)

        if (event === 'message' && !this.#isKnown(id)) renderStreamMessage(data)
      }
    } catch (error) {
      if (!own.signal.aborted && !(error instanceof TypeError)) reportError(error)
    } finally {
      signal.removeEventListener('abort', stop)
      clearTimeout(silence)
      timers.forEach(clearTimeout)

      if (isOpen) {
        this.#open--
        this.#show()
      }

      onEnd('closed')
    }
  }

  #opened() {
    // No other connection was open, so messages can be lost.
    if (this.#wasOpen && !this.#open) refreshPage()

    this.#wasOpen = true
    this.#open++
    this.#show()
  }

  #show() {
    this.toggleAttribute('connected', this.#open > 0)
  }

  /** Two connections can bring the same message. */
  #isKnown(id: string): boolean {
    if (this.#known.has(id)) return true

    this.#known.add(id)

    if (this.#known.size > 100) this.#known.delete(this.#known.values().next().value!)

    return false
  }
}

/** Each page waits a different time, so that they do not all come back together after a deploy. */
const waitOf = (misses: number) => Math.min(LONGEST_WAIT, FIRST_WAIT * 2 ** misses) * (0.5 + Math.random())

/** Also ends when the network comes back. */
function pause(time: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    const end = () => {
      clearTimeout(timer)
      removeEventListener('online', end)
      signal.removeEventListener('abort', end)
      resolve()
    }

    const timer = setTimeout(end, time)

    addEventListener('online', end)
    signal.addEventListener('abort', end)
  })
}

export const followChannels = () => customElements.define('turbo-channel', TurboChannel)
