import { readSse } from '@tsugo/core/runtime/sse'
import { addressOf } from '@tsugo/plugins/turbo/channel_address'
import { blockLine, openLine } from '@tsugo/plugins/turbo/client/line'

/** One <turbo-channel>, for its connection. */
export type Part = {
  /** The server sends from now on. "life" is the time until the page must ask again. */
  onOpen: (life: number) => void
  onMessage: (html: string, id: string) => void
}

/** These answers can be different a moment later. */
const TRY_AGAIN = new Set([408, 425, 429])

/**
 * Listens to a channel until its end. Gives the reason if the server refused it. The page asks over HTTP, so the hooks run with
 * the session of now. The messages come with the WebSocket of the tab, or in the answer if a proxy does not permit a WebSocket.
 * "own" ends it, and it ends itself after a silence.
 */
export async function follow(name: string, part: Part, own: AbortController, line = openLine()): Promise<string | undefined> {
  const { signal } = own
  const response = await fetch(addressOf(name), { headers: { accept: line ? 'application/json' : 'text/event-stream' }, cache: 'no-store', redirect: 'manual', signal })

  if (response.type === 'opaqueredirect') return 'the server sent it to another page'

  if (!response.ok || !response.body) return response.status >= 400 && response.status < 500 && !TRY_AGAIN.has(response.status) ? String(response.status) : undefined

  // During a deploy, the old version of the server can answer.
  if (!line || response.headers.get('content-type')?.startsWith('text/event-stream')) return read(response.body, part, () => own.abort())

  const { ticket } = (await response.json()) as { ticket: string }
  const open = await line

  if (open) return void (await open.listen(ticket, part, signal))

  // HTTP works, and the WebSocket does not.
  blockLine()

  return follow(name, part, own, null)
}

async function read(body: ReadableStream<Uint8Array>, { onOpen, onMessage }: Part, stop: () => void): Promise<undefined> {
  let silence: ReturnType<typeof setTimeout> | undefined
  let limit = 0

  try {
    for await (const { event, data, id } of readSse(body)) {
      if (event === 'open') {
        const { life, ping } = JSON.parse(data) as { life: number; ping: number }

        limit = ping * 2.5

        onOpen(life)
      }

      // A phone can lose its network, and the browser does not see it.
      clearTimeout(silence)
      silence = setTimeout(stop, limit)

      if (event === 'message') onMessage(data, id)
    }
  } finally {
    clearTimeout(silence)
  }
}
