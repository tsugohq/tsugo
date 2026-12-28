import { join } from 'node:path'

import { type Bridge, createBridge } from '@tsugo/core/bridge/process'
import { type Bundle, bundle } from '@tsugo/core/build/bundle'
import { buildGo, type GoBuild } from '@tsugo/core/build/go'
import { findShare } from '@tsugo/core/build/share'
import { checkFile, typesFile } from '@tsugo/core/build/types'
import { AT_START, LOCAL, readUrl } from '@tsugo/core/config/address'
import { type LoadedConfig, loadConfig, loadRoutes } from '@tsugo/core/config/load'
import { llmsText } from '@tsugo/core/content/llms'
import { TsugoError } from '@tsugo/core/errors'
import { type Manifest, scan } from '@tsugo/core/manifest/scan'
import { foldersOf } from '@tsugo/core/plugin'
import { buildPwa } from '@tsugo/core/pwa/build'
import { connect } from '@tsugo/core/runtime/connect'
import { HOOKS, type HookSet } from '@tsugo/core/runtime/hooks'
import type { Routes } from '@tsugo/core/runtime/types'

export type Project = Pick<Bundle, 'assets' | 'files' | 'entry'> & {
  root: string
  config: LoadedConfig
  manifest: Manifest
  routes: Routes

  /** The Go actions. The program starts with bridge.start(). */
  go?: GoBuild & { bridge: Bridge }

  /** Text files that the core and the plugins make, by name. public/ can replace them. */
  extras: Record<string, string>

  /** The pages of content/ that are not in these files, because a hook can refuse a person. */
  guarded: string[]
}

/** Does all the work that "build", "dev" and the tests share. "folder" is the name of the work folder in .tsugo/. */
export async function prepare(root: string, isDev = false, folder?: string): Promise<Project> {
  const config = await loadConfig(root)
  const manifest = scan(root, config.output, await loadRoutes(root, config.output), foldersOf(config.plugins))

  const [bundled, built] = await Promise.all([bundle(root, manifest, config, isDev, folder), buildGo(root, manifest, isDev)])
  const { modules, entry } = bundled
  const pwa = await buildPwa(root, config, bundled)

  if (manifest.offline && !pwa.head) throw new TsugoError(`${manifest.offline.file} is for a PWA, and this app is not one. Add public/icon.png.`)

  const go = built ? { ...built, bridge: createBridge(built.binary, process.env) } : undefined
  const routes = connect(modules, manifest, config.plugins, config.lang, go && { routes: go.routes, ...go.bridge })

  if (config.output === 'static') refuseHooks(manifest, routes)

  // Only the server knows an address of the environment, and it writes that one in these texts when it starts.
  const isLater = typeof config.url !== 'string' && config.output === 'server' && !isDev
  const url = isLater ? AT_START : readUrl(config.url, process.env, LOCAL)
  const closed = new Set(routes.views.filter(({ hooks }) => isGuarded(hooks)).map(({ path }) => path))
  const guarded = routes.content.map(({ path }) => path).filter(path => closed.has(path))

  // Everybody can read the files that this makes, for example the search of the docs.
  const site = { name: config.name, url, content: routes.content.filter(({ path }) => !closed.has(path)) }
  const extras: Record<string, string> = site.content.length ? { 'llms.txt': llmsText(site) } : {}

  Object.assign(extras, pwa.extras, ...config.plugins.map(plugin => plugin.files?.(site)))

  await writeChanged(join(root, '.tsugo/config.json'), JSON.stringify(plainConfig(config), null, 2))
  await writeChanged(join(root, '.tsugo/manifest.json'), JSON.stringify(manifest, null, 2))
  await writeChanged(join(root, '.tsugo/types.d.ts'), typesFile(config, manifest, go?.routes))
  await writeChanged(join(root, '.tsugo/check.ts'), checkFile(manifest, go?.routes))

  const seo = { name: config.name, isAutomatic: config.seo, share: await findShare(root) }
  const assets = { ...bundled.assets, pwa: pwa.head, seo }
  const files = [...bundled.files, ...pwa.files]

  return { root, config, manifest, routes, assets, files, entry, extras, guarded, go }
}

/** These hooks can refuse a person. The build cannot know if they do it. */
export const isGuarded = ({ before, around }: HookSet) => before.length + around.length > 0

/** A static page has no server, so its hooks would never run. */
function refuseHooks(manifest: Manifest, { views }: Routes) {
  for (const [i, { hooks }] of views.entries()) {
    if (HOOKS.some(name => hooks[name].length)) {
      throw new TsugoError(`${manifest.views[i]!.file} has hooks, but the output is "static", with no server to run them`)
    }
  }
}

/** The config without functions: names of secrets, and never their values. */
export function plainConfig({ plugins, ...config }: LoadedConfig) {
  return { ...config, plugins: plugins.map(({ name, layouts, components, scripts, styles, jsxType, server, tasks }) => ({ name, layouts, components, scripts, styles, jsxType, server, tasks })) }
}

/** An editor reads these files, so they change only when their text changes. */
async function writeChanged(path: string, text: string) {
  const file = Bun.file(path)

  if ((await file.exists()) && (await file.text()) === text) return

  await Bun.write(path, text)
}
