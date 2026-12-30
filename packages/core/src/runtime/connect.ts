import type { ComponentType } from 'react'

import { goAction } from '@tsugo/core/bridge/action'
import type { GoRoute, GoSend } from '@tsugo/core/bridge/types'
import type { ContentModule } from '@tsugo/core/content/compile'
import { contentView, describe, describeFolder, folderModule } from '@tsugo/core/content/page'
import type { ContentPage } from '@tsugo/core/content/types'
import { METHODS } from '@tsugo/core/config/routes'
import { TsugoError } from '@tsugo/core/errors'
import type { ActionEntry, Manifest, SpecialEntry, ViewEntry } from '@tsugo/core/manifest/scan'
import type { Plugin, PluginLayer, PluginServer, PluginTasks } from '@tsugo/core/plugin'
import * as defaultOffline from '@tsugo/core/pwa/offline_page'
import type { Dep } from '@tsugo/core/runtime/deps'
import { defaultLayout } from '@tsugo/core/runtime/document'
import { HOOK_KEYS, HOOKS, hooksFor, type HookSet, isGuarded, joinHooks } from '@tsugo/core/runtime/hooks'
import type { Schema } from '@tsugo/core/runtime/input'
import { prefixesOf } from '@tsugo/core/runtime/layer'
import * as defaultNotFound from '@tsugo/core/runtime/not_found'
import { SEO_NAMES, unknownSeo } from '@tsugo/core/runtime/seo'
import type { ActionRoute, LayoutModule, Load, PluginRoute, Routes, ViewModule } from '@tsugo/core/runtime/types'

export type Modules = Record<string, object>

type PluginParts = Pick<Plugin, 'layouts' | 'components' | 'jsxType'> & Partial<Pick<Plugin, 'name' | 'server' | 'tasks' | 'layer'>>

/** The actions of the Go program, and the function that calls it. */
export type Go = { routes: GoRoute[]; send: GoSend; receive: (plugin: string, get: (message: unknown) => void) => void }

/** Finds the module of each file that the manifest and the plugins name, and checks what it exports. */
export function connect(modules: Modules, manifest: Manifest, plugins: PluginParts[], lang: string, go?: Go): Routes {
  const layoutsOf = (files: string[]) => (files.length ? files.map(file => layoutOf(modules, file)) : [defaultLayout(lang)])
  const hooksOf = (files: string[], own: object = {}) => joinHooks([...files.map(file => hooksIn(modules, file)), own])

  const pages = new Map<string, ContentPage>()

  for (const { path, file, hooks, isFolder, isMade } of manifest.views.filter(({ content }) => content)) {
    const isClosed = isGuarded(hooksOf(hooks))

    const page = isFolder ? describeFolder(path, isClosed) : describe(path, file, modules[file] as ContentModule, isClosed)

    pages.set(file, isMade ? { ...page, file: null } : page)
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
      view: contentView(entry.isFolder ? folderModule : modules[entry.file] as ContentModule, page, components, !layoutsFor(plugins, entry).some(({ ownsTitle }) => ownsTitle)),
      layouts: [...layouts, ...pluginLayouts(modules, plugins, entry)],
    }
  })

  const actions = manifest.actions.map(entry => actionOf(modules, entry, hooksOf, go))

  const ofPlugins = manifest.ofPlugins.map(({ path, file, folder, hooks }) => {
    const { answer } = modules[plugins.find(({ server }) => server?.folder === folder)!.server!.file] as PluginServer
    const module = read(modules, file, ['default', ...HOOKS])

    requireDefault(module, file)
    checkHooks(module, file)

    return { path, file, folder, answer, run: module.default as PluginRoute['run'], hooks: hooksOf(hooks, module) }
  })

  for (const { name, server } of plugins) {
    const { receive } = (server ? modules[server.file] : {}) as Partial<PluginServer>

    if (receive) go?.receive(name!, receive)
  }

  const loaderOf = (file: string) => (modules[file] as { load: () => Promise<unknown> } | undefined)?.load

  const tasks = plugins.flatMap(({ tasks: own }) => {
    if (!own) return []

    const files = manifest.tasks.filter(({ folder }) => folder === own.folder).map(({ name, file }) => {
      const module = read(modules, file, ['default', ...(own.exports ?? [])])

      requireDefault(module, file)

      return { name, file, module }
    })

    return files.length ? [{ folder: own.folder, tasks: files, plugin: modules[own.file] as PluginTasks, config: loaderOf(own.config ?? '') }] : []
  })

  const layers = plugins.flatMap(({ layer }) => (layer ? { module: modules[layer.file] as PluginLayer, options: layer.options ?? {} } : []))

  for (const { module } of layers) module.loaded?.()

  return {
    views,
    layers,
    prefixes: prefixesOf(plugins),
    actions,
    ofPlugins,
    plugins: plugins.flatMap(({ server }) => (server ? { folder: server.folder, server: modules[server.file] as PluginServer, config: loaderOf(server.config ?? '') } : [])),
    tasks,
    jsxType: plugins.find(({ jsxType }) => jsxType)?.jsxType,
    redirects: manifest.redirects,
    subdomains: manifest.subdomains,
    deps: Object.fromEntries(manifest.deps.map(({ name, file }) => [name, depOf(modules, file)])),
    initializers: manifest.initializers.map(file => ({ file, load: loaderOf(file)! })),
    errors: manifest.errors ? { file: manifest.errors, load: loaderOf(manifest.errors)! } : undefined,
    content: [...pages.values()].sort(compareContent),
    notFound: special(manifest.notFound, defaultNotFound),
    failed: manifest.failed ? special(manifest.failed, defaultNotFound) : undefined,
    refused: manifest.refused ? special(manifest.refused, defaultNotFound) : undefined,
    outages: manifest.outages.map(({ status, file }) => ({ status, file, Page: outageOf(modules, file) })),
    offline: special(manifest.offline, defaultOffline),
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

    // A copy with {...ctx} would read the messages of "flash", and then no page shows them.
    const withOptions = (ctx: Load) => Object.defineProperties({}, { ...Object.getOwnPropertyDescriptors(ctx), options: { value: options, enumerable: true } })

    return { ...module, load: (ctx: Load) => module.load?.(withOptions(ctx)) }
  })
}

function viewOf(modules: Modules, file: string): ViewModule {
  const module = read(modules, file, ['default', 'load', 'paths', 'seo', ...HOOKS])

  requireDefault(module, file)
  checkHooks(module, file)
  checkSeo(module.seo, file)

  return module as ViewModule
}

/** The build writes this page one time, so it has no data. */
function outageOf(modules: Modules, file: string): ComponentType {
  const module = read(modules, file, ['default'])

  requireDefault(module, file)

  return module.default as ComponentType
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

  if (!Object.keys(module).length) throw new TsugoError(`${file} must export "before", "after", "around" or "rescue"`)

  checkHooks(module, file)

  return module
}

function depOf(modules: Modules, file: string): Dep {
  const { default: value } = read(modules, file, ['default']) as { default?: Partial<Dep> }

  if (typeof value?.start !== 'function') throw new TsugoError(`${file} must have a default export made with dep({ start })`)

  return value as Dep
}

function actionOf(modules: Modules, entry: ActionEntry, hooksOf: (files: string[], own?: object) => HookSet, go?: Go): ActionRoute {
  const { name, method, path, file, part, isDefault, isOpen, isInternal, formats, maxBody, rateLimit } = entry
  const route = { name, method, path, file, isDefault, isOpen, isInternal, formats, maxBody, rateLimit }

  if (entry.go) return { ...route, run: goAction(go!.routes.find(({ name }) => name === `${method} ${path}`)!, go!.send), hooks: hooksOf(entry.hooks) }

  if (part) return { ...route, ...partOf(modules, file, part), hooks: hooksOf(entry.hooks, hooksOfPart(modules, file, part)) }

  const old = [...METHODS, 'origin'].find(name => name in (modules[file] ?? {}))

  if (old) throw new TsugoError(`${file} exports "${old}". One file is one action, with a default function. Its method and its origin are in config/routes.ts.`)

  const module = read(modules, file, ['default', 'schema', ...HOOKS])

  requireDefault(module, file)
  checkHooks(module, file)

  if (module.schema !== undefined && !isSchema(module.schema)) throw new TsugoError(`${file}: "schema" must be a schema, for example z.object({ ... })`)

  return { ...route, run: module.default as ActionRoute['run'], schema: module.schema, hooks: hooksOf(entry.hooks, module) }
}

/** One function of a file with many actions, with its schema. */
function partOf(modules: Modules, file: string, part: string): Pick<ActionRoute, 'run' | 'schema'> {
  const { [part]: run, schema: one, schemas = {} } = modules[file] as Record<string, unknown>

  if (typeof run !== 'function') throw new TsugoError(`${file} exports "${part}", which is not a function. Put other code in a different file.`)

  if (one !== undefined) throw new TsugoError(`${file} has many actions, so it needs the name of each one: export const schemas = { ${part}: z.object({ ... }) }`)

  if (typeof schemas !== 'object' || schemas === null) throw new TsugoError(`${file}: "schemas" must be an object, for example { ${part}: z.object({ ... }) }`)

  for (const [name, schema] of Object.entries(schemas)) {
    if (typeof (modules[file] as Record<string, unknown>)[name] !== 'function') throw new TsugoError(`${file}: "schemas" has "${name}", but the file exports no function with this name`)

    if (!isSchema(schema)) throw new TsugoError(`${file}: "schemas.${name}" must be a schema, for example z.object({ ... })`)
  }

  return { run: run as ActionRoute['run'], schema: (schemas as Record<string, Schema>)[part] }
}

/** The hooks of the file that are for this function. */
function hooksOfPart(modules: Modules, file: string, part: string): HookSet {
  const module = modules[file] as Record<string, unknown>

  checkHooks(module, file, Object.keys(module).filter(name => typeof module[name] === 'function'))

  return hooksFor(part, module)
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

/** The data of `load` can change what a function returns, so the page checks that later. */
function checkSeo(seo: unknown, file: string) {
  if (seo === undefined || seo === false || typeof seo === 'function') return

  if (typeof seo !== 'object' || seo === null) throw new TsugoError(`${file}: "seo" must be an object, a function, or false`)

  const unknown = unknownSeo(seo)

  if (unknown) throw new TsugoError(`${file}: "seo" has no value "${unknown}". It can have: ${SEO_NAMES.join(', ')}`)
}

/** A hook with a mistake would protect nothing, and say nothing. So it stops the build. "parts" has the functions of a file with many actions. */
function checkHooks(module: Record<string, unknown>, file: string, parts?: string[]) {
  for (const name of HOOKS) {
    const list = module[name]

    if (list === undefined) continue

    if (!Array.isArray(list)) throw new TsugoError(`${file}: "${name}" must be a list, for example [{ action: signedIn }]`)

    for (const hook of list) checkHook(hook, `${file}: "${name}"`, parts)
  }
}

function checkHook(hook: unknown, place: string, parts?: string[]) {
  if (typeof hook === 'function') throw new TsugoError(`${place} has a function. Write { action: ${hook.name || '() => { ... }'} }`)

  if (typeof hook !== 'object' || hook === null) throw new TsugoError(`${place} must have only objects, for example { action: signedIn }`)

  const { action, ...others } = hook as Record<string, unknown>
  const unknown = Object.keys(others).find(key => !HOOK_KEYS.includes(key))

  if (unknown) throw new TsugoError(`${place} has no value "${unknown}". It can have: ${HOOK_KEYS.join(', ')}`)

  if (typeof action !== 'function') throw new TsugoError(`${place} needs a function in "action", for example { action: signedIn }`)

  for (const key of ['if', 'unless']) {
    if (key in others && typeof others[key] !== 'function') throw new TsugoError(`${place}: "${key}" must be a function, for example ({ query }) => query.has('full')`)
  }

  if ('only' in others && 'except' in others) throw new TsugoError(`${place} has "only" and "except" in the same hook. Use one of them.`)

  for (const key of ['only', 'except']) {
    if (key in others) checkNames(others[key], `${place}: "${key}"`, parts)
  }
}

function checkNames(names: unknown, place: string, parts?: string[]) {
  if (!parts) throw new TsugoError(`${place} is for a file of app/actions with many functions. Here, use "if" or "unless".`)

  if (!Array.isArray(names) || !names.length) throw new TsugoError(`${place} must be a list of names, for example ['show']`)

  for (const name of names) {
    if (!parts.includes(name)) throw new TsugoError(`${place} has "${name}", but the file exports no function with this name. It has: ${parts.join(', ')}`)
  }
}
