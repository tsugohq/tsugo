import type { PluginTasks, TasksStart } from '@tsugo/core/plugin'

import { CONFIG, pick, readConfig } from '@tsugo/plugins/anway/config'
import { declare } from '@tsugo/plugins/anway/declare'
import { type EventFile, eventsOf } from '@tsugo/plugins/anway/files'
import { TsugoError } from '@tsugo/core/errors'

export const start: PluginTasks['start'] = async ({ tasks, context, config, onError, only }) => {
  const events = eventsOf(tasks)
  const { client, tag, workers: all } = await readConfig(config)
  const workers = pick(all, only)
  const cron = events.find(({ options }) => options.cron?.length)

  if (cron && !tag) throw new TsugoError(`${cron.file} has a cron, so ${CONFIG} must give a "tag", the name of the app on the Anway server: tag: "shop"`)

  // Each worker knows all the events, and gets only the jobs of its queues. A queue here would go to all the workers.
  for (const worker of Object.values(workers)) {
    for (const event of events) worker.on(event.event, handlerOf(event, context, onError))
  }

  const end = new AbortController()
  const { signal } = end

  const work = async () => {
    await declare({ client, tag, events }, signal)

    if (!signal.aborted) await Promise.all(Object.values(workers).map(worker => worker.run({ signal, handleSignals: false })))
  }

  // One worker that cannot run ends the others.
  const done = work().finally(() => end.abort())

  return {
    about: `✓ app/workers: ${events.map(({ event }) => event).join(', ')}, on ${Object.keys(workers).join(', ')}`,
    done,

    async stop() {
      end.abort()

      await done.catch(() => {})
    },
  }
}

/** Anway gets the error and tries again. The log has it too, as for a page. */
function handlerOf({ event, perform }: EventFile, context: TasksStart['context'], onError: TasksStart['onError']) {
  return async (job: Parameters<EventFile['perform']>[0]['job'], { signal }: { signal: AbortSignal }) => {
    try {
      return await perform({ ...context, job, signal })
    } catch (error) {
      console.error(`${event} ${job.jid}`, error)
      onError?.(error)

      throw error
    }
  }
}
