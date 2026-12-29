import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import type { AppShape, MadePage, Plugin } from '@tsugo/core/plugin'

/** The pages that the plugins make, by file. The bundler needs a file for each one, so they are in .tsugo/. */
export type MadePages = Map<string, MadePage>

const FOLDER = '.tsugo/pages'

export async function makePages(root: string, plugins: Plugin[], app: AppShape): Promise<MadePages> {
  const pages: MadePages = new Map()
  const owners = new Map<string, string>()

  for (const { name, pages: part } of plugins) {
    for (const page of (await part?.make(root, app)) ?? []) {
      const { path } = page
      const other = owners.get(path)

      if (!/^\/([\w.~-]+(\/[\w.~-]+)*)?$/.test(path)) throw new TsugoError(`The plugin "${name}" makes a page at "${path}", and that is not a valid address`)

      if (other !== undefined) throw new TsugoError(`${other === name ? `Two "${name}" plugins` : `The plugins "${other}" and "${name}"`} make the page ${path}. Give each one a different address in tsugo.config.ts.`)

      owners.set(path, name)
      pages.set(`${FOLDER}${path === '/' ? '/index' : path}.mdx`, page)
    }
  }

  return pages
}

export async function writePages(root: string, pages: MadePages) {
  await Promise.all([...pages].map(async ([name, { text }]) => {
    const file = Bun.file(join(root, name))

    if (!(await file.exists()) || (await file.text()) !== text) await Bun.write(file, text)
  }))
}
