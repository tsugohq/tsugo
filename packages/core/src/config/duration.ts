import { TsugoError } from '@tsugo/core/errors'

/** For example '30s', '3m', '1h' or '1d'. */
export type Duration = `${number}${'s' | 'm' | 'h' | 'd'}`

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 }

/** The number of milliseconds. */
export function requireDuration(duration: unknown, place: string): number {
  const [, number, unit] = /^(\d+(?:\.\d+)?)([smhd])$/.exec(String(duration)) ?? []
  const time = Number(number) * UNITS[unit as keyof typeof UNITS]

  if (!(time > 0)) throw new TsugoError(`${place} has the value "${duration}", which is not a time. Write it as in these examples: '30s', '3m', '1h', '1d'`)

  return time
}
