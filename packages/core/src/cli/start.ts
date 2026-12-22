import { createPreview } from '@tsugo/core/adapters/preview'
import { readPort } from '@tsugo/core/cli/port'

export async function runStart(root: string, value: string) {
  const port = readPort(value)

  const server = Bun.serve({ port, hostname: 'localhost', fetch: await createPreview(root) })

  console.log(`✓ ${server.url}`)
}
