import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { OutputFiles } from '@tsugo/core/adapters/output'
import { PUBLIC_PATH } from '@tsugo/core/build/bundle'
import { pathsOf } from '@tsugo/core/build/paths'
import type { Project } from '@tsugo/core/build/prepare'
import { robots, sitemap } from '@tsugo/core/build/sitemap'
import type { HeadersConfig } from '@tsugo/core/config/define'
import { readUrl } from '@tsugo/core/config/address'
import { TsugoError } from '@tsugo/core/errors'
import { OFFLINE } from '@tsugo/core/pwa/head'
import { type App, createApp } from '@tsugo/core/runtime/app'
import { CSP_HEADER, policyOf } from '@tsugo/core/runtime/csp'
import { headersFile, SAFE_HEADERS } from '@tsugo/core/runtime/headers'
import { withPrefixes } from '@tsugo/core/runtime/layer'
import { hidesFromSearch } from '@tsugo/core/runtime/seo'

export type StaticResult = { out: string; pages: string[]; redirects: string[] }

/** Cloudflare drops a longer line, and says nothing. */
const LONGEST_LINE = 2000

/** Asks the app for each page and writes the answers. out/ changes only when all of them are good. */
export async function writeStatic(project: Project, settings: Record<string, string>, deps: Record<string, unknown>): Promise<StaticResult> {
  const { config, routes, assets } = project
  const url = readUrl(config.url, process.env)
  const app = createApp({ routes, settings, assets, deps, url, onError: rethrow })

  try {
    await app.ready

    return await writePages(project, app, url)
  } finally {
    // A timer of an initializer would keep the build open.
    await app.close()
  }
}

async function writePages(project: Project, app: App, url: string): Promise<StaticResult> {
  const { root, config, manifest, routes, assets, extras } = project
  const temporary = join(root, '.tsugo/out')
  const out = join(root, 'out')

  const policy = policyOf(config, process.env)

  const headers = headersFile({ ...SAFE_HEADERS, ...(policy ? { [CSP_HEADER]: policy } : {}) }, config.headers, PUBLIC_PATH)

  if (policy) await checkPolicy(root, policy)

  await checkHeaders(root, config.headers, headers)

  rmSync(temporary, { recursive: true, force: true })
  mkdirSync(temporary, { recursive: true })

  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), temporary, { recursive: true })

  const files = new OutputFiles(temporary)
  const pages: string[] = []
  const listed: string[] = []
  const redirects: string[] = []

  for (const { name, content } of project.files) await files.write(`${PUBLIC_PATH.slice(1)}${name}`, content)

  for (const [i, entry] of manifest.views.entries()) {
    const own = await pathsOf(entry, routes.views[i]!, routes.content)

    for (const path of own.flatMap(path => withPrefixes(path, Boolean(entry.content), manifest.views.map(view => view.path), routes.prefixes.all))) {
      const response = await ask(app, url, path, entry.file)
      const location = response.headers.get('location')

      if (location) {
        redirects.push(`${path} ${location} ${response.status}`)
      } else if (response.status === 200) {
        const html = await response.text()

        await files.page(path, html)

        pages.push(path)

        if (!hidesFromSearch(html)) listed.push(path)
      } else {
        throw new TsugoError(`${entry.file}: the page ${path} answered ${response.status}`)
      }
    }
  }

  const missing = await ask(app, url, '/_tsugo/404', 'the 404 page')

  await files.write('404.html', await missing.text())

  if (assets.pwa) {
    const offline = await ask(app, url, OFFLINE, 'the offline page')

    if (offline.status !== 200) throw new TsugoError(`The offline page answered ${offline.status}`)

    await files.page(OFFLINE, await offline.text())
  }

  await files.writeDefault('_headers', headers)
  await files.writeDefault('robots.txt', robots(url))
  await files.writeDefault('sitemap.xml', sitemap(url, listed))

  for (const [name, text] of Object.entries(extras)) await files.writeDefault(name, text)

  if (redirects.length) await files.write('_redirects', `${redirects.join('\n')}\n`)

  rmSync(out, { recursive: true, force: true })
  renameSync(temporary, out)

  return { out: relative(root, out), pages, redirects }
}

/** The policy must arrive at the browser, or the build stops. */
async function checkPolicy(root: string, policy: string) {
  if (policy.length > LONGEST_LINE) throw new TsugoError(`csp makes a line of ${policy.length} characters, and Cloudflare accepts ${LONGEST_LINE}. Use fewer addresses.`)

  const own = Bun.file(join(root, 'public/_headers'))

  if ((await own.exists()) && !/^\s+content-security-policy:/im.test(await own.text())) {
    throw new TsugoError(`public/_headers is yours, so tsugo cannot add "csp" to it. Write this line below "/*":\n\n  Content-Security-Policy: ${policy}\n`)
  }
}

/** The headers must arrive too. */
async function checkHeaders(root: string, config: HeadersConfig, text: string) {
  if (!Object.keys(config).length) return

  if (existsSync(join(root, 'public/_headers'))) throw new TsugoError('public/_headers is yours, so tsugo cannot add the "headers" of tsugo.config.ts to it. Keep only one of them.')

  const long = text.split('\n').find(line => line.length > LONGEST_LINE)

  if (long) throw new TsugoError(`headers makes a line of ${long.length} characters, and Cloudflare accepts ${LONGEST_LINE}: ${long.slice(0, 60)}...`)
}

function rethrow(error: unknown): never {
  throw error
}

async function ask(app: App, url: string, path: string, file: string): Promise<Response> {
  try {
    return await app.fetch(new Request(url + path))
  } catch (cause) {
    if (cause instanceof Error) cause.message = `${file} (${path}): ${cause.message}`

    throw cause
  }
}
