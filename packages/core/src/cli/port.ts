import { TsugoError } from '@tsugo/core/errors'

export function readPort(value: string): number {
  const port = Number(value)

  if (!value || !Number.isInteger(port) || port < 0 || port > 65535) throw new TsugoError(`"${value}" is not a valid port`)

  return port
}
