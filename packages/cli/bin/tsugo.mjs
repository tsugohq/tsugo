#!/usr/bin/env bun
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(import.meta.url)
const args = process.argv.slice(2)

// Yarn 2 and later start each command with Node, and do not read the first line of this file.
if (globalThis.Bun) {
  const { run } = await import('@tsugo/cli/main')

  await run(args, process.cwd(), file)
} else {
  const child = spawn('bun', [file, ...args], { stdio: 'inherit' })

  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))

  child.on('exit', code => process.exit(code ?? 1))

  child.on('error', () => {
    console.error('\n✗ tsugo needs Bun 1.4.5 or later. Install it from https://bun.sh\n')

    process.exit(1)
  })
}
