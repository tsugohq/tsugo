import type { ContentModule } from '@tsugo/core/content/compile'
import { contentView, describe } from '@tsugo/core/content/page'
import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import type { Manifest, ViewEntry } from '@tsugo/core/manifest/scan'
import type { Plugin } from '@tsugo/core/plugin'
import { defaultLayout } from '@tsugo/core/runtime/document'
import * as defaultNotFound from '@tsugo/core/runtime/not_found'
import type { AppParts, LayoutModule, Load, ViewModule } from '@tsugo/core/runtime/types'

type Modules = Record<string, object>

type Connected = Pick<AppParts, 'views' | 'notFound' | 'content'>

/** Finds the module of each file that the manifest and the plugins name. */
export function connect(modules: Modules, manifest: Manifest, plugins: Plugin[], lang: string): Connected {
  const layoutsOf = (files: string[]) => (files.length ? files.map(file => moduleOf<LayoutModule>(modules, file)) : [defaultLayout(lang)])

  const pages = new Map<string, ContentPage>()

  for (const { path, file } of manifest.views.filter(({ content }) => content)) {
    pages.set(file, describe(path, file, modules[file] as ContentModule))
  }

  const components = Object.assign({}, ...plugins.flatMap(plugin => plugin.components ?? []).map(file => modules[file]))

  const views = manifest.views.map(entry => {
    const layouts = layoutsOf(entry.layouts)
    const page = pages.get(entry.file)

    if (!page) return { path: entry.path, layouts, view: moduleOf<ViewModule>(modules, entry.file) }

    return {
      path: entry.path,
      page,
      view: contentView(modules[entry.file] as ContentModule, page, components),
      layouts: [...layouts, ...pluginLayouts(modules, plugins, entry)],
    }
  })

  const { notFound } = manifest

  return {
    views,
    content: [...pages.values()].sort(compareContent),
    notFound: {
      view: notFound ? moduleOf<ViewModule>(modules, notFound.file) : defaultNotFound,
      layouts: layoutsOf(notFound?.layouts ?? []),
    },
  }
}

/** Folder by folder, and by "order" in each folder. */
function compareContent(a: ContentPage, b: ContentPage) {
  const folders = folderOf(a).localeCompare(folderOf(b))

  if (folders) return folders

  return a.order === b.order ? a.path.localeCompare(b.path) : (a.order ?? Infinity) - (b.order ?? Infinity)
}

const folderOf = ({ path }: ContentPage) => path.slice(0, path.lastIndexOf('/'))

function pluginLayouts(modules: Modules, plugins: Plugin[], { path }: ViewEntry): LayoutModule[] {
  return plugins
    .flatMap(plugin => plugin.layouts ?? [])
    .filter(layout => layout.path === '/' || path === layout.path || path.startsWith(`${layout.path}/`))
    .map(({ file, options = {} }) => {
      const module = moduleOf<LayoutModule>(modules, file)

      return { ...module, load: (ctx: Load) => module.load?.({ ...ctx, options }) }
    })
}

function moduleOf<T extends object>(modules: Modules, file: string): T {
  const module = modules[file] ?? {}

  if (!('default' in module) || typeof module.default !== 'function') throw new TsugoError(`${file} must have a default function`)

  for (const name of ['before', 'after', 'around']) {
    if (name in module) throw new TsugoError(`${file} exports "${name}", but a static page has no server to run it`)
  }

  return module as T
}
