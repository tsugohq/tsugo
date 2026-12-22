import { createDev, type DevEvent } from '@tsugo/core/adapters/dev'
import { readPort } from '@tsugo/core/cli/port'
import { TsugoError } from '@tsugo/core/errors'

export async function runDev(root: string, value: string) {
  const port = readPort(value)
  const { fetch, close } = await createDev(root, print)

  // The connection for the reload stays open, so there is no time limit.
  const server = Bun.serve({ port, hostname: 'localhost', idleTimeout: 0, fetch })

  console.log(`✓ ${server.url}`)

  const stop = async () => {
    await close()

    process.exit(0)
  }

  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
}

function print({ file, ms, error }: DevEvent) {
  if (error) return console.error(error instanceof TsugoError ? `\n✗ ${error.message}\n` : error)

  if (file) console.log(`↻ ${file} (${Math.round(ms)} ms)`)
}
