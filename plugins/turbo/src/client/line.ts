import { SOCKET } from '@tsugo/plugins/turbo/channel_address'
import type { Part } from '@tsugo/plugins/turbo/client/connection'

/** The WebSocket of the tab. All its channels use it, and it stays open when Turbo opens another page. */
export type Line = {
  /** Listens until the signal, the server or the network ends it. */
  listen: (ticket: string, part: Part, signal: AbortSignal) => Promise<void>
}

/** Milliseconds. A proxy can also say nothing. */
const LONGEST_START = 5000

/** Without a channel, the line stays for this time, because the next page can have one. */
const REST = 5000

/** After a proxy refused the WebSocket, the page uses only HTTP for this time. */
const PAUSE = 5 * 60_000

type Channel = Part & { end: () => void }

let line: Promise<Line | undefined> | undefined
let blockedUntil = 0
let count = 0

export function blockLine() {
  blockedUntil = Date.now() + PAUSE
}

/** Null if a proxy refused it a moment ago. Gives undefined if it does not open. */
export function openLine(): Promise<Line | undefined> | null {
  if (Date.now() < blockedUntil) return null

  return (line ??= connect())
}

function connect(): Promise<Line | undefined> {
  return new Promise(resolve => {
    const channels = new Map<string, Channel>()
    const address = new URL(SOCKET, location.origin)

    address.protocol = address.protocol.replace('http', 'ws')

    const socket = new WebSocket(address)
    let silence = setTimeout(end, LONGEST_START)
    let rest: ReturnType<typeof setTimeout> | undefined
    let limit = LONGEST_START
    let life = 0

    /** The browser can wait a long time for the end of a dead connection, so the page does not. */
    function end() {
      line = undefined

      clearTimeout(silence)
      clearTimeout(rest)
      socket.removeEventListener('message', receive)
      socket.removeEventListener('close', end)
      socket.close()

      for (const channel of [...channels.values()]) channel.end()

      resolve(undefined)
    }

    function waitForChannel() {
      clearTimeout(rest)

      if (!channels.size) rest = setTimeout(end, document.visibilityState === 'hidden' ? 0 : REST)
    }

    const listen: Line['listen'] = (ticket, part, signal) => new Promise(resolve => {
      if (signal.aborted || socket.readyState !== WebSocket.OPEN) return resolve()

      const key = String(++count)

      const leave = () => {
        socket.send(`leave ${key}`)
        channels.get(key)!.end()
      }

      clearTimeout(rest)
      signal.addEventListener('abort', leave)

      channels.set(key, {
        ...part,

        end() {
          signal.removeEventListener('abort', leave)
          channels.delete(key)
          resolve()

          if (line) waitForChannel()
        },
      })

      socket.send(`listen ${key} ${ticket}`)
    })

    function receive({ data }: MessageEvent<string>) {
      const [head = '', html = ''] = split(data)
      const [verb, key = '', id = ''] = head.split(' ')

      if (verb === 'open') {
        life = Number(key)
        limit = Number(id) * 2.5

        waitForChannel()
        resolve({ listen })
      }

      // A phone can lose its network, and the browser does not see it.
      clearTimeout(silence)
      silence = setTimeout(end, limit)

      const channel = channels.get(key)

      if (verb === 'listening') channel?.onOpen(life)

      if (verb === 'message') channel?.onMessage(html, id)

      if (verb === 'ended') channel?.end()
    }

    socket.addEventListener('message', receive)
    socket.addEventListener('close', end)
  })
}

/** The first line is for the page, and the rest is HTML. */
function split(text: string): [string, string] {
  const place = text.indexOf('\n')

  return place < 0 ? [text, ''] : [text.slice(0, place), text.slice(place + 1)]
}
