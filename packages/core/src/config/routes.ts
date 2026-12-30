import { requireSize, type Size } from '@tsugo/core/config/size'
import { TsugoError } from '@tsugo/core/errors'
import { paramsOf } from '@tsugo/core/manifest/path'
import { type Limit, type RateLimitOptions, requireLimit } from '@tsugo/core/runtime/rate_limit'

/** In a namespace the name is shorter: admin/users/block is also users/block. The build checks the complete name. */
type Ends<Name> = Name | (Name extends `${string}/${infer End}` ? Ends<End> : never)

/** The names of the actions, for the editor: orders/create is app/actions/orders/create.ts, or the function create of app/actions/orders.ts. Before the first build, each text is accepted. */
export type ActionName = [keyof Tsugo.ActionFiles] extends [never] ? string : Ends<keyof Tsugo.ActionFiles>

/** The parameters must have this format, or the answer is 404: { id: 'uuid' } or { month: /\d{4}-\d{2}/ }. */
export type Constraints = Record<string, RegExp | 'uuid' | 'number'>

export type RouteOptions = {
  constraints?: Constraints

  /**
   * 'any': other sites can call the action from a browser, for example with a form.
   * 'app': only the app can call it, with `http` in an action, a page or a worker. For all the others, also an island, the answer is 404.
   */
  origin?: 'any' | 'app'

  /** The largest body that this action accepts, in place of the one in tsugo.config.ts: '200mb'. */
  maxBody?: Size

  /** How many times one person can call this action: { to: 10, within: '3m' }. The next request gets the status 429. A "before" hook can change it with rate_limit.set(). */
  rate_limit?: RateLimitOptions
}

export type RedirectOptions = {
  constraints?: Constraints

  /** The default is 301: the browser keeps the new address. */
  status?: 301 | 302 | 307 | 308
}

/** The address, the name of the file in app/actions, and the options. */
export type Verb = (path: string, action: ActionName, options?: RouteOptions) => void

/** "delete" cannot be the name of a variable in JavaScript, so it is "destroy", as in resources(). */
export type Verbs = Record<'get' | 'post' | 'put' | 'patch' | 'destroy', Verb>

type Standard = 'index' | 'show' | 'create' | 'update' | 'destroy'

/** Without "only", app/actions/orders.ts has a route for each of these functions that it exports. A folder has create, update and destroy, because index and show are usually pages. */
export type Choice<Name extends Standard> = { only?: Name[]; except?: Name[]; constraints?: Constraints }

export type Groups = {
  /** resources('orders') has GET and POST /orders, and GET, PATCH and DELETE /orders/:id. The functions are in app/actions/orders.ts, or each one in a file of app/actions/orders/. */
  resources: (name: string, choice?: Choice<Standard>) => void

  /** One thing, without :id. resource('profile') has GET, POST, PATCH and DELETE /profile, in app/actions/profile.ts or app/actions/profile/. */
  resource: (name: string, choice?: Choice<Exclude<Standard, 'index'>>) => void

  /** Puts the name before the addresses and before the files: /admin and app/actions/admin/. */
  namespace: (name: string, draw: () => void) => void

  /** Puts a text only before the addresses: scope('/v1', () => { ... }). */
  scope: ((path: string, draw: () => void) => void) & ((path: string, options: { constraints: Constraints }, draw: () => void) => void)

  /** Sends the browser to a different address, with the same query: redirect('/posts/:id', '/blog/:id'). */
  redirect: (path: string, to: string, options?: RedirectOptions) => void

  /** admin.example.com shows app/views/admin/ and app/actions/admin/, and example.com/admin is a 404. */
  subdomain: (name: string, draw?: () => void) => void
}

/** The source and the flags of a RegExp for each parameter, because the build writes them as JSON. */
export type Formats = Record<string, [source: string, flags: string]>

export type RouteLine = {
  method: string
  path: string
  action: string
  anyOrigin: boolean

  /** Only the app itself can call it. */
  isInternal?: true
  formats: Formats

  /** Bytes. */
  maxBody?: number
  rateLimit?: Limit

  /** resources() made it without "only", so a file with many functions can be without this one. */
  isUsual?: true
}

export type RedirectLine = { path: string; to: string; status: number; formats: Formats }

/** All that config/routes.ts says. */
export type Drawn = {
  actions: RouteLine[]
  redirects: RedirectLine[]
  subdomains: string[]

  /** index and show of resources() without "only". They are only for a file with many functions. */
  reads: RouteLine[]
}

const READY: Record<string, [source: string, flags: string]> = {
  uuid: ['[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}', 'i'],
  number: ['\\d+', ''],
}

export const ROUTES = 'config/routes.ts'

const VERBS: Record<string, keyof Verbs> = { GET: 'get', POST: 'post', PUT: 'put', PATCH: 'patch', DELETE: 'destroy' }

/** The method, and true for an address that ends in /:id. */
const STANDARD: Record<Standard, [method: string, hasId: boolean]> = {
  index: ['GET', false],
  show: ['GET', true],
  create: ['POST', false],
  update: ['PATCH', true],
  destroy: ['DELETE', true],
}

/** Version 0.7.2 has "destroy" in place of "del". */
const OLD = {
  del: (path: string, action: string) => {
    throw new TsugoError(`${ROUTES}: "del" is now "destroy". Write: ${lineFor('DELETE', path, action)}`)
  },
}

export const isStandard = (name: string) => name in STANDARD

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
export function routes(draw: (verbs: Verbs & Groups) => void): Drawn {
  const actions: RouteLine[] = []
  const reads: RouteLine[] = []
  const redirects: RedirectLine[] = []
  const subdomains: string[] = []

  // What the groups around a line put before it.
  let before = { path: '', action: '', formats: {} as Formats }

  const addressOf = (path: string) => (path === '/' && before.path ? before.path : before.path + path)

  /** A group can have a format for a parameter that only some of its lines have. */
  const formatsFor = (address: string, own: Constraints = {}): Formats => {
    const names = paramsOf(address)
    const wrong = Object.keys(own).find(name => !names.includes(name))

    if (wrong) throw new TsugoError(`${ROUTES}: "constraints" has "${wrong}", but ${address} has no :${wrong}`)

    return Object.fromEntries(Object.entries({ ...before.formats, ...formatsOf(own) }).filter(([name]) => names.includes(name)))
  }

  const verbIn = (list: RouteLine[], method: string, isUsual?: true): Verb => (path, action, { origin, constraints, maxBody, rate_limit } = {}) => {
    const address = addressOf(path)

    if (origin !== undefined && origin !== 'any' && origin !== 'app') throw new TsugoError(`${ROUTES}: "origin" of ${path} can only be "any" or "app"`)

    // The requests of the app to itself have no limit, so the option would do nothing.
    const useless = origin === 'app' && Object.entries({ maxBody, rate_limit }).find(([, value]) => value !== undefined)?.[0]

    if (useless) throw new TsugoError(`${ROUTES}: ${path} has the origin "app", so "${useless}" does nothing. Remove it.`)

    list.push({
      method,
      path: address,
      action: before.action + action,
      anyOrigin: origin === 'any',
      ...(origin === 'app' && { isInternal: true }),
      formats: formatsFor(address, constraints),
      ...(maxBody !== undefined && { maxBody: requireSize(maxBody, `${ROUTES}: "maxBody" of ${path}`) }),
      ...(rate_limit !== undefined && { rateLimit: requireLimit(rate_limit, `${ROUTES}: "rate_limit" of ${path}`) }),
      ...(isUsual && { isUsual }),
    })
  }

  const verb = (method: string) => verbIn(actions, method)

  const inside = (path: string, action: string, constraints: Constraints, draw: () => void) => {
    const outside = before
    const counts = [actions.length, redirects.length]

    before = { path: before.path + path, action: before.action + action, formats: { ...before.formats, ...formatsOf(constraints) } }

    draw()

    before = outside

    const added = [...actions.slice(counts[0]), ...redirects.slice(counts[1])]
    const wrong = Object.keys(constraints).find(name => !added.some(({ formats }) => name in formats))

    if (wrong) throw new TsugoError(`${ROUTES}: "constraints" has "${wrong}", but no line in the group has :${wrong}`)
  }

  const standard = (name: string, all: Standard[], id: string, { only, except = [], constraints = {} }: Choice<Standard> = {}) => {
    const wrong = [...(only ?? []), ...except].find(action => !all.includes(action))

    if (wrong) throw new TsugoError(`${ROUTES}: "${name}" cannot have "${wrong}". It can have: ${all.join(', ')}`)

    inside('', '', constraints, () => {
      for (const action of (only ?? all).filter(action => !except.includes(action))) {
        const [method, hasId] = STANDARD[action]
        const list = only || USUAL.includes(action) ? actions : reads

        verbIn(list, method, only ? undefined : true)(`/${name}${hasId ? id : ''}`, `${name}/${action}` as ActionName)
      }
    })
  }

  draw({
    get: verb('GET'),
    post: verb('POST'),
    put: verb('PUT'),
    patch: verb('PATCH'),
    destroy: verb('DELETE'),
    ...OLD,

    resources: (name, choice) => standard(name, ['index', 'show', 'create', 'update', 'destroy'], '/:id', choice),
    resource: (name, choice) => standard(name, ['show', 'create', 'update', 'destroy'], '', choice),
    namespace: (name, draw) => inside(`/${name}`, `${name}/`, {}, draw),

    scope: (path: string, options: { constraints: Constraints } | (() => void), draw?: () => void) => {
      if (typeof options === 'function') return inside(path, '', {}, options)

      inside(path, '', options.constraints, draw!)
    },

    redirect: (path, to, { status = 301, constraints } = {}) => {
      const address = addressOf(path)

      redirects.push({ path: address, to, status, formats: formatsFor(address, constraints) })
    },

    subdomain: (name, draw = () => {}) => {
      if (before.path || before.action) throw new TsugoError(`${ROUTES}: subdomain("${name}") cannot be in a different group`)

      if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(name) || name === 'www') throw new TsugoError(`${ROUTES}: "${name}" is not a valid name for a subdomain`)

      if (!subdomains.includes(name)) subdomains.push(name)

      inside(`/${name}`, `${name}/`, {}, draw)
    },
  })

  return { actions, redirects, subdomains, reads }
}

function formatsOf(constraints: Constraints): Formats {
  return Object.fromEntries(Object.entries(constraints).map(([name, value]) => {
    // With "g" or "y" a RegExp remembers its last place, and with "m" one correct line is enough.
    const format = value instanceof RegExp ? [value.source, value.flags.replaceAll(/[gym]/g, '')] as [string, string] : READY[value]

    if (!format) throw new TsugoError(`${ROUTES}: the constraint of "${name}" must be a RegExp, 'uuid' or 'number'`)

    return [name, format]
  }))
}

/** The line that a developer must write, for a message. */
export const lineFor = (method: string, path: string, action: string) => `${VERBS[method]}('${path}', '${action}')`

/** The complete file, for an app that does not have one. */
export function fileFor(method: string, path: string, action: string): string {
  return `  import { routes } from '@tsugo/core'\n\n  export default routes(({ ${VERBS[method]} }) => {\n    ${lineFor(method, path, action)}\n  })`
}
