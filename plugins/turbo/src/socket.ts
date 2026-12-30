import type { Socket, SocketEvents } from '@tsugo/core/plugin'
import type { Sealer } from '@tsugo/core/runtime/seal'
import { listen, TIMES } from '@tsugo/plugins/turbo/listeners'

/**
 * One WebSocket has all the channels of a tab. The page asks for each channel over HTTP, so the hooks run with the session of
 * that moment, and the answer is a ticket. The page shows the ticket here. Each copy of the server can read it.
 *
 * The page sends "listen 1 <ticket>" and "leave 1". The server sends "open <life> <ping>", "ping", "listening 1", "ended 1",
 * and "message 1 <id>" with the HTML after the first line. The number is from the page.
 */
export const PURPOSE = 'tsugo turbo channel 1'

/** One page needs a few. Each one uses memory, and a ticket is good for more than one. */
const MOST_CHANNELS = 200

type Ticket = { name: string; until: number }

/** What stops each channel, by its number. */
type Page = { channels: Map<string, () => void>; timer: ReturnType<typeof setInterval>; isIdle: boolean }

const pages = new Map<Socket, Page>()

let sealer: Sealer | undefined

export const useSealer = (own?: Sealer) => {
  sealer = own
}

export async function ticketFor(name: string): Promise<Response> {
  const ticket = await sealer!.seal({ name, until: Date.now() + TIMES.ticket } satisfies Ticket)

  return Response.json({ ticket }, { headers: { 'cache-control': 'no-store' } })
}

function leaveAll(socket: Socket) {
  const page = pages.get(socket)

  if (!page) return

  pages.delete(socket)
  clearInterval(page.timer)

  for (const leave of page.channels.values()) leave()

  page.channels.clear()
}

function close(socket: Socket) {
  leaveAll(socket)
  socket.close()
}

/** A proxy closes a silent connection, and the browser uses it to find a dead one. */
function ping(socket: Socket) {
  const page = pages.get(socket)!

  // Nobody needs a connection that has no channel for two pings.
  if (!page.channels.size && page.isIdle) return close(socket)

  page.isIdle = !page.channels.size

  socket.send('ping')
}

async function start(socket: Socket, { channels }: Page, key: string, text: string) {
  if (channels.size >= MOST_CHANNELS) return void socket.send(`ended ${key}`)

  let isWanted = true

  // The page can leave before the ticket is open.
  channels.set(key, () => {
    isWanted = false
  })

  const ticket = (await sealer!.open(text)) as Ticket | null

  if (!isWanted) return

  const end = () => {
    channels.get(key)?.()
    channels.delete(key)
    socket.send(`ended ${key}`)
  }

  if (!ticket || ticket.until < Date.now()) return end()

  channels.set(key, listen(ticket.name, { send: (html, id) => socket.send(`message ${key} ${id}\n${html}`), close: end }))
  socket.send(`listening ${key}`)
}

export const socket: SocketEvents = {
  open(socket) {
    pages.set(socket, { channels: new Map(), timer: setInterval(ping, TIMES.ping, socket), isIdle: false })
    socket.send(`open ${TIMES.life} ${TIMES.ping}`)
  },

  async message(socket, text) {
    const page = pages.get(socket)

    if (!page) return

    const { verb, key, ticket } = /^(?<verb>listen|leave) (?<key>\d{1,9})(?: (?<ticket>[\w-]+))?$/.exec(text)?.groups ?? {}

    if (verb === 'leave') {
      page.channels.get(key!)?.()
      page.channels.delete(key!)
    } else if (ticket && !page.channels.has(key!)) await start(socket, page, key!, ticket)
    else close(socket)
  },

  close: leaveAll,
}

export const closeSockets = () => [...pages.keys()].forEach(close)
