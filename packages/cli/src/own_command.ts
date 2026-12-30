import { realpathSync } from 'node:fs'
import { join } from 'node:path'

import { findUp } from '@tsugo/cli/find_up'

const BIN = 'node_modules/@tsugo/cli/bin/tsugo.mjs'

/** The command that the app of this folder has, if it is not the one that runs now. So "tsugo dev" always has the version of the app. */
export function findOwnCommand(cwd: string, script: string): string | undefined {
  const folder = findUp(cwd, BIN)

  if (!folder) return undefined

  const real = realpathSync(join(folder, BIN))

  return real === realpathSync(script) ? undefined : real
}
