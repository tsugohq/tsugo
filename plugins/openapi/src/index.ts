import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { pagesOf } from '@tsugo/openapi/pages'
import { readApi } from '@tsugo/openapi/read'

export type OpenApiOptions = {
  /** The OpenAPI 3 file, in YAML or JSON, from the folder of the app. The default is "openapi.yml". */
  file?: string

  /** The address of the first page, inside the address of docs(). Each openapi() needs its own. The default is "/docs/api". */
  path?: string

  /** The values at the top of the first page, as in a file of content/: { title: 'Staging', icon: 'flask', order: 4, section: 'API' }. */
  page?: Record<string, unknown>
}

/** The reference of an API, as pages of docs(). An app can have many, for example one for each version. */
export function openapi({ file = 'openapi.yml', path = '/docs/api', page = {} }: OpenApiOptions = {}): Plugin {
  if (!/^\/[\w.~-]+(\/[\w.~-]+)*$/.test(path)) throw new Error(`openapi(): "${path}" is not a valid path, for example "/docs/api"`)

  return {
    name: 'openapi',
    components: [join(import.meta.dir, 'components.tsx')],
    pages: { files: [file], make: async root => pagesOf(await readApi(root, file), path, page) },
  }
}
