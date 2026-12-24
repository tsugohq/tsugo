import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

import { forwardSignals } from '@tsugo/core/adapters/signals'
import { withoutFiles } from '@tsugo/core/cli/environment'

/** Starts Vitest with the values of .env.test. Bun reads these files only when it starts, so another mode needs a new process. */
export async function run(args: string[], root: string, script: string): Promise<void> {
  if (process.env.NODE_ENV === 'test') {
    await import(join(dirname(createRequire(import.meta.url).resolve('vitest/package.json')), 'vitest.mjs'))

    return
  }

  const child = Bun.spawn([process.execPath, script, ...args], { cwd: root, env: { ...withoutFiles(process.env, root), NODE_ENV: 'test' }, stdio: ['inherit', 'inherit', 'inherit'] })

  forwardSignals(child)

  process.exitCode = await child.exited
}
