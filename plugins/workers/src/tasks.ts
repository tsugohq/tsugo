import { TsugoError } from '@tsugo/core/errors'
import type { PluginTasks, TasksStart } from '@tsugo/core/plugin'
import { CONFIG, readConfig } from '@tsugo/plugins/workers/config'
import type { Receive, Run, Running } from '@tsugo/plugins/workers/types'

type Perform = (ctx: object) => unknown

export const start: PluginTasks['start'] = async ({ config, only, ...input }) => {
  const workers = await readConfig(config, only)
  const functions = new Map(input.tasks.map(({ name, module }) => [name.replaceAll('/', '.'), module.default as Perform]))
  const run = runnerOf(functions, input)
  const running = await openAll(workers, run)
  const stopped = Promise.withResolvers<void>()

  return {
    about: `✓ app/workers: ${[...functions.keys()].join(', ')}, on ${Object.keys(workers).join(', ')}`,

    // Without a loop, the work ends with "stop".
    done: Promise.all(running.map(({ done }) => done ?? stopped.promise)).then(() => {}),

    async stop() {
      try {
        await closeAll(running)
      } finally {
        stopped.resolve()
      }
    },
  }
}

/** The library gets the error too, and it decides if the message comes again. */
function runnerOf(functions: Map<string, Perform>, { context, onError }: Pick<TasksStart, 'context' | 'onError'>): Run {
  return async <Result>(name: string, values: object = {}) => {
    try {
      const perform = functions.get(name)

      if (!perform) throw new TsugoError(`No file in app/workers gets "${name}". There are: ${[...functions.keys()].join(', ')}`)

      // "http" came later than the names of the apps, so the value of the app wins.
      const taken = Object.keys(values).find(key => key !== 'http' && Object.hasOwn(context, key))

      if (taken !== undefined) throw new TsugoError(`${CONFIG} gives "${taken}" to run(), and the app already has a dep or a value with this name`)

      return (await perform({ ...context, ...values })) as Result
    } catch (error) {
      console.error(name, error)
      onError?.(error)

      throw error
    }
  }
}

/** If one does not start, the others stop. */
async function openAll(workers: Record<string, Receive>, run: Run): Promise<Running[]> {
  const results = await Promise.allSettled(Object.entries(workers).map(([name, receive]) => open(name, receive, run)))
  const running = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []))
  const failed = results.find(result => result.status === 'rejected')

  if (!failed) return running

  await closeAll(running).catch(() => {})

  throw failed.reason
}

async function open(name: string, receive: Receive, run: Run): Promise<Running> {
  const running = await receive(run)

  if (typeof running?.stop !== 'function') throw new TsugoError(`${CONFIG}: "${name}" must return { stop }, a function that closes it`)

  // A loop can end before the others start. "done" of all of them gives this error later.
  running.done?.catch(() => {})

  return running
}

/** One that does not close does not keep the others open. */
async function closeAll(running: Running[]) {
  const results = await Promise.allSettled(running.map(async ({ stop }) => stop()))
  const failed = results.find(result => result.status === 'rejected')

  if (failed) throw failed.reason
}
