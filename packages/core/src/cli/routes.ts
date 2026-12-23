import { loadConfig, loadRoutes } from '@tsugo/core/config/load'
import { type Manifest, scan } from '@tsugo/core/manifest/scan'

export async function runRoutes(root: string) {
  const { output } = await loadConfig(root)
  const manifest = scan(root, output, await loadRoutes(root, output))
  const rows = [...pagesOf(manifest), ...actionsOf(manifest)]

  if (manifest.notFound) rows.push(['GET', '404', manifest.notFound.file, ''])

  if (manifest.offline) rows.push(['GET', 'offline', manifest.offline.file, ''])

  const widths = [0, 1, 2].map(i => Math.max(...rows.map(row => row[i]!.length)))

  for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd())
}

const pagesOf = ({ views }: Manifest) => views.map(({ path, file, hooks }) => ['GET', path, file, shortNames(hooks)])

const actionsOf = ({ actions }: Manifest) => actions.map(({ method, path, file, hooks }) => [method, path, file, shortNames(hooks)])

const shortNames = (hooks: string[]) => hooks.map(file => file.replace('app/', '').replace('.ts', '')).join(', ')
