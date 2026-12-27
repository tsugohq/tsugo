import { existsSync } from 'node:fs'
import { basename, extname, join } from 'node:path'

import type { BunPlugin } from 'bun'

const FONT = /\.(woff2?|ttf|otf|eot)([?#].*)?$/i

/** Another site, or a text with the content. */
const HAS_ADDRESS = /^([a-z][a-z\d+.-]*:|\/\/)/i

/**
 * Bun puts a file of less than 128 KB inside the CSS. A page would then wait for all the fonts, also for those of other
 * languages. With an address of its own, the browser gets only the fonts that the page uses.
 */
export function fontPlugin(root: string, publicPath: string, files: Map<string, Blob>): BunPlugin {
  return {
    name: 'tsugo-fonts',

    setup(builder) {
      builder.onResolve({ filter: FONT }, async ({ path, kind, resolveDir }) => {
        // JavaScript gets the address of a file already.
        if (kind === 'import-statement' || kind === 'require-call' || kind === 'dynamic-import' || HAS_ADDRESS.test(path)) return undefined

        const [file = '', ending = ''] = path.split(/(?=[?#])(.*)/s)

        // A file of public/ already has its address.
        if (existsSync(join(root, 'public', file)) && file.startsWith('/')) return { path, external: true }

        const found = locate(file, resolveDir)

        // The bundler has a good message for a file that is not there.
        if (!found) return undefined

        const content = Bun.file(found)
        const extension = extname(found)
        const name = `${basename(found, extension)}-${Bun.hash(await content.bytes()).toString(36).slice(0, 8)}${extension}`

        files.set(name, content)

        return { path: publicPath + name + ending, external: true }
      })
    },
  }
}

/** In CSS, "a.woff2" is a file next to it, and only then a package. */
function locate(file: string, folder: string): string | undefined {
  for (const path of [`./${file}`, file]) {
    try {
      return Bun.resolveSync(path, folder)
    } catch {
      continue
    }
  }
}
