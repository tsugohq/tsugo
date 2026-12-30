import type { Initializer } from '@tsugo/core'
import type { TaskContext } from '@tsugo/core/runtime/types'

/**
 * What a function in app/workers receives: the settings, the deps of the app, `http` for its actions, and the values that config/workers.ts gives to `run`.
 * A value with the name `http` replaces the one of tsugo.
 *
 * @example
 * // config/workers.ts calls run(name, { data })
 * export default async function perform({ data, mailer }: Worker<{ data: Welcome }>) {}
 */
export type Worker<Values extends object = object> = (Values extends { http: unknown } ? Initializer : TaskContext) & Values

/**
 * Runs the function of app/workers with this name, for example "email.welcome" for app/workers/email/welcome.ts. The function
 * receives each of the values by its name. The promise has what the function returns. If it fails, the error is already in the
 * log, and the promise rejects, so that the library tries again.
 */
export type Run = <Result = void>(name: string, values?: object) => Promise<Result>

/** What receives the messages now. */
export type Running = {
  /** Takes no new message, and waits for the functions that run. */
  stop: () => unknown

  /** The end of a loop, if there is one. An error here stops the program. */
  done?: Promise<unknown>
}

/** Starts to receive messages, and calls `run` for each one. */
export type Receive = (run: Run) => Running | Promise<Running>

/** What config/workers.ts exports, by name: ./server workers mailers. */
export type Workers = Record<string, Receive>
