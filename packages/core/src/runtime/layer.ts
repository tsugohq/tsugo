import type { LayerPlace, LayerView, PluginLayer } from '@tsugo/core/plugin'

/** A plugin that runs around each request, with its options. */
export type Layer = { module: PluginLayer; options: object }

/** The names that a plugin puts at the start of an address, for example /pt. */
export type Prefixes = { all: string[]; pages: string[] }

/** One line of the routes, for a GET. */
type Line = { path: string; kind?: LayerPlace['page']; fits: (address: string) => boolean }

const paths = new WeakMap<Request, string>()
const views = new WeakMap<Request, LayerView>()

/** The address of a request for the routes: /pt/shop is /shop. The request itself keeps the one of the browser. */
export const routePathOf = (request: Request): string | undefined => paths.get(request)

/** What the plugins say about the page of this request. */
export const viewOf = (request: Request): LayerView | undefined => views.get(request)

export function keepPlace(request: Request, path: string) {
  paths.set(request, path)
}

/** Two plugins can both add tags. The last one that knows the language wins. */
export function keepView(request: Request, { lang, head }: LayerView) {
  const old = views.get(request)

  views.set(request, { lang: lang ?? old?.lang, head: page => (old?.head?.(page) ?? '') + (head?.(page) ?? '') })
}

/** Finds the prefix of an address, and the page that has the rest of it. */
export function findPlace(address: string, lines: Line[], { all }: Prefixes): LayerPlace {
  const prefix = all.find(name => address === name || address.startsWith(`${name}/`))
  const complete = lines.find(({ fits }) => fits(address))

  if (!prefix) return { prefix: '', path: address, isOwn: false, page: complete?.kind }

  // The app has a file for this complete address, such as content/pt/about.md.
  if (complete && (complete.path === prefix || complete.path.startsWith(`${prefix}/`))) return { prefix, path: address, isOwn: true, page: complete.kind }

  // With two slashes at the start, a redirect would go to another site.
  const path = address.slice(prefix.length).replace(/^\/*/, '/')

  return { prefix, path, isOwn: false, page: lines.find(({ fits }) => fits(path))?.kind }
}

/** Compares an address with the path of a route: /orders/:id, or /files/*path. */
export function matcherOf(path: string): (address: string) => boolean {
  const parts = path.split('/').map(part => (part.startsWith(':') ? '[^/]+' : part.startsWith('*') ? '.+' : part.replaceAll('.', '\\.')))
  const pattern = new RegExp(`^${parts.join('/')}$`)

  return address => pattern.test(address)
}

/** The addresses of a page: /shop, and /pt/shop. A page of content/ is in one language, and a file of the app for /pt/shop replaces the copy. */
export function withPrefixes(path: string, isContent: boolean, others: string[], names: string[]): string[] {
  if (isContent || names.some(name => path === name || path.startsWith(`${name}/`))) return [path]

  return [path, ...names.map(name => name + (path === '/' ? '' : path)).filter(address => !others.includes(address))]
}

export const prefixesOf = (plugins: Array<{ layer?: { prefixes?: string[]; redirects?: string[] } }>): Prefixes => ({
  all: plugins.flatMap(({ layer }) => [...(layer?.prefixes ?? []), ...(layer?.redirects ?? [])]),
  pages: plugins.flatMap(({ layer }) => layer?.prefixes ?? []),
})

/** Writes the language in the tag <html>. */
export function withLang(html: string, lang: string | undefined): string {
  if (!lang) return html

  return html.replace(/<html\b([^>]*)>/i, (_, others: string) => `<html lang="${Bun.escapeHTML(lang)}"${others.replace(/\slang="[^"]*"/i, '')}>`)
}
