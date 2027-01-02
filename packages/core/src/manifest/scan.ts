import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import type { MadePages } from '@tsugo/core/build/pages'
import { type Drawn, type Formats, isStandard, lineFor, type RedirectLine, type RouteLine, ROUTES } from '@tsugo/core/config/routes'
import { isDraft } from '@tsugo/core/content/top'
import { TsugoError } from '@tsugo/core/errors'
import { partsOf } from '@tsugo/core/manifest/parts'
import { goPath, manyInGo, readGo, readGoInitializer } from '@tsugo/core/manifest/go'
import { areaOf, comparePaths, isAddress, paramsOf, pathOf, shapeOf } from '@tsugo/core/manifest/path'
import { COMPONENT, hasUseClient, LIVE, withoutServer, withoutSuffix } from '@tsugo/core/manifest/suffix'
import type { PluginAction } from '@tsugo/core/plugin'
import type { Limit } from '@tsugo/core/runtime/rate_limit'
import { closest, didYouMean } from '@tsugo/core/suggest'

export type ViewEntry = {
  path: string
  file: string
  layouts: string[]
  params: string[]

  /** The files of app/hooks that protect it, from general to specific. */
  hooks: string[]

  /** The page is a .md or .mdx file of content/. */
  content?: true

  /** A folder of content/ without an index page. A plugin fills this page, and "file" is the folder. */
  isFolder?: true

  /** A plugin made the text, so there is no file of the app. "file" is its place in .tsugo/. */
  isMade?: true

  /** All the page is live: it is a .web.tsx file, or starts with 'use client'. */
  isLive?: boolean
}

export type ActionEntry = Pick<ViewEntry, 'path' | 'file' | 'params' | 'hooks'> & {
  /** The name of the file in config/routes.ts, for example orders/create. */
  name: string
  method: string

  /** No line of config/routes.ts names it, so it is GET at the address of its folder. */
  isDefault: boolean

  /** A page of another site can call it. */
  isOpen: boolean

  /** Only the app itself can call it. */
  isInternal?: true

  /** The formats of its parameters. With a different value, the answer is 404. */
  formats: Formats

  /** The largest body in bytes, if the route has its own. */
  maxBody?: number
  rateLimit?: Limit

  /** The export of the file, if it has many functions. Without it, the default one is the action. */
  part?: string

  /** The function of a .go file. */
  go?: string

  /** The plugin that brings it. "file" is then an absolute path. */
  plugin?: string
}

/** What the plugins need from the folders and the addresses of the app. */
type OfPlugins = { functions: string[]; tasks: string[]; pages?: string[]; actions?: Array<PluginAction & { plugin: string; file: string }> }

/** Where an action is. */
type Place = { file: string; part?: string; go?: string }

/** A function in the folder of a plugin, for example app/channels/orders.ts. Its "path" is /orders, as for its hooks. */
export type PluginEntry = Pick<ViewEntry, 'path' | 'file' | 'params' | 'hooks'> & { folder: string }

/** A function in the folder of a plugin that has no address, for example app/workers/email/welcome.ts. */
export type TaskEntry = { folder: string; name: string; file: string }

export type HookEntry = { area: string; file: string }

export type DepEntry = { name: string; file: string }

export type GoInitializerEntry = { file: string; go: string }

/** A page without an address of its own. */
export type OutageEntry = { status: number; file: string }

export type SpecialEntry = Pick<ViewEntry, 'file' | 'layouts'>

/** The only description of the app. All other parts read it, and do not read the folders. */
export type Manifest = {
  views: ViewEntry[]
  actions: ActionEntry[]
  ofPlugins: PluginEntry[]
  tasks: TaskEntry[]
  redirects: RedirectLine[]

  /** The first folders that are a subdomain, and not an address of the main site. */
  subdomains: string[]
  hooks: HookEntry[]
  deps: DepEntry[]

  /** The .ts files of config/initializers, in the order of their names. */
  initializers: string[]

  /** The .go files there, with their functions. The Go program runs them when it starts, before it answers. */
  goInitializers: GoInitializerEntry[]

  /** config/errors.ts, which gets the errors of the server. */
  errors?: string
  notFound: SpecialEntry | null

  /** The page for an error 500. */
  failed: SpecialEntry | null

  /** The page for a request that the app refuses with 406. */
  refused: SpecialEntry | null

  /** The pages that a proxy shows when the server does not answer. They have no layout. */
  outages: OutageEntry[]
  offline: SpecialEntry | null
}

const VIEWS = 'app/views'
const CONTENT = 'content'
const ACTIONS = 'app/actions'
const HOOKS = 'app/hooks'
const DEPS = 'app/deps'
const INITIALIZERS = 'config/initializers'
const ERRORS = 'config/errors.ts'

/** Names that the context already has. */
const RESERVED = new Set(['request', 'ip', 'requestId', 'route', 'params', 'query', 'settings', 'session', 'flash', 'cookies', 'url', 'fullUrl', 'http', 'content', 'page', 'errors', 'input', 'response', 'rate_limit'])

/** They can only be in the first folder. */
const PAGES = ['_404.tsx', '_406.tsx', '_500.tsx', '_502.tsx', '_504.tsx', '_offline.tsx']

const NEED_SERVER = ['_406.tsx', '_500.tsx', '_502.tsx', '_504.tsx']

const OUTAGES = [502, 504]

export function scan(root: string, output: 'static' | 'server', { redirects, subdomains, ...lines }: Drawn = { actions: [], redirects: [], subdomains: [], reads: [] }, folders: OfPlugins = { functions: [], tasks: [] }, hasDrafts = false, made: MadePages = new Map()): Manifest {
  if (output === 'static') refuseServerFolders(root, [ACTIONS, HOOKS, ...[...folders.functions, ...folders.tasks].map(folder => `app/${folder}`)])

  const hooks = hooksIn(root)
  const files = filesIn(join(root, VIEWS)).filter(file => file.endsWith('.tsx') && !COMPONENT.test(file))
  const known = knownOf(files)

  refuseUnknownSpecials(files)

  const views: ViewEntry[] = files
    .filter(file => !file.split('/').some(part => part.startsWith('_')))
    .map((file): ViewEntry => {
      const path = pathOf(file)

      return { path, file: `${VIEWS}/${file}`, layouts: layoutsOf(file, known), params: paramsOf(path), hooks: hooksOf(path, hooks), isLive: LIVE.test(file) || hasUseClient(readFileSync(join(root, VIEWS, file), 'utf8')) }
    })
    .concat(contentIn(root, known, hooks, hasDrafts))

  views.push(...madeViews(made, views, known, hooks))

  const own = actionsIn(root, hooks, lines)
  const taken = [...own, ...[...views, ...redirects].map(({ path }) => ({ method: 'GET', path }))]
  const actions = [...own, ...pluginActions(folders.actions ?? [], taken, hooks)].sort((a, b) => comparePaths(a.path, b.path))
  const tasks = folders.tasks.flatMap(folder => tasksIn(root, folder))
  const ofPlugins = folders.functions.flatMap(folder => functionsIn(root, folder, hooks))

  views.push(...folderViews(folders.pages ?? [], [...views, ...actions.filter(({ method }) => method === 'GET'), ...redirects], known, hooks, views))
  views.sort((a, b) => comparePaths(a.path, b.path))

  if (!views.length && !actions.length) throw new TsugoError(`There is no page in ${VIEWS}. Create ${VIEWS}/index.tsx.`)

  refuseConflicts(views)
  refuseConflicts([...actions, ...redirects.map(line => ({ ...line, method: 'GET', file: `${ROUTES} (redirect)` }))].map(({ method, path, ...place }) => ({ path: `${method} ${path}`, file: placeOf(place) })))
  checkRedirects(redirects, views)
  refuseEmptySubdomains(subdomains, [...views, ...actions, ...redirects])
  refuseTwoReads(views, actions)
  refuseUselessHooks(hooks, [...views, ...actions, ...ofPlugins])

  const first = folders.actions?.[0]

  if (output === 'static' && first) throw new TsugoError(`The plugin "${first.plugin}" needs a server, but the output is "static"`)

  const useless = output === 'static' && NEED_SERVER.find(name => known.has(name))

  if (useless) throw new TsugoError(`${VIEWS}/${known.get(useless)} needs a server, but the output is "static"`)

  const hasErrors = existsSync(join(root, ERRORS))

  if (output === 'static' && hasErrors) throw new TsugoError(`${ERRORS} needs a server, but the output is "static"`)

  const { initializers, goInitializers } = initializersIn(root)

  if (output === 'static' && goInitializers[0]) throw new TsugoError(`${goInitializers[0].file} needs a server, but the output is "static"`)

  const special = (file: string) => (known.has(file) ? { file: `${VIEWS}/${known.get(file)}`, layouts: layoutsOf(file, known) } : null)

  const outages = OUTAGES.flatMap(status => (known.has(`_${status}.tsx`) ? { status, file: `${VIEWS}/${known.get(`_${status}.tsx`)}` } : []))

  return { views, actions, ofPlugins, tasks, redirects, subdomains, hooks, deps: depsIn(root), initializers, goInitializers, ...(hasErrors && { errors: ERRORS }), notFound: special('_404.tsx'), failed: special('_500.tsx'), refused: special('_406.tsx'), outages, offline: special('_offline.tsx') }
}

/** The lines of config/routes.ts, and then a GET for each file that no line names. */
function actionsIn(root: string, hooks: HookEntry[], drawn: Pick<Drawn, 'actions' | 'reads'>): ActionEntry[] {
  const { files, resources } = actionFiles(root)

  // A file with many functions says which routes of resources() it has.
  const isThere = ({ action, isUsual }: RouteLine) => !isUsual || !resources.has(action.slice(0, action.lastIndexOf('/'))) || files.has(action)
  const lines = [...drawn.actions.filter(isThere), ...drawn.reads.filter(line => resources.has(line.action.slice(0, line.action.lastIndexOf('/'))) && isThere(line))]

  const named = new Set(lines.map(({ action }) => action))

  const entryOf = (name: string, { file, part, go }: Place, { method, path, anyOrigin, isInternal, formats, maxBody, rateLimit }: Omit<RouteLine, 'action'>, isDefault: boolean): ActionEntry => {
    const entry = { name, method, path, file, ...(part && { part }), params: paramsOf(path), hooks: hooksOf(path, hooks), isDefault, isOpen: anyOrigin || (method === 'GET' && !isDefault), ...(isInternal && { isInternal }), formats, ...(maxBody && { maxBody }), ...(rateLimit && { rateLimit }) }

    return file.endsWith('.go') ? { ...entry, go: readGo(file, readFileSync(join(root, file), 'utf8'), go) } : entry
  }

  const written = lines.map(({ action, ...line }) => {
    const file = files.get(action)

    checkAddress(line.path)

    if (!file) {
      const near = didYouMean(closest(action, files.keys()).map(name => `"${name}"`))

      throw new TsugoError(`${ROUTES}: there is no ${ACTIONS}/${action}.ts and no ${ACTIONS}/${action}.go${near || `. The actions are: ${[...files.keys()].join(', ') || 'none'}`}`)
    }

    return entryOf(action, file, line, false)
  })

  const others = [...files].filter(([name]) => !named.has(name)).map(([name, place]) => {
    const { file, part, go } = place

    // The name of a function says nothing about its method, and GET would let a link delete something.
    if (part) throw new TsugoError(withoutLine(name, file, go ?? part))

    const short = file.slice(ACTIONS.length + 1)
    const path = pathOf(file.endsWith('.go') ? goPath(short) : short, ACTIONS)

    return entryOf(name, place, { method: 'GET', path, anyOrigin: false, formats: {} }, true)
  })

  return [...written, ...others].sort((a, b) => comparePaths(a.path, b.path))
}

/** The actions of the plugins. What the app has at the same address comes first. */
function pluginActions(actions: NonNullable<OfPlugins['actions']>, taken: Array<{ method: string; path: string }>, hooks: HookEntry[]): ActionEntry[] {
  const keyOf = ({ method, path }: { method: string; path: string }) => `${method} ${shapeOf(path)}`
  const seen = new Set(taken.map(keyOf))

  return actions.filter(action => !seen.has(keyOf(action))).map(({ plugin, file, name, method, path, origin }) => {
    if (!isAddress(path)) throw new TsugoError(`The plugin "${plugin}" has the address "${path}", which is not valid. Write it as in this example: /orders/:id`)

    return { name: `${plugin}/${name}`, method, path, file, part: name, plugin, params: paramsOf(path), hooks: hooksOf(path, hooks), isDefault: false, isOpen: origin === 'any', formats: {} }
  })
}

function functionsIn(root: string, folder: string, hooks: HookEntry[]): PluginEntry[] {
  const name = `app/${folder}`

  const entries = codeIn(root, name).map(short => {
    const path = pathOf(short, name)

    return { folder, path, file: `${name}/${short}`, params: paramsOf(path), hooks: hooksOf(path, hooks) }
  })

  refuseConflicts(entries)

  return entries.sort((a, b) => comparePaths(a.path, b.path))
}

function tasksIn(root: string, folder: string): TaskEntry[] {
  const name = `app/${folder}`

  const entries = codeIn(root, name, true).map(short => {
    const path = pathOf(short, name)

    if (path === '/' || paramsOf(path).length) throw new TsugoError(`${name}/${short}: the path of the file is a name here, for example ${name}/email/welcome.ts`)

    return { folder, path, name: path.slice(1), file: `${name}/${short}` }
  })

  refuseConflicts(entries)

  return entries.map(({ folder, name, file }) => ({ folder, name, file }))
}

function checkAddress(path: string) {
  if (!isAddress(path)) throw new TsugoError(`${ROUTES}: "${path}" is not a valid address. Write it as in this example: /orders/:id`)
}

function checkRedirects(redirects: RedirectLine[], views: ViewEntry[]) {
  for (const { path, to } of redirects) {
    checkAddress(path)

    if (!/^\/(?!\/)/.test(to) && !/^https?:\/\/[^/]/.test(to)) throw new TsugoError(`${ROUTES}: the redirect of ${path} goes to "${to}". It must start with "/" or "https://".`)

    const missing = [...to.matchAll(/[:*]([A-Za-z]\w*)/g)].find(([, name]) => !paramsOf(path).includes(name!))

    if (missing) throw new TsugoError(`${ROUTES}: the redirect of ${path} goes to "${to}", but ${path} has no "${missing[1]}"`)

    const view = views.find(view => shapeOf(view.path) === shapeOf(path))

    if (view) throw new TsugoError(`${view.file} and a redirect in ${ROUTES} both answer GET ${path}`)
  }
}

/** A name with an error would leave the folder open on the main site. */
function refuseEmptySubdomains(subdomains: string[], routes: Array<{ path: string }>) {
  const empty = subdomains.find(name => !routes.some(({ path }) => areaOf(path, [name])))

  if (empty) throw new TsugoError(`${ROUTES} has the subdomain "${empty}", but there is nothing in ${VIEWS}/${empty} or ${ACTIONS}/${empty}`)
}

/** For a message: app/actions/orders.ts (create). */
export const placeOf = ({ file, part, plugin }: { file: string; part?: string; plugin?: string }) => (plugin ? `the plugin "${plugin}" (${part})` : part ? `${file} (${part})` : file)

function withoutLine(name: string, file: string, part: string): string {
  const resource = name.slice(0, name.lastIndexOf('/'))
  const line = isStandard(name.slice(resource.length + 1)) ? `resources('${resource}')` : lineFor('POST', `/${resource}/:id/${name.slice(resource.length + 1)}`, name)
  const help = file.endsWith('.go') ? '' : ' If the file is only one action, use "export default".'

  return `${file} has the function "${part}", but no line in ${ROUTES} names it. Write one, for example: ${line}\n\nIf "${part}" is not an action, move it to app/lib or app/models.${help}`
}

/**
 * The actions by their name. orders/create is the file orders/create.ts, or the function create of orders.ts.
 * "resources" has the names of the files with many functions.
 */
function actionFiles(root: string): { files: Map<string, Place>; resources: Set<string> } {
  const files = new Map<string, Place>()
  const resources = new Set<string>()

  const add = (name: string, place: Place) => {
    const other = files.get(name)

    if (other) throw new TsugoError(`Two files are the action ${name}:\n  ${placeOf(other)}\n  ${placeOf(place)}`)

    files.set(name, place)
  }

  for (const short of codeIn(root, ACTIONS)) {
    const name = short.replace(/\.(tsx?|go)$/, '')
    const file = `${ACTIONS}/${short}`
    const source = readFileSync(join(root, file), 'utf8')

    if (file.endsWith('.go')) {
      const folder = name.slice(0, name.lastIndexOf('/'))
      const many = manyInGo(short, source)

      for (const go of many) add(`${folder}/${go[0]!.toLowerCase()}${go.slice(1)}`, { file, part: go, go })

      if (many.length) resources.add(folder)
      else add(name, { file })

      continue
    }

    const many = partsOf(file, source)

    for (const part of many) add(`${name}/${part}`, { file, part })

    if (many.length) resources.add(name)
    else add(name, { file })
  }

  return { files, resources }
}

/** app/hooks/index.ts is for the complete app, and app/hooks/account.ts for /account and all below it. */
function hooksIn(root: string): HookEntry[] {
  const hooks = codeIn(root, HOOKS).map(file => ({ area: pathOf(file, HOOKS), file: `${HOOKS}/${file}` }))

  refuseConflicts(hooks.map(({ area, file }) => ({ path: area, file })))

  return hooks.sort((a, b) => a.area.split('/').length - b.area.split('/').length || a.area.length - b.area.length)
}

export function hooksOf(path: string, hooks: HookEntry[]): string[] {
  const shape = shapeOf(path)

  return hooks
    .filter(({ area }) => area === '/' || shape === shapeOf(area) || shape.startsWith(`${shapeOf(area)}/`))
    .map(({ file }) => file)
}

function depsIn(root: string): DepEntry[] {
  return codeIn(root, DEPS).map(file => {
    const name = file.replace(/\.ts$/, '')

    if (!/^[A-Za-z]\w*$/.test(name)) throw new TsugoError(`${DEPS}/${file}: the file name is the name of the dep, so it can have only letters, numbers and "_"`)

    if (RESERVED.has(name)) throw new TsugoError(`${DEPS}/${file}: the name "${name}" is already in use by tsugo`)

    return { name, file: `${DEPS}/${file}` }
  })
}

function initializersIn(root: string): Pick<Manifest, 'initializers' | 'goInitializers'> {
  const files = codeIn(root, INITIALIZERS).map(file => `${INITIALIZERS}/${file}`)

  return {
    initializers: files.filter(file => !file.endsWith('.go')),
    goInitializers: files.filter(file => file.endsWith('.go')).map(file => ({ file, go: readGoInitializer(file, readFileSync(join(root, file), 'utf8')) })),
  }
}

/** The code files of a folder. Tests can be next to them. With "hasJsx", a file can be a .tsx. */
function codeIn(root: string, folder: string, hasJsx = false): string[] {
  const files = filesIn(join(root, folder)).filter(file => /\.(tsx?|go)$/.test(file) && !/\.(test|spec)\.tsx?$|_test\.go$/.test(file))
  const hasGo = folder === ACTIONS || folder === INITIALIZERS
  const wrong = files.find(file => folder !== ACTIONS && !(hasGo && file.endsWith('.go')) && !file.endsWith('.ts') && !(hasJsx && file.endsWith('.tsx')))

  if (wrong) throw new TsugoError(`${folder}/${wrong} must be a .ts file`)

  const hidden = files.find(file => file.split('/').some(part => part.startsWith('_')))

  if (hidden) throw new TsugoError(`${folder}/${hidden}: a name here cannot start with "_". Put other code in a different folder, for example app/lib.`)

  return files
}

/** A content page uses the layouts of app/views that have the same address. */
/** A draft is only in "tsugo dev", so nothing that the build makes can have its address. */
function contentIn(root: string, known: Map<string, string>, hooks: HookEntry[], hasDrafts: boolean): ViewEntry[] {
  return filesIn(join(root, CONTENT))
    .filter(file => /\.mdx?$/.test(file))
    .filter(file => hasDrafts || !isDraft(`${CONTENT}/${file}`, readFileSync(join(root, CONTENT, file), 'utf8')))
    .map(file => {
      const path = pathOf(file, CONTENT)

      if (paramsOf(path).length) throw new TsugoError(`${CONTENT}/${file}: a content page cannot have a parameter`)

      return { path, file: `${CONTENT}/${file}`, layouts: layoutsOf(`${path.slice(1)}/index`, known), params: [], hooks: hooksOf(path, hooks), content: true }
    })
}

/** The pages of the plugins. A page of the app with the same address comes first. */
function madeViews(made: MadePages, own: ViewEntry[], known: Map<string, string>, hooks: HookEntry[]): ViewEntry[] {
  const taken = new Set(own.map(({ path }) => shapeOf(path)))

  return [...made]
    .filter(([, { path }]) => !taken.has(shapeOf(path)))
    .map(([file, { path }]) => ({ path, file, layouts: layoutsOf(`${path.slice(1)}/index`, known), params: [], hooks: hooksOf(path, hooks), content: true, isMade: true }))
}

/** One page for each folder below these addresses that has content, and no other answer. */
function folderViews(roots: string[], taken: Array<{ path: string }>, known: Map<string, string>, hooks: HookEntry[], views: ViewEntry[]): ViewEntry[] {
  const seen = new Set(taken.map(({ path }) => shapeOf(path)))

  const folders = views.filter(({ content }) => content).flatMap(({ path }) => {
    const parts = path.split('/').slice(1, -1)

    return parts.map((_, i) => `/${parts.slice(0, i + 1).join('/')}`)
  })

  return [...new Set(folders)]
    .filter(path => !seen.has(shapeOf(path)) && roots.some(root => root === '/' || path === root || path.startsWith(`${root}/`)))
    .map(path => ({ path, file: `${CONTENT}${path}/`, layouts: layoutsOf(`${path.slice(1)}/index`, known), params: [], hooks: hooksOf(path, hooks), content: true, isFolder: true }))
}

/** The views by their name without ".server" or ".web". */
function knownOf(files: string[]): Map<string, string> {
  const known = new Map<string, string>()

  for (const file of files) {
    const name = withoutSuffix(file)
    const other = known.get(name)

    if (other) {
      const help = [other, file].some(name => LIVE.test(name)) ? '\n\nA .web.tsx file is a page. Put a component that a page imports outside app/views, for example in app/components.' : ''

      throw new TsugoError(`Two files are the same view. Keep one of them:\n  ${VIEWS}/${other}\n  ${VIEWS}/${file}${help}`)
    }

    known.set(name, file)
  }

  return known
}

/** The layouts of a file, from the root folder to its own folder. */
function layoutsOf(file: string, known: Map<string, string>): string[] {
  const folders = file.split('/').slice(0, -1)
  const candidates = ['_layout.tsx', ...folders.map((_, i) => `${folders.slice(0, i + 1).join('/')}/_layout.tsx`)]

  return candidates.filter(name => known.has(name)).map(name => `${VIEWS}/${known.get(name)}`)
}

function filesIn(folder: string): string[] {
  if (!existsSync(folder)) return []

  return readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile())
    .map(entry => join(entry.parentPath, entry.name).slice(folder.length + 1).replaceAll('\\', '/'))
    .sort()
}

function refuseConflicts(entries: Array<{ path: string; file: string }>) {
  const seen = new Map<string, { file: string }>()

  for (const view of entries) {
    const shape = shapeOf(view.path)
    const other = seen.get(shape)

    if (other) throw new TsugoError(`Two files have the address ${view.path}:\n  ${other.file}\n  ${view.file}`)

    seen.set(shape, view)
  }
}

function refuseTwoReads(views: ViewEntry[], actions: ActionEntry[]) {
  for (const { path, file, part, name, isDefault } of actions.filter(({ method }) => method === 'GET')) {
    const view = views.find(view => shapeOf(view.path) === shapeOf(path))
    const help = isDefault ? `. The action is GET because no line in ${ROUTES} names it. For POST, write: ${lineFor('POST', path, name)}` : ''

    if (view) throw new TsugoError(`${view.file} and ${placeOf({ file, part })} both answer GET ${path}${help}`)
  }
}

/** A hook file for a wrong address protects nothing, and nobody would see it. */
function refuseUselessHooks(hooks: HookEntry[], routes: Array<{ hooks: string[] }>) {
  for (const { file, area } of hooks) {
    if (!routes.some(route => route.hooks.includes(file))) {
      throw new TsugoError(`${file} protects ${area}, but the app has no page and no action there`)
    }
  }
}

/** A page such as _404.tsx in a subfolder would be ignored without a message, so the build stops. */
function refuseUnknownSpecials(files: string[]) {
  for (const file of files) {
    const name = withoutServer(file.split('/').at(-1)!)

    if (PAGES.includes(name) && file.includes('/')) {
      throw new TsugoError(`${VIEWS}/${file}: ${name} can only be in ${VIEWS}`)
    }

    if (name.startsWith('_') && name !== '_layout.tsx' && !PAGES.includes(name)) {
      throw new TsugoError(`${VIEWS}/${file}: only _layout.tsx, ${PAGES.slice(0, -1).join(', ')} and _offline.tsx can start with "_". Put other files outside ${VIEWS}.`)
    }
  }
}

/** Static files have no server, so an action or a hook would never run. */
function refuseServerFolders(root: string, folders: string[]) {
  for (const folder of folders) {
    const [first] = codeIn(root, folder)

    if (first) throw new TsugoError(`${folder}/${first} needs a server, but the output is "static"`)
  }
}
