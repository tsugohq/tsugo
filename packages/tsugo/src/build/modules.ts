import { TsugoError } from '#tsugo/errors'
import type { Manifest } from '#tsugo/manifest/scan'
import * as defaultNotFound from '#tsugo/runtime/not_found.tsx'
import type { AppParts, LayoutModule, ViewModule } from '#tsugo/runtime/types'

type Modules = Record<string, object>

/** Finds the module of each file that the manifest names. */
export function connect(modules: Modules, manifest: Manifest): Pick<AppParts, 'views' | 'notFound'> {
  const layoutsOf = (files: string[]) => files.map(file => moduleOf<LayoutModule>(modules, file))

  const views = manifest.views.map(({ path, file, layouts }) => ({
    path,
    view: moduleOf<ViewModule>(modules, file),
    layouts: layoutsOf(layouts),
  }))

  const root404 = manifest.notFound

  if (root404) {
    return { views, notFound: { view: moduleOf<ViewModule>(modules, root404.file), layouts: layoutsOf(root404.layouts) } }
  }

  return { views, notFound: { view: defaultNotFound, layouts: [] } }
}

function moduleOf<T extends object>(modules: Modules, file: string): T {
  const module = modules[file] ?? {}

  if (!('default' in module) || typeof module.default !== 'function') throw new TsugoError(`${file} must have a default function`)

  for (const name of ['before', 'after', 'around']) {
    if (name in module) throw new TsugoError(`${file} exports "${name}", but a static page has no server to run it`)
  }

  return module as T
}
