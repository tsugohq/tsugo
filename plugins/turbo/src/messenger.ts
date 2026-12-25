import { TsugoError } from '@tsugo/core/errors'

/** The app has this file only if it runs more than one copy of the server. */
export const CONFIG = 'config/turbo.ts'

/**
 * Brings a text from one copy of the server to all of them.
 *
 * @example
 * // config/turbo.ts, with a client that the app makes:
 * export default redis(new RedisClient(), { name: 'shop' })
 */
export type Messenger = {
  /** Sends the text to all the copies. This copy can also get it. */
  publish: (text: string) => unknown

  /**
   * Calls "receive" with each text. Call "connected" each time that the connection works, because texts can be lost before
   * that: the open pages then update. After an error, tsugo calls "subscribe" again. The signal ends when the server stops.
   */
  subscribe: (receive: (text: string) => void, connected: () => void, signal: AbortSignal) => unknown
}

/** Milliseconds. */
export const WAITS = { again: 1000, publish: 5000 }

/** Texts that wait while the messenger does not answer. The pages update when it is back, so more are not necessary. */
const MOST_WAITING = 200

/** The default export of config/turbo.ts. An app can give nothing there, for example in development. */
export function messengerOf(value: unknown): Messenger | undefined {
  if (value === undefined || value === null) return undefined

  const { publish, subscribe } = value as Partial<Messenger>

  if (typeof publish !== 'function' || typeof subscribe !== 'function') throw new TsugoError(`${CONFIG} must have a default export with "publish" and "subscribe", for example redis(new RedisClient(), { name: 'shop' })`)

  return value as Messenger
}

export function startMessenger(messenger: Messenger, receive: (text: string) => void, connected: () => void) {
  const end = new AbortController()
  let last: Promise<void> = Promise.resolve()
  let waiting = 0

  // The log has one line for each time that the connection is lost, and not one for each second.
  const failed = { publish: false, subscribe: false }

  const report = (name: keyof typeof failed, error: unknown) => {
    if (!failed[name]) console.error(`${CONFIG}: "${name}" failed, so a live change does not go to all the copies of the server. ${String(error)}`)

    failed[name] = true
  }

  async function follow() {
    while (!end.signal.aborted) {
      const own = new AbortController()
      const signal = AbortSignal.any([end.signal, own.signal])

      const onConnected = () => {
        if (signal.aborted) return

        failed.subscribe = false

        connected()
      }

      try {
        await messenger.subscribe(text => void (signal.aborted || receive(text)), onConnected, signal)

        return
      } catch (error) {
        own.abort()

        if (end.signal.aborted) return

        report('subscribe', error)

        await Bun.sleep(WAITS.again)
      }
    }
  }

  void follow()

  return {
    /** One after the other, so that the order stays, also when it takes time to make the text. */
    publish(make: () => string | Promise<string>) {
      if (waiting === MOST_WAITING) return

      waiting++

      last = last.then(async () => {
        try {
          await inTime(messenger.publish(await make()))

          failed.publish = false
        } catch (error) {
          report('publish', error)
        }

        waiting--
      })
    },

    stop: () => end.abort(),
  }
}

/** A client can wait for a lost connection without an end. */
async function inTime(work: unknown) {
  let timer: ReturnType<typeof setTimeout>

  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`No answer in ${WAITS.publish} ms`)), WAITS.publish)
  })

  await Promise.race([work, late]).finally(() => clearTimeout(timer))
}
