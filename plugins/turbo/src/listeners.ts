/** Milliseconds. After "life", the browser asks again, so the hooks see a session that ended. */
export const TIMES = { life: 5 * 60_000, ping: 25_000, join: 500, ticket: 60_000 }

/** The browser asks for the new connection first. This one is for a browser that does not do it. */
const EXTRA_LIFE = 60_000

export type Message = { name: string; html: string; person?: string; id: string }

export type Listener = {
  send: (html: string, id: string) => void

  /** The channel ends for this page: its time is over, or the server stops. */
  close: () => void
}

const channels = new Map<string, Set<Listener>>()

/** One open page starts to listen. Gives the function that stops it. */
export function listen(name: string, listener: Listener): () => void {
  const timer = setTimeout(listener.close, TIMES.life + EXTRA_LIFE)

  if (!channels.has(name)) channels.set(name, new Set())

  channels.get(name)!.add(listener)

  return () => {
    const all = channels.get(name)

    clearTimeout(timer)
    all?.delete(listener)

    if (!all?.size) channels.delete(name)
  }
}

export const isHeard = (name: string) => channels.has(name)

export const namesOfAll = () => [...channels.keys()]

export function sendToAll(name: string, html: string, id: string) {
  for (const { send } of channels.get(name) ?? []) send(html, id)
}

export function closeAll() {
  for (const { close } of [...channels.values()].flatMap(all => [...all])) close()
}

/** How many pages listen to a channel in this process. */
export const listenersOf = (name: string) => channels.get(name)?.size ?? 0
