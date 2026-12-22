import { createPreview } from '#tsugo/adapters/preview'
import { TsugoError } from '#tsugo/errors'

export async function runStart(root: string, value: string) {
  const port = Number(value)

  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new TsugoError(`"${value}" is not a valid port`)

  const server = Bun.serve({ port, hostname: 'localhost', fetch: await createPreview(root) })

  console.log(`✓ ${server.url}`)
}
