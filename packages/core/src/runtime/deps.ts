import { TsugoError } from '@tsugo/core/errors'

type Start<T> = (ctx: { settings: Tsugo.Settings & Record<string, string> }) => T | Promise<T>

export type Dep<T = unknown> = {
  start: Start<T>
  stop?: (value: T) => void | Promise<void>
}

/** What a dep gives to the actions and pages. */
export type Started<D> = D extends Dep<infer T> ? T : never

/** Something outside the app: a database, a mail service. It starts with the server and stops with it. */
export function dep<T>(definition: Dep<T>): Dep<T> {
  return definition
}

export type Running = { values: Record<string, unknown>; stop: () => Promise<void> }

/** Starts all the deps. If one fails, it stops the others, and the server does not start. */
export async function startDeps(deps: Record<string, Dep>, settings: Record<string, string>): Promise<Running> {
  const values: Record<string, unknown> = {}

  async function stop() {
    for (const [name, value] of Object.entries(values).reverse()) {
      delete values[name]

      await deps[name]!.stop?.(value)
    }
  }

  for (const [name, { start }] of Object.entries(deps)) {
    try {
      values[name] = await start({ settings: settings as Tsugo.Settings & Record<string, string> })
    } catch (cause) {
      await stop()

      throw new TsugoError(`app/deps/${name}.ts did not start: ${cause instanceof Error ? cause.message : cause}`, { cause })
    }
  }

  return { values: { ...values }, stop }
}
