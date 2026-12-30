import type { Messenger } from '@tsugo/plugins/turbo/messenger'

/** What tsugo uses of the client from @thadeu/ndb. The app makes the client, so it also chooses the version. */
type Client = { stream: (name: string) => Stream }

type Entry = { id: string; doc: object }

type Stream = {
  append: (doc: { text: string }, options: { trim: { maxLen: number; approx: boolean } }) => Promise<unknown>
  read: (options: { after: string; count: number; blockMs: number; signal: AbortSignal }) => Promise<Entry[]>
  revRange: (end: string, start: string, count: number) => Promise<Entry[]>
}

/** A text is necessary only for a moment. */
const KEPT = 1000

/** Each copy of the server reads the stream without a group, so all of them get all the texts, and no position stays in ndb. */
export function ndb(client: Client, { name }: { name: string }): Messenger {
  const stream = client.stream(`turbo_${name}`)

  return {
    publish: text => stream.append({ text }, { trim: { maxLen: KEPT, approx: true } }),

    async subscribe(receive, connected, signal) {
      let after = await lastOf(stream)

      connected()

      while (!signal.aborted) {
        for (const { id, doc } of await stream.read({ after, count: 500, blockMs: 5000, signal })) {
          after = id

          receive((doc as { text: string }).text)
        }
      }
    },
  }
}

/** The first text makes the stream. */
async function lastOf(stream: Stream): Promise<string> {
  try {
    const [last] = await stream.revRange('+', '-', 1)

    return last?.id ?? '0'
  } catch (error) {
    if ((error as { code?: string }).code === 'unknown_collection') return '0'

    throw error
  }
}
