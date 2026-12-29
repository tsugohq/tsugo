import { join } from 'node:path'

import { type Bridge, createBridge } from '@tsugo/core/bridge/process'
import { type Bundle, bundle } from '@tsugo/core/build/bundle'
import { buildGo, type GoBuild } from '@tsugo/core/build/go'
import { type MadePages, makePages, writePages } from '@tsugo/core/build/pages'
import { findShare } from '@tsugo/core/build/share'
import { checkFile, typesFile } from '@tsugo/core/build/types'
import { AT_START, LOCAL, readUrl } from '@tsugo/core/config/address'
import { type LoadedConfig, loadConfig, loadRoutes } from '@tsugo/core/config/load'
import { llmsFiles } from '@tsugo/core/content/llms'
import { withoutTop } from '@tsugo/core/content/top'
import { TsugoError } from '@tsugo/core/errors'
import { type Manifest, scan } from '@tsugo/core/manifest/scan'
import { foldersOf } from '@tsugo/core/plugin'
import { buildPwa } from '@tsugo/core/pwa/build'
import { connect } from '@tsugo/core/runtime/connect'
import { HOOKS } from '@tsugo/core/runtime/hooks'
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
  const pages = await makePages(root, config.plugins)
  const manifest = scan(root, config.output, await loadRoutes(root, config.output), foldersOf(config.plugins), isDev, pages)

  await writePages(root, pages)

  const [bundled, built] = await Promise.all([bundle(root, manifest, config, isDev, folder, pages), buildGo(root, manifest, isDev)])
  const { modules, entry } = bundled
  const pwa = await buildPwa(root, config, bundled)

  if (manifest.offline && !pwa.head) throw new TsugoError(`${manifest.offline.file} is for a PWA, and this app is not one. Add public/icon.png.`)

  const go = built ? { ...built, bridge: createBridge(built.binary, process.env) } : undefined
  const routes = connect(modules, manifest, config.plugins, config.lang, go && { routes: go.routes, ...go.bridge })

  if (config.output === 'static') refuseHooks(manifest, routes)

  // Only the server knows an address of the environment, and it writes that one in these texts when it starts.
  const isLater = typeof config.url !== 'string' && config.output === 'server' && !isDev
  const url = isLater ? AT_START : readUrl(config.url, process.env, LOCAL)
  const guarded = routes.content.filter(page => page.isGuarded).map(({ path }) => path)

  // Everybody can read the files that this makes, for example the search of the docs.
  const open = routes.content.filter(page => !page.isGuarded)
  const texts = textsOf(pages, manifest)
  const content = await Promise.all(open.map(async page => ({ ...page, source: page.file ? withoutTop(await Bun.file(join(root, page.file)).text()) : texts.get(page.path) ?? '' })))
  const site = { name: config.name, url, content }
  const made: Record<string, string> = Object.assign({}, pwa.extras, ...config.plugins.map(plugin => plugin.files?.(site)))
  const extras = { ...llmsFiles(site, made), ...made }

  await writeChanged(join(root, '.tsugo/config.json'), JSON.stringify(plainConfig(config), null, 2))
  await writeChanged(join(root, '.tsugo/manifest.json'), JSON.stringify(manifest, null, 2))
  await writeChanged(join(root, '.tsugo/types.d.ts'), typesFile(config, manifest, go?.routes))
  await writeChanged(join(root, '.tsugo/check.ts'), checkFile(manifest, go?.routes))

  const seo = { name: config.name, isAutomatic: config.seo, share: await findShare(root) }
  const assets = { ...bundled.assets, pwa: pwa.head, seo }
  const files = [...bundled.files, ...pwa.files]

  return { root, config, manifest, routes, assets, files, entry, extras, guarded, go }
}

/** The text of each page of a plugin that is on the site, by address. */
function textsOf(pages: MadePages, { views }: Manifest) {
  return new Map(views.filter(({ isMade }) => isMade).map(({ file, path }) => {
    const { text, markdown } = pages.get(file)!

    return [path, markdown ?? withoutTop(text)]
  }))
}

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
