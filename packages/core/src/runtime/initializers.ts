import { TsugoError } from '@tsugo/core/errors'
import type { Initializer } from '@tsugo/core/runtime/types'

export type InitializerFile = { file: string; load: () => Promise<unknown> }

type Stop = () => unknown

/** The files of config/initializers. They start one after the other, and stop in the other order. */
export function createInitializers(files: InitializerFile[], boot: Initializer) {
  const stops: Array<{ file: string; stop: Stop }> = []
  let running = Promise.resolve()
  let isStopped = false

  async function run() {
    for (const { file, load } of files) {
      if (isStopped) return

      try {
        const stop = await functionOf(await load())(boot)

        if (typeof stop === 'function') stops.unshift({ file, stop: stop as Stop })
      } catch (cause) {
        throw new TsugoError(`${file} did not start: ${cause instanceof Error ? cause.message : cause}`, { cause })
      }
    }
  }

  return {
    start: () => (running = run()),

    /** One that fails does not stop the others. */
    async stop() {
      isStopped = true

      // A start that is not complete can still give a function.
      await running.catch(() => {})

      for (const { file, stop } of stops.splice(0)) {
        try {
          await stop()
        } catch (error) {
          console.error(`${file} did not stop`, error)
        }
      }
    },
  }
}

function functionOf(value: unknown) {
  if (typeof value !== 'function') throw new TsugoError('it must have a default function')

  return value as (boot: Initializer) => unknown
}
