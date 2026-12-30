import { cronOf, type EventFile, queueOf } from '@tsugo/plugins/anway/files'
import type { Config } from '@tsugo/plugins/anway/types'

/** Milliseconds. A test changes them. */
export const TIMES = { hint: 3000, again: 1000 }

type Declaration = Pick<Config, 'client' | 'tag'> & { events: EventFile[] }

/**
 * Tells the Anway server the topics and the cron of all the files, also of those that another worker runs.
 * The entries of a tag replace the old ones. If each worker sent its own, only the last one would stay.
 */
export async function declare({ client, tag, events }: Declaration, signal: AbortSignal): Promise<void> {
  const hint = setTimeout(() => console.warn('! app/workers waits for the Anway server. Is it on, and is ANWAY_URL correct?'), TIMES.hint)
  const aborted = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))

  const send = async () => {
    // Without topics and cron, this shows that there is a server.
    await client.info()

    for (const { event, options } of events) {
      const { topics = [], retry, reserveFor } = options

      for (const topic of topics) await client.subscribe({ topic, queue: queueOf(options), event, retry, reserveFor })
    }

    if (!tag) return

    const entries = events.flatMap(({ event, options }) => {
      const { retry, reserveFor } = options

      return cronOf(options).map(schedule => ({ schedule, job: { event, queue: queueOf(options), retry, reserveFor } }))
    })

    // An empty list removes the last entry that the app had.
    await client.schedule(tag, entries)
  }

  const untilSent = async () => {
    while (!signal.aborted) {
      try {
        return await send()
      } catch (error) {
        if (signal.aborted) return

        // tsugo has no copy of the library, so the name tells what it is.
        if ((error as Error)?.name !== 'ConnectionError') throw error

        await Promise.race([Bun.sleep(TIMES.again), aborted])
      }
    }
  }

  try {
    await Promise.race([untilSent(), aborted])
  } finally {
    clearTimeout(hint)
  }
}
