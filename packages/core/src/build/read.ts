import { describeActions } from '@tsugo/core/build/describe'
import { type MadePages, makePages } from '@tsugo/core/build/pages'
import { type LoadedConfig, loadRoutes } from '@tsugo/core/config/load'
import { scan } from '@tsugo/core/manifest/scan'
import { foldersOf } from '@tsugo/core/plugin'

/** The pages of the plugins, and the manifest with them. A plugin can make a page about the actions, so they are known before the pages. */
export async function readApp(root: string, config: LoadedConfig, isDev = false) {
  const { name, url, output, plugins } = config
  const lines = await loadRoutes(root, output)
  const scanWith = (pages?: MadePages) => scan(root, output, lines, foldersOf(plugins), isDev, pages)

  const pages = await makePages(root, plugins, {
    name,
    url: typeof url === 'string' ? url : undefined,
    actions: addresses => describeActions(root, config, scanWith(), addresses, isDev),
  })

  return { pages, manifest: scanWith(pages) }
}
