import { readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import type { Embedded } from '@tsugo/core/runtime/embedded'

/** Where a file is now, by the name that it has in the executable. */
type Names = Record<string, string>

/** The folders and the files that go in the executable. */
export type EmbedInput = { public: string; go: string; files: Names }

/** Stops if a file of the list is not there, before the long work of the build. */
export function readEmbed(root: string, embed: boolean | string[]): Names {
  const names = Array.isArray(embed) ? embed : []
  const wrong = names.filter(name => !statSync(join(root, name), { throwIfNoEntry: false })?.isFile())

  if (wrong.length) throw new TsugoError(`"embed" in tsugo.config.ts has names that are not files:\n  ${wrong.join('\n  ')}`)

  return Object.fromEntries(names.map(name => [name, join(root, name)]))
}

/** Makes the code that puts the files in the executable. It runs before the code of the app. */
export async function embedCode(input: EmbedInput): Promise<string> {
  const parts: Record<keyof Embedded, Names> = { public: filesOf(input.public, '/'), go: filesOf(input.go), files: input.files }
  const imports: string[] = []

  const codeOf = async (names: Names) => {
    const lines: string[] = []

    for (const [name, path] of Object.entries(names)) {
      const hash = Bun.hash(await Bun.file(path).bytes()).toString(36)

      // The brackets keep "__proto__" a name as all the others.
      lines.push(`  [${JSON.stringify(name)}]: { path: f${imports.length}, hash: ${JSON.stringify(hash)} },`)
      imports.push(`import f${imports.length} from ${JSON.stringify(path)} with { type: 'file' }`)
    }

    return `{\n${lines.join('\n')}\n}`
  }

  const values: string[] = []

  for (const [part, names] of Object.entries(parts)) values.push(`${part}: ${await codeOf(names)}`)

  return [
    "import { setEmbedded } from '@tsugo/core/runtime/embedded'",
    ...imports,
    `export const embedded = { ${values.join(', ')} }`,
    'setEmbedded(embedded.files)',
  ].join('\n\n')
}

function filesOf(folder: string, before = ''): Names {
  if (!statSync(folder, { throwIfNoEntry: false })) return {}

  const names = readdirSync(folder, { recursive: true, encoding: 'utf8' }).filter(name => statSync(join(folder, name)).isFile())

  return Object.fromEntries(names.map(name => [before + name.replaceAll('\\', '/'), join(folder, name)]))
}
