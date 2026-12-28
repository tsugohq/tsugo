import { existsSync, realpathSync } from 'node:fs'
import { dirname, join } from 'node:path'

const BIN = 'node_modules/@tsugo/cli/bin/tsugo.mjs'

/** The command that the app of this folder has, if it is not the one that runs now. So "tsugo dev" always has the version of the app. */
export function findOwnCommand(cwd: string, script: string): string | undefined {
  for (let folder = cwd; ; folder = dirname(folder)) {
    const file = join(folder, BIN)

    if (existsSync(file)) {
      const real = realpathSync(file)

      return real === realpathSync(script) ? undefined : real
    }

    if (folder === dirname(folder)) return undefined
  }
}
