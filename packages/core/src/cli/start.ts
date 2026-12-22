import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { createPreview } from '@tsugo/core/adapters/preview'
import { readPort } from '@tsugo/core/cli/port'

export async function runStart(root: string, value: string) {
  const executable = join(root, 'out/server')

  if (existsSync(executable) && !statSync(executable).isDirectory()) return runExecutable(executable, readPort(value))

  const port = readPort(value)

  const server = Bun.serve({ port, hostname: 'localhost', fetch: await createPreview(root) })

  console.log(`✓ ${server.url}`)
}

async function runExecutable(executable: string, port: number) {
  const child = Bun.spawn([executable], { env: { ...process.env, PORT: String(port) }, stdio: ['inherit', 'inherit', 'inherit'] })

  for (const signal of ['SIGTERM', 'SIGHUP', 'SIGINT'] as const) process.on(signal, () => child.kill(signal))

  process.exitCode = await child.exited
}
