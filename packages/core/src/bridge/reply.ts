import { type Reply } from '@tsugo/core/runtime/reply'

/** The Go program sends c.Response here. The browser never receives this header. */
export const REPLY_HEADER = 'x-tsugo-reply'

/** Writes the status and the headers of a Go action. */
export function replyFrom(headers: Headers, reply: Reply): void {
  const text = headers.get(REPLY_HEADER)

  if (!text) return

  const { status, header = {} } = JSON.parse(Buffer.from(text, 'base64').toString()) as { status?: number; header?: Record<string, string[]> }

  if (status) reply.status = status

  for (const [name, values] of Object.entries(header)) {
    if (name.toLowerCase() !== 'set-cookie') reply.headers.delete(name)

    for (const value of values) reply.headers.append(name, value)
  }
}
