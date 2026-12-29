import { join } from 'node:path'

import type { Plugin } from '@tsugo/core'

import { type Language, LANGUAGES } from '@tsugo/openapi/languages'
import { pagesOf } from '@tsugo/openapi/pages'
import { readApi } from '@tsugo/openapi/read'

export type { Language }

export type OpenApiOptions = {
  /** The OpenAPI 3 file, in YAML or JSON, from the folder of the app. The default is "openapi.yml". */
  file?: string

  /** The address of the first page, inside the address of docs(). Each openapi() needs its own. The default is "/docs/api". */
  path?: string

  /** The values at the top of the first page, as in a file of content/: { title: 'Staging', icon: 'flask', order: 4, section: 'API' }. */
  page?: Record<string, unknown>

  /** The languages of the examples, after cURL, which is always there: ['ruby', 'go']. The default is only cURL. */
  languages?: Language[]
}

/** The reference of an API, as pages of docs(). An app can have many, for example one for each version. */
export function openapi({ file = 'openapi.yml', path = '/docs/api', page = {}, languages = [] }: OpenApiOptions = {}): Plugin {
  if (!/^\/[\w.~-]+(\/[\w.~-]+)*$/.test(path)) throw new Error(`openapi(): "${path}" is not a valid path, for example "/docs/api"`)

  const unknown = languages.find(language => language !== 'curl' && !Object.hasOwn(LANGUAGES, language))

  if (unknown) throw new Error(`openapi(): there are no examples in "${unknown}". The languages are: curl, ${Object.keys(LANGUAGES).join(', ')}. For another one, write "x-codeSamples" in the file.`)

  return {
    name: 'openapi',
    components: [join(import.meta.dir, 'components.tsx')],
    pages: { files: [file], make: async root => pagesOf(await readApi(root, file), path, page, languages) },
  }
}
