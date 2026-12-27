import { existsSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { createPreview } from '@tsugo/core/adapters/preview'
import { closeOnSignal, forwardSignals } from '@tsugo/core/adapters/signals'
import { readPort } from '@tsugo/core/cli/port'

export async function runStart(root: string, value: string, args: string[] = []) {
  const port = readPort(value)
  const executable = join(root, 'out/server')

  if (existsSync(executable) && !statSync(executable).isDirectory()) return runExecutable(executable, port, args)

  const server = Bun.serve({ port, hostname: 'localhost', fetch: await createPreview(root) })

  console.log(`✓ ${server.url}`)

  closeOnSignal(() => server.stop())
}

async function runExecutable(executable: string, port: number, args: string[]) {
  const child = Bun.spawn([executable, ...args], { env: { ...process.env, PORT: String(port) }, stdio: ['inherit', 'inherit', 'inherit'] })

  forwardSignals(child)

  process.exitCode = await child.exited
}
