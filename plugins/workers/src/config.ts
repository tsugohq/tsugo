import { TsugoError } from '@tsugo/core/errors'
import type { Workers } from '@tsugo/plugins/workers/types'

export const CONFIG = 'config/workers.ts'

const EXAMPLE = `
import type { Initializer } from '@tsugo/core'
import type { Workers } from '@tsugo/plugins/workers'

export default ({ queue }: Initializer): Workers => ({
  async mailers(run) {
    const consumer = await queue.consume('mailers', message => run(message.name, { data: message.data }))

    return { stop: () => consumer.close() }
  },
})`

const refuse = (text: string) => new TsugoError(`${text}. An example of ${CONFIG}, where "queue" is a dep of the app:\n${EXAMPLE}\n`)

/** Checks what the app exports, and gives the workers of the command: all of them, or one. */
export async function readConfig(load?: () => Promise<unknown>, only?: string): Promise<Workers> {
  if (!load) throw refuse(`There is no ${CONFIG}`)

  const workers = ((await load()) ?? {}) as Workers
  const names = Object.keys(workers)

  if (!names.length) throw refuse(`${CONFIG} must give at least one worker`)

  const wrong = names.find(name => typeof workers[name] !== 'function')

  if (wrong !== undefined) throw refuse(`${CONFIG}: "${wrong}" must be a function`)

  if (only === undefined) return workers

  if (!Object.hasOwn(workers, only)) throw new TsugoError(`${CONFIG} has no worker "${only}". It has: ${names.join(', ')}`)

  return { [only]: workers[only]! }
}
