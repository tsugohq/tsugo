import { renderStreamMessage } from '@hotwired/turbo'

import { follow } from '@tsugo/plugins/turbo/client/connection'
import { refreshPage } from '@tsugo/plugins/turbo/client/refresh'

type Ending = 'closed' | 'refused' | 'old'

/** Milliseconds. */
const FIRST_WAIT = 500
const LONGEST_WAIT = 30_000

/** The old connection stays open for this time, until the new one works. */
const HANDOVER = 5000

/** The last messages that the page showed. */
const known = new Set<string>()

/** Listens to a channel, while the person sees the page. */
class TurboChannel extends HTMLElement {
  static readonly observedAttributes = ['name', 'connected']

  #stop?: AbortController

  /** Messages can be lost only after the first connection. */
  #wasOpen = false
  #open = 0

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

  /** A hidden page does not listen. */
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

  /** Listens one time, until the end. "onEnd" can come before that, when it is time to ask again. */
  async #connect(name: string, signal: AbortSignal, onEnd: (ending: Ending) => void, onOpen: () => void) {
    const own = new AbortController()
    const timers: Array<ReturnType<typeof setTimeout>> = []
    let isOpen = false

    const stop = () => own.abort()

    signal.addEventListener('abort', stop)

    const part = {
      onOpen: (life: number) => {
        isOpen = true

        timers.push(
          setTimeout(() => {
            onEnd('old')
            timers.push(setTimeout(stop, HANDOVER))
          }, life),
        )

        onOpen()
        this.#opened()
      },

      // The rest of a part can arrive after the end.
      onMessage: (html: string, id: string) => {
        if (!signal.aborted && !isKnown(id)) renderStreamMessage(html)
      },
    }

    try {
      const refusal = await follow(name, part, own)

      if (!refusal) return

      if (!this.#wasOpen) console.error(`<turbo-channel name="${name}"> cannot listen: ${refusal}`)

      onEnd('refused')
    } catch (error) {
      if (!own.signal.aborted && !(error instanceof TypeError)) reportError(error)
    } finally {
      signal.removeEventListener('abort', stop)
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
}

/** Two connections can bring the same message, for example while the page asks again, or for two tags with the same name. */
function isKnown(id: string): boolean {
  if (known.has(id)) return true

  known.add(id)

  if (known.size > 100) known.delete(known.values().next().value!)

  return false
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
