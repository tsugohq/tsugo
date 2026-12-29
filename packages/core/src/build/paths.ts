import type { ContentPage } from '@tsugo/core/content/types'
import { TsugoError } from '@tsugo/core/errors'
import type { ViewEntry } from '@tsugo/core/manifest/scan'
import type { ViewRoute } from '@tsugo/core/runtime/types'

/** The addresses of one file in a static site: one, or one for each item of `paths`. */
export async function pathsOf(entry: ViewEntry, route: ViewRoute, content: ContentPage[]): Promise<string[]> {
  if (!entry.params.length) return [entry.path]

  if (!route.view.paths) {
    throw new TsugoError(`${entry.file} has [${entry.params[0]}], so a static build needs "export function paths()" with the list of pages`)
  }

  const list = await route.view.paths({ content })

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
