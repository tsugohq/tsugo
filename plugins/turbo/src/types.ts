import type { InArea } from '@tsugo/core'

/**
 * What a function in app/channels receives. It returns the name of the channel to listen to, or a Response.
 *
 * @example
 * // With what the hooks of /messages return, for example `user`:
 * export default function messages({ user }: Channel<'/messages'>) {
 *   return `team:${user.teamId}`
 * }
 */
export type Channel<A extends keyof Tsugo.Areas = never> = InArea<A>
