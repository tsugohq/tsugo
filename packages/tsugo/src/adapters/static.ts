import { cpSync, existsSync, mkdirSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'

import { type Bundle, PUBLIC_PATH } from '#tsugo/build/bundle'
import type { LoadedConfig } from '#tsugo/config/load'
import { TsugoError } from '#tsugo/errors'
import type { Manifest, ViewEntry } from '#tsugo/manifest/scan'
import { createApp } from '#tsugo/runtime/app'
import type { AppParts, ViewRoute } from '#tsugo/runtime/types'

type StaticInput = {
  root: string
  config: LoadedConfig
  manifest: Manifest
  parts: AppParts
  files: Bundle['files']
}

export type StaticResult = { out: string; pages: string[]; redirects: string[] }

const HEADERS = `/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin

${PUBLIC_PATH}*
  Cache-Control: public, max-age=31536000, immutable
`

/** Asks the app for each page and writes the answers. out/ changes only when all of them are good. */
export async function writeStatic({ root, config, manifest, parts, files: assets }: StaticInput): Promise<StaticResult> {
  const temporary = join(root, '.tsugo/out')
  const out = join(root, 'out')

  rmSync(temporary, { recursive: true, force: true })
  mkdirSync(temporary, { recursive: true })

  if (existsSync(join(root, 'public'))) cpSync(join(root, 'public'), temporary, { recursive: true })

  const files = new OutputFiles(temporary)
  const app = createApp(parts)
  const pages: string[] = []
  const redirects: string[] = []

  for (const { name, content } of assets) await files.write(`${PUBLIC_PATH.slice(1)}${name}`, content)

  for (const [i, entry] of manifest.views.entries()) {
    for (const path of await pathsOf(entry, parts.views[i]!)) {
      const response = await ask(app, config.url, path, entry.file)
      const location = response.headers.get('location')

      if (location) {
        redirects.push(`${path} ${location} ${response.status}`)
      } else if (response.status === 200) {
        await files.page(path, await response.text())

        pages.push(path)
      } else {
        throw new TsugoError(`${entry.file}: the page ${path} answered ${response.status}`)
      }
    }
  }

  const missing = await ask(app, config.url, '/_tsugo/404', 'the 404 page')

  await files.write('404.html', await missing.text())
  await files.writeDefault('_headers', HEADERS)
  await files.writeDefault('robots.txt', `User-agent: *\nAllow: /\n\nSitemap: ${config.url}/sitemap.xml\n`)
  await files.writeDefault('sitemap.xml', sitemap(config.url, pages))

  if (redirects.length) await files.write('_redirects', `${redirects.join('\n')}\n`)

  rmSync(out, { recursive: true, force: true })
  renameSync(temporary, out)

  return { out: relative(root, out), pages, redirects }
}

async function ask(app: ReturnType<typeof createApp>, url: string, path: string, file: string): Promise<Response> {
  try {
    return await app.fetch(new Request(url + path))
  } catch (cause) {
    if (cause instanceof Error) cause.message = `${file} (${path}): ${cause.message}`

    throw cause
  }
}

/** The addresses of one file: one, or one for each item of `paths`. */
async function pathsOf(entry: ViewEntry, route: ViewRoute): Promise<string[]> {
  if (!entry.params.length) return [entry.path]

  if (!route.view.paths) {
    throw new TsugoError(`${entry.file} has [${entry.params[0]}], so a static build needs "export function paths()" with the list of pages`)
  }

  const list = await route.view.paths()

  if (!Array.isArray(list)) throw new TsugoError(`${entry.file}: paths() must return a list`)

  return list.map(params => {
    const segments = entry.path.split('/').map(part => {
      if (!part.startsWith(':')) return part

      const value = params[part.slice(1)]

      if (typeof value !== 'string' || !value || /[/\\\0]/.test(value) || value === '.' || value === '..') {
        throw new TsugoError(`${entry.file}: paths() has a value for "${part.slice(1)}" that is not valid: ${JSON.stringify(value)}`)
      }

      return encodeURIComponent(value)
    })

    return segments.join('/')
  })
}

function sitemap(url: string, pages: string[]): string {
  const items = pages.map(path => `  <url><loc>${escapeXml(url + path)}</loc></url>`)

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${items.join('\n')}\n</urlset>\n`
}

function escapeXml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\'', '&apos;').replaceAll('"', '&quot;')
}

/** Writes files, and refuses to write over a file of public/ or of another page. */
class OutputFiles {
  constructor(private folder: string) {}

  page(path: string, html: string) {
    const name = path === '/' ? 'index' : decodeURIComponent(path.slice(1))

    return this.write(`${name}.html`, html)
  }

  async write(name: string, content: string | Blob) {
    if (existsSync(join(this.folder, name))) {
      throw new TsugoError(`Two things write out/${name}: look in public/ and in the list of pages`)
    }

    await Bun.write(join(this.folder, name), content)
  }

  /** public/ can replace this file. */
  async writeDefault(name: string, content: string) {
    if (!existsSync(join(this.folder, name))) await this.write(name, content)
  }
}
