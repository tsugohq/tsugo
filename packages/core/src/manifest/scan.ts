import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { TsugoError } from '@tsugo/core/errors'
import { comparePaths, paramsOf, pathOf, shapeOf } from '@tsugo/core/manifest/path'

export type ViewEntry = {
  path: string
  file: string
  layouts: string[]
  params: string[]

  /** The page is a .md or .mdx file of content/. */
  content?: true
}

/** The only description of the app. All other parts read it, and do not read the folders. */
export type Manifest = {
  views: ViewEntry[]
  notFound: { file: string; layouts: string[] } | null
}

const VIEWS = 'app/views'
const CONTENT = 'content'
const SPECIAL = new Set(['_layout.tsx', '_404.tsx'])

export function scan(root: string, output: 'static' | 'server'): Manifest {
  if (output === 'static') refuseServerFolders(root)

  const files = filesIn(join(root, VIEWS)).filter(file => file.endsWith('.tsx') && !file.endsWith('.client.tsx'))
  const known = new Set(files)

  refuseUnknownSpecials(files)

  const views: ViewEntry[] = files
    .filter(file => !file.split('/').some(part => part.startsWith('_')))
    .map(file => {
      const path = pathOf(file)

      return { path, file: `${VIEWS}/${file}`, layouts: layoutsOf(file, known), params: paramsOf(path) }
    })
    .concat(contentIn(root, known))
    .sort((a, b) => comparePaths(a.path, b.path))

  if (!views.length) throw new TsugoError(`There is no page in ${VIEWS}. Create ${VIEWS}/index.tsx.`)

  refuseConflicts(views)

  const notFound = known.has('_404.tsx') ? { file: `${VIEWS}/_404.tsx`, layouts: layoutsOf('_404.tsx', known) } : null

  return { views, notFound }
}

/** A content page uses the layouts of app/views that have the same address. */
function contentIn(root: string, known: Set<string>): ViewEntry[] {
  return filesIn(join(root, CONTENT))
    .filter(file => /\.mdx?$/.test(file))
    .map(file => {
      const path = pathOf(file, CONTENT)

      if (paramsOf(path).length) throw new TsugoError(`${CONTENT}/${file}: a content page cannot have a parameter`)

      return { path, file: `${CONTENT}/${file}`, layouts: layoutsOf(`${path.slice(1)}/index`, known), params: [], content: true }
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

function refuseConflicts(views: ViewEntry[]) {
  const seen = new Map<string, ViewEntry>()

  for (const view of views) {
    const shape = shapeOf(view.path)
    const other = seen.get(shape)

    if (other) throw new TsugoError(`Two files are the page ${view.path}:\n  ${other.file}\n  ${view.file}`)

    seen.set(shape, view)
  }
}

/** A _404.tsx in a subfolder would be ignored without a message, so the build stops. */
function refuseUnknownSpecials(files: string[]) {
  for (const file of files) {
    const name = file.split('/').at(-1)!

    if (name === '_404.tsx' && file !== name) {
      throw new TsugoError(`${VIEWS}/${file}: _404.tsx can only be in ${VIEWS}`)
    }

    if (name.startsWith('_') && !SPECIAL.has(name)) {
      throw new TsugoError(`${VIEWS}/${file}: only _layout.tsx and _404.tsx can start with "_". Put other files outside ${VIEWS}.`)
    }
  }
}

/** Static files have no server, so an action or a hook would never run. */
function refuseServerFolders(root: string) {
  for (const folder of ['actions', 'hooks']) {
    const [first] = filesIn(join(root, 'app', folder)).filter(file => /\.(tsx?|go)$/.test(file))

    if (first) throw new TsugoError(`app/${folder}/${first} needs a server, but the output is "static"`)
  }
}
