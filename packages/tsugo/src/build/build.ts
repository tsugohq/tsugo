import { join } from 'node:path'

import { type StaticResult, writeStatic } from '#tsugo/adapters/static'
import { loadModules } from '#tsugo/build/modules'
import { loadConfig, readSettings } from '#tsugo/config/load'
import { TsugoError } from '#tsugo/errors'
import { scan } from '#tsugo/manifest/scan'

export async function build(root: string): Promise<StaticResult> {
  const config = await loadConfig(root)

  if (config.output === 'server') throw new TsugoError('output: "server" is not ready yet. Use "static".')

  const manifest = scan(root, config.output)
  const settings = readSettings(config, process.env)

  await Bun.write(join(root, '.tsugo/config.json'), JSON.stringify(config, null, 2))
  await Bun.write(join(root, '.tsugo/manifest.json'), JSON.stringify(manifest, null, 2))

  const modules = await loadModules(root, manifest)

  return writeStatic(root, config, manifest, { ...modules, settings, lang: config.lang })
}
