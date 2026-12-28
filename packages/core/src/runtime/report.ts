import { TsugoError } from '@tsugo/core/errors'
import { callerOf, type PersonRequest } from '@tsugo/core/runtime/caller'
import type { InitializerFile } from '@tsugo/core/runtime/initializers'
import type { Initializer } from '@tsugo/core/runtime/types'

/** What config/errors.ts returns. It gets each error of a page, an action, a job or a WebSocket. Only a page and an action have a request, and its ID in the log. */
export type Report = (error: unknown, about: { request?: PersonRequest; requestId?: string }) => unknown

export type Reporter = {
  report: (error: unknown, request?: Request) => void

  /** The end of what is on its way. */
  done: () => Promise<void>
}

/** Starts config/errors.ts. A problem in it goes to the log, and never to the person. */
export async function createReporter(errors: InitializerFile | undefined, boot: Initializer): Promise<Reporter> {
  if (!errors) return { report: () => {}, done: async () => {} }

  const { file, load } = errors
  const send = await startOf(file, load, boot)
  const waiting = new Set<Promise<void>>()

  const run = async (error: unknown, request?: Request) => {
    try {
      await send(error, request ? { request: request as PersonRequest, requestId: callerOf(request).id } : {})
    } catch (cause) {
      console.error(`${file} failed`, cause)
    }
  }

  return {
    report(error, request) {
      const work = run(error, request).finally(() => waiting.delete(work))

      waiting.add(work)
    },

    done: async () => void (await Promise.all(waiting)),
  }
}

async function startOf(file: string, load: InitializerFile['load'], boot: Initializer): Promise<Report> {
  const start = await load()

  if (typeof start !== 'function') throw new TsugoError(`${file} must have a default function`)

  const send = await start(boot)

  if (typeof send !== 'function') throw new TsugoError(`${file} must return a function, which gets each error: return (error, { request }) => { ... }`)

  return send as Report
}
