import { loadConfig } from '@tsugo/core/config/load'
import { scan } from '@tsugo/core/manifest/scan'

export async function runRoutes(root: string) {
  const { output } = await loadConfig(root)
  const { views, notFound } = scan(root, output)
  const rows = views.map(view => [view.path, view.file])

  if (notFound) rows.push(['404', notFound.file])

  const width = Math.max(...rows.map(([path]) => path!.length))

  for (const [path, file] of rows) console.log(`GET  ${path!.padEnd(width)}  ${file}`)
}
