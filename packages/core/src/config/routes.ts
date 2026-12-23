import { TsugoError } from '@tsugo/core/errors'

/** The names of the files in app/actions, for the editor. Before the first build, each text is accepted. */
export type ActionName = [keyof Tsugo.ActionFiles] extends [never] ? string : keyof Tsugo.ActionFiles

export type RouteOptions = {
  /** Other sites can call the action from a browser, for example with a form. */
  origin?: 'any'
}

/** The address, the name of the file in app/actions, and the options. */
export type Verb = (path: string, action: ActionName, options?: RouteOptions) => void

/** "delete" cannot be the name of a variable in JavaScript, so it is "del". */
export type Verbs = Record<'get' | 'post' | 'put' | 'patch' | 'del', Verb>

export type RouteLine = { method: string; path: string; action: string; anyOrigin: boolean }

export const ROUTES = 'config/routes.ts'

const VERBS: Record<string, keyof Verbs> = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'del' }

export const METHODS = Object.keys(VERBS)

/**
 * The method and the address of the actions, in config/routes.ts.
 * An action without a line is GET, at the address of its folder.
 *
 * @example
 * export default routes(({ post, patch }) => {
 *   post('/orders', 'orders/create')
 *   patch('/orders/:id', 'orders/update')
 * })
 */
export function routes(draw: (verbs: Verbs) => void): RouteLine[] {
  const lines: RouteLine[] = []

  const verb = (method: string): Verb => (path, action, { origin } = {}) => {
    if (origin !== undefined && origin !== 'any') throw new TsugoError(`${ROUTES}: "origin" of ${path} can only be "any"`)

    lines.push({ method, path, action, anyOrigin: origin === 'any' })
  }

  draw({ get: verb('GET'), post: verb('POST'), put: verb('PUT'), patch: verb('PATCH'), del: verb('DELETE') })

  return lines
}

/** The line that a developer must write, for a message. */
export const lineFor = (method: string, path: string, action: string) => `${VERBS[method]}('${path}', '${action}')`

/** The complete file, for an app that does not have one. */
export function fileFor(method: string, path: string, action: string): string {
  return `  import { routes } from '@tsugo/core'\n\n  export default routes(({ ${VERBS[method]} }) => {\n    ${lineFor(method, path, action)}\n  })`
}
