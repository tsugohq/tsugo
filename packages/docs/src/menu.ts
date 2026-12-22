import type { ContentPage } from 'tsugo'

import { isBelow } from '@tsugo/docs/paths'

export type Group = {
  title: string

  /** The index page of the folder. The title is its link. */
  index?: ContentPage
  pages: ContentPage[]
}

/** Puts the pages in groups, one for each folder. The pages of the first folder have no title. */
export function makeMenu(content: ContentPage[], root: string): Group[] {
  const pages = content.filter(({ path }) => isBelow(path, root))
  const folders = new Set(pages.map(({ path }) => parentOf(path)))
  const groups = new Map<string, ContentPage[]>()

  for (const page of pages) {
    // guides/index.mdx is the first page of the group "guides", and not a page of the folder above.
    const isIndex = page.path === root || folders.has(page.path)
    const folder = isIndex ? page.path : parentOf(page.path)
    const group = groups.get(folder) ?? []

    if (isIndex) group.unshift(page)
    else group.push(page)

    groups.set(folder, group)
  }

  const indexOf = (folder: string) => pages.find(({ path }) => path === folder)

  return [...groups]
    .sort(([a], [b]) => {
      if (a === root || b === root) return a === root ? -1 : 1

      return (indexOf(a)?.order ?? Infinity) - (indexOf(b)?.order ?? Infinity) || a.localeCompare(b)
    })
    .map(([folder, pages]) => {
      if (folder === root) return { title: '', pages }

      const index = indexOf(folder)

      return { title: index?.title ?? nameOf(folder), index, pages: pages.filter(page => page !== index) }
    })
}

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function nameOf(folder: string) {
  const name = folder.split('/').at(-1)!.replaceAll(/[-_]/g, ' ')

  return name.charAt(0).toUpperCase() + name.slice(1)
}
