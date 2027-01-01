import { join } from 'node:path'

import type { AppShape, Plugin } from '@tsugo/core'
import { TsugoError } from '@tsugo/core/errors'

import { specOf } from '@tsugo/plugins/openapi/generate'
import { joinSpecs } from '@tsugo/plugins/openapi/join'
import { type Language, LANGUAGES } from '@tsugo/plugins/openapi/languages'
import { pagesOf } from '@tsugo/plugins/openapi/pages'
import { type Api, apiOf, readApi, readFile } from '@tsugo/plugins/openapi/read'

export type { Language }

const FILE = 'openapi.yml'

export type OpenApiOptions = {
  /** The OpenAPI 3 file, in YAML or JSON, from the folder of the app. The default is "openapi.yml". With `routes`, the app can be without it. */
  file?: string

  /**
   * The actions of the app that go in the pages: ['/api/*'] for all below /api. Their types and schemas give what they receive
   * and return, and the file then has only what the code does not say. Without it, the pages have only what is in the file.
   */
  routes?: string | string[]

  /** The address of the first page, inside the address of docs(). Each openapi() needs its own. The default is "/docs/api". */
  path?: string

  /** The values at the top of the first page, as in a file of content/: { title: 'Staging', icon: 'flask', order: 4, section: 'API' }. */
  page?: Record<string, unknown>

  /** The languages of the examples, after cURL, which is always there: ['ruby', 'go']. The default is only cURL. */
  languages?: Language[]

  /**
   * The address of a server for tests: 'https://api.sandbox.example.com/v1'. Each operation then has a button that sends a real
   * request to it, from the browser of the reader. The server must accept the site with CORS. Without it, no page sends a request.
   */
  sandbox?: string
}

/** The reference of an API, as pages of docs(). An app can have many, for example one for each version. */
export function openapi({ file, routes = [], path = '/docs/api', page = {}, languages = [], sandbox }: OpenApiOptions = {}): Plugin {
  if (!/^\/[\w.~-]+(\/[\w.~-]+)*$/.test(path)) throw new Error(`openapi(): "${path}" is not a valid path, for example "/docs/api"`)

  const unknown = languages.find(language => language !== 'curl' && !Object.hasOwn(LANGUAGES, language))

  if (unknown) throw new Error(`openapi(): there are no examples in "${unknown}". The languages are: curl, ${Object.keys(LANGUAGES).join(', ')}. For another one, write "x-codeSamples" in the file.`)

  if (sandbox !== undefined && !isServer(sandbox)) throw new Error(`openapi(): "${sandbox}" in "sandbox" is not a valid address, for example "https://api.sandbox.example.com/v1"`)

  const addresses = [routes].flat()
  const wrong = addresses.find(address => !address.startsWith('/'))

  if (wrong !== undefined) throw new Error(`openapi(): "${wrong}" in "routes" must start with "/", for example "/api/*"`)

  return {
    name: 'openapi',
    components: [join(import.meta.dir, 'components.tsx')],
    pages: { files: [file ?? FILE], make: async (root, app) => pagesOf(addresses.length ? await readApp(root, app, addresses, file) : await readApi(root, file ?? FILE), path, page, languages, sandbox) },

    // With "csp", a browser sends requests only to the addresses that the policy has.
    ...(sandbox !== undefined && { connect: [new URL(sandbox).origin] }),
  }
}

function isServer(address: string): boolean {
  const url = URL.parse(address)

  return url !== null && /^https?:$/.test(url.protocol) && !url.search && !url.hash && !url.username
}

/** What the code of the actions says, with the file over it. */
async function readApp(root: string, app: AppShape, addresses: string[], name?: string): Promise<Api> {
  const [actions, own] = await Promise.all([app.actions(addresses), readFile(root, name ?? FILE)])

  if (!actions.length) throw new TsugoError(`openapi(): the app has no action with the address ${addresses.join(' or ')}`)

  if (name && !own) throw new TsugoError(`openapi(): there is no ${name} in the folder of the app`)

  return apiOf(name ?? FILE, joinSpecs(specOf(app, actions, addresses), name ?? FILE, own ?? {}, addresses))
}
