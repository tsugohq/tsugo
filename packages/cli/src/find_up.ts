import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The first of this folder and the folders above it that has this file or folder. */
export function findUp(start: string, name: string): string | undefined {
  for (let folder = start; ; folder = dirname(folder)) {
    if (existsSync(join(folder, name))) return folder

    if (folder === dirname(folder)) return undefined
  }
}
