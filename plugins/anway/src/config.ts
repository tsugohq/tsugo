import { TsugoError } from '@tsugo/core/errors'
import type { Config } from '@tsugo/plugins/anway/types'

export const CONFIG = 'config/anway.ts'

const EXAMPLE = `
import Anway from '@anway/client'
import type { Initializer } from '@tsugo/core'

export default ({ anway }: Initializer) => ({
  client: anway,
  tag: 'shop',

  workers: {
    main: new Anway.Worker({ tag: 'shop', queues: ['default'], concurrency: 10 }),
  },
})`

const refuse = (text: string) => new TsugoError(`${text}. An example of ${CONFIG}, with the client from app/deps/anway.ts:\n${EXAMPLE}\n`)

/** Checks what the app exports. */
export async function readConfig(load?: () => Promise<unknown>): Promise<Config> {
  if (!load) throw refuse(`There is no ${CONFIG}`)

  const { client, tag, workers } = ((await load()) ?? {}) as Partial<Config>

  if (typeof client?.schedule !== 'function') throw refuse(`${CONFIG} must give the "client", an Anway.Client`)

  if (!workers || !Object.keys(workers).length) throw refuse(`${CONFIG} must give at least one of the "workers"`)

  const wrong = Object.entries(workers).find(([, worker]) => typeof worker?.run !== 'function')

  if (wrong) throw refuse(`${CONFIG}: "${wrong[0]}" must be a new Anway.Worker()`)

  return { client, tag, workers }
}

/** The workers of the command: all of them, or one. */
export function pick(workers: Config['workers'], only?: string): Config['workers'] {
  if (only === undefined) return workers

  const worker = workers[only]

  if (!worker) throw new TsugoError(`${CONFIG} has no worker "${only}". It has: ${Object.keys(workers).join(', ')}`)

  return { [only]: worker }
}
