import { join } from 'node:path'

import { TsugoError } from '#tsugo/errors'
import type { Manifest } from '#tsugo/manifest/scan'
import * as defaultNotFound from '#tsugo/runtime/not_found.tsx'
import type { AppParts, LayoutModule, ViewModule } from '#tsugo/runtime/types'

/** Imports the files that the manifest names. */
export async function loadModules(root: string, manifest: Manifest): Promise<Pick<AppParts, 'views' | 'notFound'>> {
  const layoutsOf = (files: string[]) => Promise.all(files.map(file => load<LayoutModule>(root, file)))

  const views = await Promise.all(
    manifest.views.map(async ({ path, file, layouts }) => ({
      path,
      view: await load<ViewModule>(root, file),
      layouts: await layoutsOf(layouts),
    })),
  )

  const root404 = manifest.notFound

  if (root404) {
    return { views, notFound: { view: await load<ViewModule>(root, root404.file), layouts: await layoutsOf(root404.layouts) } }
  }

  return { views, notFound: { view: defaultNotFound, layouts: [] } }
}

async function load<T extends object>(root: string, file: string): Promise<T> {
  const module = await import(join(root, file))

  if (typeof module.default !== 'function') throw new TsugoError(`${file} must have a default function`)

  for (const name of ['before', 'after', 'around']) {
    if (name in module) throw new TsugoError(`${file} exports "${name}", but a static page has no server to run it`)
  }

  return module as T
}
