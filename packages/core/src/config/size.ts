import { TsugoError } from '@tsugo/core/errors'

/** For example '500kb' or '10mb'. */
export type Size = `${number}${'kb' | 'mb' | 'gb'}`

const UNITS = { kb: 1024, mb: 1024 ** 2, gb: 1024 ** 3 }

/** The number of bytes, or undefined if the text is not a size. */
export function bytesOf(size: unknown): number | undefined {
  const [, number, unit] = /^(\d+(?:\.\d+)?)(kb|mb|gb)$/.exec(String(size)) ?? []
  const bytes = Math.floor(Number(number) * UNITS[unit as keyof typeof UNITS])

  return bytes > 0 ? bytes : undefined
}

export function requireSize(size: unknown, place: string): number {
  const bytes = bytesOf(size)

  if (bytes === undefined) throw new TsugoError(`${place} has the value "${size}", which is not a size. Write it as in these examples: '500kb', '10mb', '1gb'`)

  return bytes
}
