import type { Optional, Secret } from '@tsugo/core/config/define'
import { TsugoError } from '@tsugo/core/errors'

/** The names that the editor completes. Another name works too: TSUGO_ENV=preview gives env.preview. */
type Names = 'development' | 'test' | 'staging' | 'production'

export type Env = {
  (name: string): Secret
  (name: string, options: { optional: true }): Optional

  readonly [environment: string]: boolean
} & { readonly [environment in Names]: boolean } & {
  /** The name of the environment, for example "production". */
  readonly name: string
}

/**
 * As a function, it points to an environment variable by name. The value is never written to a file.
 * The app does not start without the value. With `optional`, it starts, and the value is undefined.
 *
 * As an object, it says where the app runs. The server reads TSUGO_ENV when it starts. Without it, `tsugo dev` and
 * `tsugo console` are "development", a test is "test", and what `tsugo build` makes is "production".
 *
 * @example
 * url: env('APP_URL')
 *
 * const deliver = env.production ? resend(settings.resendKey) : mailpit()
 */
export const env = new Proxy(variable, {
  get(target, name) {
    if (name === 'name') return environmentName()

    // The parts of all functions, such as "call".
    if (typeof name === 'symbol' || name in target) return Reflect.get(target, name)

    return name === environmentName()
  },
}) as unknown as Env

function variable(name: string, { optional }: { optional?: true } = {}): Secret {
  return { env: name, ...(optional && { optional }) }
}

export function environmentName(): string {
  if (typeof process === 'undefined') throw new TsugoError('A browser does not know the environment. Read it in "load", and send the value to the island as a prop')

  // The commands give NODE_ENV, and the executable always has "production".
  return process.env.TSUGO_ENV || (process.env.NODE_ENV ?? 'development')
}
