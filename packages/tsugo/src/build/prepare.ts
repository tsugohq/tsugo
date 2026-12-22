import { join } from 'node:path'

import { type Bundle, bundle } from '#tsugo/build/bundle'
import { connect } from '#tsugo/build/modules'
import { type LoadedConfig, loadConfig, readSettings } from '#tsugo/config/load'
import { llmsText } from '#tsugo/content/llms'
import { TsugoError } from '#tsugo/errors'
import { type Manifest, scan } from '#tsugo/manifest/scan'
import type { AppParts } from '#tsugo/runtime/types'

export type Project = {
  root: string
  config: LoadedConfig
  manifest: Manifest
  parts: AppParts
  files: Bundle['files']

  /** Text files that the core and the plugins make, by name. public/ can replace them. */
  extras: Record<string, string>
}

/** Does all the work that "build" and "dev" share. */
export async function prepare(root: string): Promise<Project> {
  const config = await loadConfig(root)

  if (config.output === 'server') throw new TsugoError('output: "server" is not ready yet. Use "static".')

  const manifest = scan(root, config.output)
  const settings = readSettings(config, process.env)

  await Bun.write(join(root, '.tsugo/config.json'), JSON.stringify({ ...config, plugins: config.plugins.map(({ name }) => name) }, null, 2))
  await Bun.write(join(root, '.tsugo/manifest.json'), JSON.stringify(manifest, null, 2))

  const { modules, assets, files } = await bundle(root, manifest, config.plugins)

  const connected = connect(modules, manifest, config.plugins, config.lang)
  const site = { name: config.name, url: config.url, content: connected.content }
  const extras: Record<string, string> = site.content.length ? { 'llms.txt': llmsText(site) } : {}

  Object.assign(extras, ...config.plugins.map(plugin => plugin.files?.(site)))

  return { root, config, manifest, files, extras, parts: { ...connected, settings, assets } }
}
