import { type Duration, requireDuration } from '@tsugo/core/config/duration'
import { TsugoError } from '@tsugo/core/errors'
import { Invalid } from '@tsugo/core/runtime/input'

/** What a line of config/routes.ts says: { to: 10, within: '3m' } is ten requests in three minutes. */
export type RateLimitOptions = {
  to: number
  within: Duration
}

/** "within" is in milliseconds. */
export type Limit = { to: number; within: number }

type Change = {
  /** How many requests. Infinity has no limit, and 0 refuses all of them. */
  to?: number | undefined
  within?: Duration | undefined

  /** Who the requests belong to, for example the ID of the user. Without it, it is the address of the person. */
  by?: string | number | undefined
}

/** In a "before" hook, it changes the limit of the action for this request. What it does not name stays as it is. */
export type RateLimit = { set: (change: Change) => void }

type Chosen = Partial<Limit> & { by?: string | number }

/** A page has no limit, but a hook for a complete area also runs for its pages. */
export const NO_RATE_LIMIT: RateLimit = { set: () => {} }

/** The limit of the route, and the object that lets the hooks change it. */
export function limitFor(route: Limit | undefined): { chosen: Chosen; rateLimit: RateLimit } {
  const chosen: Chosen = { ...route }

  const set = ({ to, within, by }: Change) => {
    if (to !== undefined) chosen.to = requireCount(to, 0, 'rate_limit.set: "to"')

    if (within !== undefined) chosen.within = requireDuration(within, 'rate_limit.set: "within"')

    if (by !== undefined) chosen.by = by
  }

  return { chosen, rateLimit: { set } }
}

export function requireLimit(options: RateLimitOptions, place: string): Limit {
  const { to, within, ...others } = options ?? {}
  const [wrong] = Object.keys(others)

  if (wrong) throw new TsugoError(`${place} has "${wrong}". It can have "to" and "within", for example { to: 10, within: '3m' }`)

  if (to === Infinity) throw new TsugoError(`${place}: "to" cannot be Infinity. Without "rate_limit", the action has no limit`)

  return { to: requireCount(to, 1, `${place}: "to"`), within: requireDuration(within, `${place}: "within"`) }
}

/** A wrong number must never open the action to everybody, so it is an error. */
function requireCount(value: unknown, least: number, place: string): number {
  if (value !== Infinity && !(Number.isInteger(value) && (value as number) >= least)) throw new TsugoError(`${place} has the value "${value}". It must be a number from ${least}`)

  return value as number
}

/** A person with many addresses cannot fill the memory of the server. */
const MOST_WINDOWS = 100_000

/** Milliseconds. */
const BETWEEN_CLEANS = 60_000

/** Counts the requests of each name. The first one opens a window of time, and the next window starts after its end. */
export function createCounter(now = () => performance.now(), most = MOST_WINDOWS) {
  const windows = new Map<string, { count: number; end: number }>()

  let nextClean = now() + BETWEEN_CLEANS

  function clean(time: number) {
    nextClean = time + BETWEEN_CLEANS

    for (const [name, { end }] of windows) {
      if (end <= time) windows.delete(name)
    }

    // A Map keeps the order, so the first ones are the oldest.
    for (const name of windows.keys()) {
      if (windows.size < most) break

      windows.delete(name)
    }
  }

  /** Gives the milliseconds to wait, or 0 for a request that can continue. */
  return function count(name: string, { to, within }: Limit): number {
    const time = now()
    const open = windows.get(name)

    if (open && open.end > time) {
      open.count++

      return open.count > to ? open.end - time : 0
    }

    windows.delete(name)

    if (time >= nextClean || windows.size >= most) clean(time)

    windows.set(name, { count: 1, end: time + within })

    return to < 1 ? within : 0
  }
}

/** It has the form of data that is not valid, so a form goes back to its page and shows the message. */
export function refuseMany(wait: number): Invalid {
  const seconds = Math.ceil(wait / 1000)
  const answer = new Invalid({ input: [`Too many requests. Try again in ${timeText(seconds)}`] }, 429)

  answer.headers.set('retry-after', String(seconds))

  return answer
}

function timeText(seconds: number) {
  if (seconds < 120) return `${seconds} ${seconds === 1 ? 'second' : 'seconds'}`

  const minutes = Math.ceil(seconds / 60)

  return minutes < 120 ? `${minutes} minutes` : `${Math.ceil(minutes / 60)} hours`
}
