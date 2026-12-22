import { join } from 'node:path'

import { loadConfig } from '@tsugo/core/config/load'
import { type Manifest, scan } from '@tsugo/core/manifest/scan'
import { METHODS } from '@tsugo/core/runtime/connect'

export async function runRoutes(root: string) {
  const { output } = await loadConfig(root)
  const manifest = scan(root, output)
  const rows = [...pagesOf(manifest), ...(await actionsOf(root, manifest))]

  if (manifest.notFound) rows.push(['GET', '404', manifest.notFound.file, ''])

  if (manifest.offline) rows.push(['GET', 'offline', manifest.offline.file, ''])

  const widths = [0, 1, 2].map(i => Math.max(...rows.map(row => row[i]!.length)))

  for (const row of rows) console.log(row.map((cell, i) => cell.padEnd(widths[i] ?? 0)).join('  ').trimEnd())
}

const pagesOf = ({ views }: Manifest) => views.map(({ path, file, hooks }) => ['GET', path, file, shortNames(hooks)])

/** Reads the names of the exports, and does not run the code of the app. */
async function actionsOf(root: string, { actions }: Manifest) {
  const transpiler = new Bun.Transpiler({ loader: 'ts' })

  const rows = await Promise.all(
    actions.map(async ({ path, file, hooks, go }) => {
      if (go) return go.functions.map(({ method }) => [method, path, file, shortNames(hooks)])

      const { exports } = transpiler.scan(await Bun.file(join(root, file)).text())
      const methods = METHODS.filter(method => exports.includes(method) || (method === 'POST' && exports.includes('default')))

      return methods.map(method => [method, path, file, shortNames(hooks)])
    }),
  )

  return rows.flat()
}

const shortNames = (hooks: string[]) => hooks.map(file => file.replace('app/', '').replace('.ts', '')).join(', ')
