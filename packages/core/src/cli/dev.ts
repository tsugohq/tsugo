import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { openPort } from '@tsugo/core/adapters/port'
import { readPort } from '@tsugo/core/cli/port'
import { TsugoError } from '@tsugo/core/errors'

/** Gives the function that closes the server and the deps. */
export async function runDev(root: string, value: string): Promise<() => Promise<void>> {
  const port = readPort(value)
  const { fetch, socketFor, maxMessage, close } = await createDev(root, print)

  // The connection for the reload stays open, so there is no time limit.
  const server = openPort({ port, hostname: 'localhost', idleTimeout: 0, maxMessage, fetch, socketFor })

  console.log(`✓ ${server.url}`)

  return async () => {
    await close()
    await server.stop(true)
  }
}

export function print({ file, ms, error, hint }: DevEvent) {
  if (error) return console.error(error instanceof TsugoError ? `\n✗ ${error.message}\n` : error)

  if (hint) return console.warn(`! ${hint}`)

  if (file) console.log(`↻ ${file} (${Math.round(ms)} ms)`)
}
