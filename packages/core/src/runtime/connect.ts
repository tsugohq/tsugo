import { goAction } from '@tsugo/core/bridge/action'
import type { GoRoute, GoSend } from '@tsugo/core/bridge/types'
import type { ContentModule } from '@tsugo/core/content/compile'
import { contentView, describe } from '@tsugo/core/content/page'
import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import { shapeOf } from '@tsugo/core/manifest/path'
import type { ActionEntry, Manifest, SpecialEntry, ViewEntry } from '@tsugo/core/manifest/scan'
import type { Plugin } from '@tsugo/core/plugin'
import * as defaultOffline from '@tsugo/core/pwa/offline_page'
import type { Dep } from '@tsugo/core/runtime/deps'
import { defaultLayout } from '@tsugo/core/runtime/document'
import { type HookSet, joinHooks } from '@tsugo/core/runtime/hooks'
import type { Schema } from '@tsugo/core/runtime/input'
import * as defaultNotFound from '@tsugo/core/runtime/not_found'
import type { ActionRoute, LayoutModule, Load, Loader, Routes, ViewModule } from '@tsugo/core/runtime/types'

export type Modules = Record<string, object>

type PluginParts = Pick<Plugin, 'layouts' | 'components'>

/** The actions of the Go program, and the function that calls it. */
export type Go = { routes: GoRoute[]; send: GoSend }

const HOOKS = ['before', 'after', 'around'] as const

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']

/** Finds the module of each file that the manifest and the plugins name, and checks what it exports. */
export function connect(modules: Modules, manifest: Manifest, plugins: PluginParts[], lang: string, go?: Go): Routes {
  const layoutsOf = (files: string[]) => (files.length ? files.map(file => layoutOf(modules, file)) : [defaultLayout(lang)])
  const hooksOf = (files: string[], own: object = {}) => joinHooks([...files.map(file => hooksIn(modules, file)), own])

  const pages = new Map<string, ContentPage>()

  for (const { path, file } of manifest.views.filter(({ content }) => content)) {
    pages.set(file, describe(path, file, modules[file] as ContentModule))
  }

  const special = (entry: SpecialEntry | null, view: ViewModule) => ({
    view: entry ? viewOf(modules, entry.file) : view,
    layouts: layoutsOf(entry?.layouts ?? []),
  })

  const components = Object.assign({}, ...plugins.flatMap(plugin => plugin.components ?? []).map(file => modules[file]))

  const views = manifest.views.map(entry => {
    const layouts = layoutsOf(entry.layouts)
    const page = pages.get(entry.file)

    if (!page) {
      const view = viewOf(modules, entry.file)

      return { path: entry.path, layouts, view, hooks: hooksOf(entry.hooks, view) }
    }

    return {
      path: entry.path,
      page,
      hooks: hooksOf(entry.hooks),
      view: contentView(modules[entry.file] as ContentModule, page, components, !layoutsFor(plugins, entry).some(({ ownsTitle }) => ownsTitle)),
      layouts: [...layouts, ...pluginLayouts(modules, plugins, entry)],
    }
  })

  const actions = manifest.actions.flatMap(entry => (entry.go ? goActionsOf(entry, hooksOf(entry.hooks), go!) : actionsOf(modules, entry, hooksOf)))

  refuseTwoReads(manifest.views, actions)

  return {
    views,
    actions,
    deps: Object.fromEntries(manifest.deps.map(({ name, file }) => [name, depOf(modules, file)])),
    content: [...pages.values()].sort(compareContent),
    notFound: special(manifest.notFound, defaultNotFound),
    offline: special(manifest.offline, defaultOffline),
  }
}

function refuseTwoReads(views: ViewEntry[], actions: ActionRoute[]) {
  for (const { path } of actions.filter(({ method }) => method === 'GET')) {
    const view = views.find(view => shapeOf(view.path) === shapeOf(path))

    if (view) throw new TsugoError(`${view.file} and an action both answer GET ${path}`)
  }
}

/** Folder by folder, and by "order" in each folder. */
function compareContent(a: ContentPage, b: ContentPage) {
  const folders = folderOf(a).localeCompare(folderOf(b))

  if (folders) return folders

  return a.order === b.order ? a.path.localeCompare(b.path) : (a.order ?? Infinity) - (b.order ?? Infinity)
}

const folderOf = ({ path }: ContentPage) => path.slice(0, path.lastIndexOf('/'))

function layoutsFor(plugins: PluginParts[], { path }: ViewEntry) {
  return plugins.flatMap(plugin => plugin.layouts ?? []).filter(layout => layout.path === '/' || path === layout.path || path.startsWith(`${layout.path}/`))
}

function pluginLayouts(modules: Modules, plugins: PluginParts[], entry: ViewEntry): LayoutModule[] {
  return layoutsFor(plugins, entry).map(({ file, options = {} }) => {
    const module = layoutOf(modules, file)

    return { ...module, load: (ctx: Load) => module.load?.({ ...ctx, options }) }
  })
}

function viewOf(modules: Modules, file: string): ViewModule {
  const module = read(modules, file, ['default', 'load', 'paths', ...HOOKS])

  requireDefault(module, file)
  checkHooks(module, file)

  return module as ViewModule
}

function layoutOf(modules: Modules, file: string): LayoutModule {
  const module = modules[file] ?? {}

  for (const name of HOOKS) {
    if (name in module) throw new TsugoError(`${file} exports "${name}", but a layout protects nothing. Put it in app/hooks/.`)
  }

  requireDefault(read(modules, file, ['default', 'load']), file)

  return module as LayoutModule
}

function hooksIn(modules: Modules, file: string): Partial<HookSet> {
  const module = read(modules, file, [...HOOKS])

  if (!Object.keys(module).length) throw new TsugoError(`${file} must export "before", "after" or "around"`)

  checkHooks(module, file)

  return module
}

function depOf(modules: Modules, file: string): Dep {
  const { default: value } = read(modules, file, ['default']) as { default?: Partial<Dep> }

  if (typeof value?.start !== 'function') throw new TsugoError(`${file} must have a default export made with dep({ start })`)

  return value as Dep
}

function goActionsOf({ path, go }: ActionEntry, hooks: HookSet, { routes, send }: Go): ActionRoute[] {
  return go!.functions.map(({ method }) => {
    const route = routes.find(({ name }) => name === `${method} ${path}`)!

    return { path, method, run: goAction(route, send), hooks, anyOrigin: go!.anyOrigin }
  })
}

function actionsOf(modules: Modules, { file, path, hooks }: ActionEntry, join: (files: string[], own: object) => HookSet): ActionRoute[] {
  const module = read(modules, file, ['default', ...METHODS, 'schema', 'origin', ...HOOKS])

  checkHooks(module, file)

  if (module.origin !== undefined && module.origin !== 'any') throw new TsugoError(`${file}: "origin" can only be "any"`)

  const list = METHODS.filter(name => name in module).map(method => ({ method, run: module[method] }))

  if ('default' in module) {
    if ('POST' in module) throw new TsugoError(`${file}: the default function is POST, so the file cannot also export POST`)

    list.push({ method: 'POST', run: module.default })
  }

  if (!list.length) throw new TsugoError(`${file} must have a default function, or export ${METHODS.join(', ')}`)

  const schemas = schemasOf(module.schema, list.map(({ method }) => method), file)

  return list.map(({ method, run }) => {
    if (typeof run !== 'function') throw new TsugoError(`${file}: ${method} must be a function`)

    return { path, method, run: run as Loader, schema: schemas[method], hooks: join(hooks, module), anyOrigin: module.origin === 'any' }
  })
}

/** `schema` is one schema for the file, or one for each method: { POST: schema }. */
function schemasOf(value: unknown, methods: string[], file: string): Record<string, Schema | undefined> {
  if (value === undefined) return {}

  if (isSchema(value)) return Object.fromEntries(methods.map(method => [method, value]))

  if (typeof value !== 'object' || value === null) throw new TsugoError(`${file}: "schema" must be a schema, for example z.object({ ... })`)

  for (const [method, schema] of Object.entries(value)) {
    if (!methods.includes(method)) throw new TsugoError(`${file}: "schema" has ${method}, but the file has no action for it`)

    if (!isSchema(schema)) throw new TsugoError(`${file}: the "schema" of ${method} must be a schema`)
  }

  return value as Record<string, Schema>
}

function isSchema(value: unknown): value is Schema {
  return (typeof value === 'object' || typeof value === 'function') && value !== null && '~standard' in value
}

/** A name with an error, such as "befor", would leave a page open without a message. So it stops the build. */
function read(modules: Modules, file: string, allowed: string[]): Record<string, unknown> {
  const module = modules[file] ?? {}
  const other = Object.keys(module).find(name => !allowed.includes(name))

  if (other) throw new TsugoError(`${file} exports "${other}". It can export only: ${allowed.join(', ')}. Put other code in a different file.`)

  return module as Record<string, unknown>
}

function requireDefault(module: Record<string, unknown>, file: string) {
  if (typeof module.default !== 'function') throw new TsugoError(`${file} must have a default function`)
}

function checkHooks(module: Record<string, unknown>, file: string) {
  for (const name of HOOKS) {
    const list = module[name]

    if (list !== undefined && !(Array.isArray(list) && list.every(hook => typeof hook === 'function'))) {
      throw new TsugoError(`${file}: "${name}" must be a list of functions`)
    }
  }
}
