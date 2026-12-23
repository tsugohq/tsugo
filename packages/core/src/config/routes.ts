import { TsugoError } from '@tsugo/core/errors'

/** In a namespace the name is shorter: admin/users/block is also users/block. The build checks the complete name. */
type Ends<Name> = Name | (Name extends `${string}/${infer End}` ? Ends<End> : never)

/** The names of the files in app/actions, for the editor. Before the first build, each text is accepted. */
export type ActionName = [keyof Tsugo.ActionFiles] extends [never] ? string : Ends<keyof Tsugo.ActionFiles>

export type RouteOptions = {
  /** Other sites can call the action from a browser, for example with a form. */
  origin?: 'any'
}

/** The address, the name of the file in app/actions, and the options. */
export type Verb = (path: string, action: ActionName, options?: RouteOptions) => void

/** "delete" cannot be the name of a variable in JavaScript, so it is "del". */
export type Verbs = Record<'get' | 'post' | 'put' | 'patch' | 'del', Verb>

type Standard = 'index' | 'show' | 'create' | 'update' | 'destroy'

/** Without "only", there are create, update and destroy, because index and show are usually pages. */
export type Choice<Name extends Standard> = { only?: Name[]; except?: Name[] }

export type Groups = {
  /** resources('orders') has POST /orders, PATCH /orders/:id and DELETE /orders/:id, in app/actions/orders/. */
  resources: (name: string, choice?: Choice<Standard>) => void

  /** One thing, without :id. resource('profile') has POST, PATCH and DELETE /profile, in app/actions/profile/. */
  resource: (name: string, choice?: Choice<Exclude<Standard, 'index'>>) => void

  /** Puts the name before the addresses and before the files: /admin and app/actions/admin/. */
  namespace: (name: string, draw: () => void) => void

  /** Puts a text only before the addresses: scope('/v1', () => { ... }). */
  scope: (path: string, draw: () => void) => void
}

export type RouteLine = { method: string; path: string; action: string; anyOrigin: boolean }

export const ROUTES = 'config/routes.ts'

const VERBS: Record<string, keyof Verbs> = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'del' }

/** The method, and true for an address that ends in /:id. */
const STANDARD: Record<Standard, [method: string, hasId: boolean]> = {
  index: ['GET', false],
  show: ['GET', true],
  create: ['POST', false],
  update: ['PATCH', true],
  destroy: ['DELETE', true],
}

const USUAL: Standard[] = ['create', 'update', 'destroy']

export const METHODS = Object.keys(VERBS)

/**
 * The method and the address of the actions, in config/routes.ts.
 * An action without a line is GET, at the address of its folder.
 *
 * @example
 * export default routes(({ post, resources, namespace }) => {
 *   post('/contact', 'contact')
 *
 *   resources('orders')
 *
 *   namespace('admin', () => {
 *     post('/users/:id/block', 'users/block')
 *   })
 * })
 */
export function routes(draw: (verbs: Verbs & Groups) => void): RouteLine[] {
  const lines: RouteLine[] = []

  // What the groups around a line put before it.
  let before = { path: '', action: '' }

  const verb = (method: string): Verb => (path, action, { origin } = {}) => {
    if (origin !== undefined && origin !== 'any') throw new TsugoError(`${ROUTES}: "origin" of ${path} can only be "any"`)

    const address = path === '/' && before.path ? before.path : before.path + path

    lines.push({ method, path: address, action: before.action + action, anyOrigin: origin === 'any' })
  }

  const inside = (path: string, action: string, draw: () => void) => {
    const outside = before

    before = { path: before.path + path, action: before.action + action }

    draw()

    before = outside
  }

  const standard = (name: string, all: Standard[], id: string, { only = USUAL, except = [] }: Choice<Standard> = {}) => {
    const wrong = [...only, ...except].find(action => !all.includes(action))

    if (wrong) throw new TsugoError(`${ROUTES}: "${name}" cannot have "${wrong}". It can have: ${all.join(', ')}`)

    for (const action of only.filter(action => !except.includes(action))) {
      const [method, hasId] = STANDARD[action]

      verb(method)(`/${name}${hasId ? id : ''}`, `${name}/${action}` as ActionName)
    }
  }

  draw({
    get: verb('GET'),
    post: verb('POST'),
    put: verb('PUT'),
    patch: verb('PATCH'),
    del: verb('DELETE'),

    resources: (name, choice) => standard(name, ['index', 'show', 'create', 'update', 'destroy'], '/:id', choice),
    resource: (name, choice) => standard(name, ['show', 'create', 'update', 'destroy'], '', choice),
    namespace: (name, draw) => inside(`/${name}`, `${name}/`, draw),
    scope: (path, draw) => inside(path, '', draw),
  })

  return lines
}

/** The line that a developer must write, for a message. */
export const lineFor = (method: string, path: string, action: string) => `${VERBS[method]}('${path}', '${action}')`

/** The complete file, for an app that does not have one. */
export function fileFor(method: string, path: string, action: string): string {
  return `  import { routes } from '@tsugo/core'\n\n  export default routes(({ ${VERBS[method]} }) => {\n    ${lineFor(method, path, action)}\n  })`
}
