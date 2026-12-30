import type { Messenger } from '@tsugo/plugins/turbo/messenger'

/** What tsugo uses of the RedisClient of Bun. The app makes the client, so it also chooses the version. */
type Client = {
  publish: (channel: string, text: string) => Promise<unknown>
  duplicate: () => Promise<Listener>
}

type Listener = {
  readonly connected: boolean
  onconnect: (() => void) | null
  onclose: ((error: Error) => void) | null
  subscribe: (channel: string, receive: (text: string) => void) => Promise<unknown>
  close: () => void
}

/** All the apps on one Redis get all its messages, also with another database number. So each app needs its own name. */
export function redis(client: Client, { name }: { name: string }): Messenger {
  const channel = `turbo:${name}`

  return {
    publish: text => client.publish(channel, text),

    async subscribe(receive, connected, signal) {
      // A connection that listens can do nothing else.
      const listener = await client.duplicate()
      const { promise: lost, reject } = Promise.withResolvers<never>()
      let isNew = !listener.connected

      // Bun connects again, but does not subscribe again. So this one ends, and tsugo asks for a new one.
      listener.onconnect = () => {
        if (!isNew) reject(new Error('The connection to Redis was lost'))

        isNew = false
      }

      listener.onclose = reject
      signal.addEventListener('abort', () => reject(signal.reason))

      try {
        await Promise.all([lost, listener.subscribe(channel, receive).then(connected)])
      } finally {
        listener.onconnect = null
        listener.onclose = null
        listener.close()
      }
    },
  }
}
