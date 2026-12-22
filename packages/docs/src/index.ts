import { join } from 'node:path'

import type { Plugin } from 'tsugo'

import { makeIndex } from '#docs/search'

export type DocsOptions = {
  /** The address of the documentation. Its files are in the same folder of content/. */
  path?: string

  /** The text of the search field. */
  search?: string

  /** The titles of the two lists next to the text. */
  menu?: string
  contents?: string
}

export function docs(options: DocsOptions = {}): Plugin {
  const path = options.path ?? '/docs'

  if (!/^\/([\w.~-]+(\/[\w.~-]+)*)?$/.test(path)) throw new Error(`docs(): "${path}" is not a valid path, for example "/docs"`)

  const file = (name: string) => join(import.meta.dir, name)
  const search = `${path === '/' ? '' : path}/search.json`

  return {
    name: 'docs',
    layouts: [{ path, file: file('layout.tsx'), options: { ...options, path, index: search } }],
    components: [file('components.tsx')],
    files: ({ content }) => ({ [search.slice(1)]: JSON.stringify(makeIndex(content, path)) }),
  }
}
