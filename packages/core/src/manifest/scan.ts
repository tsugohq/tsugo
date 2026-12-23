import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import { goPath, type GoSource, readGo } from '@tsugo/core/manifest/go'
import { comparePaths, paramsOf, pathOf, shapeOf } from '@tsugo/core/manifest/path'

export type ViewEntry = {
  path: string
  file: string
  layouts: string[]
  params: string[]

  /** The files of app/hooks that protect it, from general to specific. */
  hooks: string[]

  /** The page is a .md or .mdx file of content/. */
  content?: true
}

export type ActionEntry = Pick<ViewEntry, 'path' | 'file' | 'params' | 'hooks'> & {
  /** The functions of a .go file. */
  go?: GoSource
}

export type HookEntry = { area: string; file: string }

export type DepEntry = { name: string; file: string }

/** A page without an address of its own. */
export type SpecialEntry = Pick<ViewEntry, 'file' | 'layouts'>

/** The only description of the app. All other parts read it, and do not read the folders. */
export type Manifest = {
  views: ViewEntry[]
  actions: ActionEntry[]
  hooks: HookEntry[]
  deps: DepEntry[]
  notFound: SpecialEntry | null
  offline: SpecialEntry | null
}

const VIEWS = 'app/views'
const CONTENT = 'content'
const ACTIONS = 'app/actions'
const HOOKS = 'app/hooks'
const DEPS = 'app/deps'

/** Names that the context already has. */
const RESERVED = new Set(['request', 'params', 'query', 'settings', 'session', 'url', 'call', 'content', 'page', 'errors', 'input'])

/** They can only be in the first folder. */
const PAGES = ['_404.tsx', '_offline.tsx']

export function scan(root: string, output: 'static' | 'server'): Manifest {
  if (output === 'static') refuseServerFolders(root)

  const hooks = hooksIn(root)
  const files = filesIn(join(root, VIEWS)).filter(file => file.endsWith('.tsx') && !file.endsWith('.client.tsx'))
  const known = new Set(files)

  refuseUnknownSpecials(files)

  const views: ViewEntry[] = files
    .filter(file => !file.split('/').some(part => part.startsWith('_')))
    .map(file => {
      const path = pathOf(file)

      return { path, file: `${VIEWS}/${file}`, layouts: layoutsOf(file, known), params: paramsOf(path), hooks: hooksOf(path, hooks) }
    })
    .concat(contentIn(root, known, hooks))
    .sort((a, b) => comparePaths(a.path, b.path))

  const actions = actionsIn(root, hooks)

  if (!views.length && !actions.length) throw new TsugoError(`There is no page in ${VIEWS}. Create ${VIEWS}/index.tsx.`)

  refuseConflicts(views)
  refuseConflicts(actions)
  refuseUselessHooks(hooks, [...views, ...actions])

  const special = (file: string) => (known.has(file) ? { file: `${VIEWS}/${file}`, layouts: layoutsOf(file, known) } : null)

  return { views, actions, hooks, deps: depsIn(root), notFound: special('_404.tsx'), offline: special('_offline.tsx') }
}

function actionsIn(root: string, hooks: HookEntry[]): ActionEntry[] {
  return codeIn(root, ACTIONS)
    .map(file => {
      const isGo = file.endsWith('.go')
      const path = pathOf(isGo ? goPath(file) : file, ACTIONS)
      const name = `${ACTIONS}/${file}`
      const entry: ActionEntry = { path, file: name, params: paramsOf(path), hooks: hooksOf(path, hooks) }

      return isGo ? { ...entry, go: readGo(name, readFileSync(join(root, name), 'utf8')) } : entry
    })
    .sort((a, b) => comparePaths(a.path, b.path))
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

/** The code files of a folder. Tests can be next to them. */
function codeIn(root: string, folder: string): string[] {
  const files = filesIn(join(root, folder)).filter(file => /\.(tsx?|go)$/.test(file) && !/\.(test|spec)\.tsx?$|_test\.go$/.test(file))
  const wrong = files.find(file => file.endsWith('.tsx') || (file.endsWith('.go') && folder !== ACTIONS))

  if (wrong) throw new TsugoError(`${folder}/${wrong} must be a .ts file`)

  const hidden = files.find(file => file.split('/').some(part => part.startsWith('_')))

  if (hidden) throw new TsugoError(`${folder}/${hidden}: a name here cannot start with "_". Put other code in a different folder, for example app/lib.`)

  return files
}

/** A content page uses the layouts of app/views that have the same address. */
function contentIn(root: string, known: Set<string>, hooks: HookEntry[]): ViewEntry[] {
  return filesIn(join(root, CONTENT))
    .filter(file => /\.mdx?$/.test(file))
    .map(file => {
      const path = pathOf(file, CONTENT)

      if (paramsOf(path).length) throw new TsugoError(`${CONTENT}/${file}: a content page cannot have a parameter`)

      return { path, file: `${CONTENT}/${file}`, layouts: layoutsOf(`${path.slice(1)}/index`, known), params: [], hooks: hooksOf(path, hooks), content: true }
    })
}

/** The layouts of a file, from the root folder to its own folder. */
function layoutsOf(file: string, known: Set<string>): string[] {
  const folders = file.split('/').slice(0, -1)
  const candidates = ['_layout.tsx', ...folders.map((_, i) => `${folders.slice(0, i + 1).join('/')}/_layout.tsx`)]

  return candidates.filter(name => known.has(name)).map(name => `${VIEWS}/${name}`)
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
    const name = file.split('/').at(-1)!

    if (PAGES.includes(name) && file !== name) {
      throw new TsugoError(`${VIEWS}/${file}: ${name} can only be in ${VIEWS}`)
    }

    if (name.startsWith('_') && name !== '_layout.tsx' && !PAGES.includes(name)) {
      throw new TsugoError(`${VIEWS}/${file}: only _layout.tsx, _404.tsx and _offline.tsx can start with "_". Put other files outside ${VIEWS}.`)
    }
  }
}

/** Static files have no server, so an action or a hook would never run. */
function refuseServerFolders(root: string) {
  for (const folder of [ACTIONS, HOOKS]) {
    const [first] = codeIn(root, folder)

    if (first) throw new TsugoError(`${folder}/${first} needs a server, but the output is "static"`)
  }
}
