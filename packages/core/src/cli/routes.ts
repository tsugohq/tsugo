import { readApp } from '@tsugo/core/build/read'
import { loadConfig } from '@tsugo/core/config/load'
import { areaOf, pluginPath } from '@tsugo/core/manifest/path'
import { type Manifest, placeOf } from '@tsugo/core/manifest/scan'

export async function runRoutes(root: string) {
  const { manifest } = await readApp(root, await loadConfig(root))
  const rows = [...pagesOf(manifest), ...actionsOf(manifest), ...functionsOf(manifest), ...redirectsOf(manifest)]

  if (manifest.notFound) rows.push(['GET', '404', manifest.notFound.file, ''])

  if (manifest.refused) rows.push(['GET', '406', manifest.refused.file, ''])

  if (manifest.failed) rows.push(['GET', '500', manifest.failed.file, ''])

  for (const { status, file } of manifest.outages) rows.push(['GET', `${status}`, file, 'for the proxy: out/errors'])

  if (manifest.offline) rows.push(['GET', 'offline', manifest.offline.file, ''])

  const widths = [0, 1, 2].map(i => Math.max(...rows.map(row => row[i]!.length)))

  for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd())
}

const pagesOf = ({ views, subdomains }: Manifest) => views.map(({ path, file, hooks }) => ['GET', shown(path, subdomains), file, shortNames(hooks)])

const actionsOf = ({ actions, subdomains }: Manifest) => actions.map(({ method, path, file, part, plugin, hooks, isInternal }) => [method, shown(path, subdomains), placeOf({ file, part, plugin }), [isInternal && 'only the app', shortNames(hooks)].filter(Boolean).join(', ')])

const functionsOf = ({ ofPlugins }: Manifest) => ofPlugins.map(({ folder, path, file, hooks }) => ['GET', pluginPath(folder, path), file, shortNames(hooks)])

const redirectsOf = ({ redirects, subdomains }: Manifest) => redirects.map(({ path, to, status }) => ['GET', shown(path, subdomains), `${status} to ${to}`, ''])

/** The address of a subdomain starts with its name: admin./users. */
function shown(path: string, subdomains: string[]) {
  const area = areaOf(path, subdomains)

  return area ? `${area}.${path.slice(area.length + 1) || '/'}` : path
}

const shortNames = (hooks: string[]) => hooks.map(file => file.replace('app/', '').replace('.ts', '')).join(', ')
