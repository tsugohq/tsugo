import type { ContentPage } from '@tsugo/core'

import { isBelow } from '@tsugo/docs/paths'

export type Group = {
  /** The address of the folder. */
  folder: string
  title: string

  /** The index page of the folder. */
  index?: ContentPage

  /** The other pages of the folder. */
  pages: ContentPage[]
}

/** One tab for each first folder. The pages without a folder are the first tab. */
export type Tab = { folder: string; title: string; index?: ContentPage; first: ContentPage; groups: Group[] }

/** Puts the pages in groups, one for each folder. "start" is the title of the pages without a folder. */
export function makeMenu(content: ContentPage[], root: string, start: string): Group[] {
  const pages = content.filter(({ path }) => isBelow(path, root))
  const folders = new Set(pages.flatMap(({ path }) => foldersOf(path)))
  const groups = new Map<string, ContentPage[]>()

  for (const page of pages) {
    // guides/index.mdx is the first page of the group "guides", and not a page of the folder above.
    const isIndex = page.path === root || folders.has(page.path)
    const folder = isIndex ? page.path : parentOf(page.path)

    groups.set(folder, [...(groups.get(folder) ?? []), page])
  }

  const indexOf = (folder: string) => pages.find(({ path }) => path === folder)

  return [...groups]
    .sort(([a], [b]) => {
      if (a === root || b === root) return a === root ? -1 : 1

      return (indexOf(a)?.order ?? Infinity) - (indexOf(b)?.order ?? Infinity) || a.localeCompare(b)
    })
    .map(([folder, pages]) => {
      const index = indexOf(folder)

      return { folder, title: folder === root ? start : (index?.title ?? nameOf(folder)), index, pages: pages.filter(page => page !== index) }
    })
}

export const pagesOf = ({ index, pages }: Group) => (index ? [index, ...pages] : pages)

export function makeTabs(menu: Group[], root: string): Tab[] {
  const tabs = new Map<string, Group[]>()
  const base = root === '/' ? '' : root

  for (const group of menu) {
    const name = group.folder === root ? '' : group.folder.slice(base.length + 1).split('/')[0]
    const folder = name ? `${base}/${name}` : root

    tabs.set(folder, [...(tabs.get(folder) ?? []), group])
  }

  return [...tabs].map(([folder, groups]) => {
    const own = groups.find(group => group.folder === folder)

    return { folder, title: own?.title ?? nameOf(folder), index: own?.index, first: pagesOf(own ?? groups[0]!)[0]!, groups }
  })
}

/** /a/b/c is in /a/b and in /a. */
function foldersOf(path: string): string[] {
  const parent = parentOf(path)

  return parent === '/' ? [parent] : [parent, ...foldersOf(parent)]
}

function parentOf(path: string) {
  return path.slice(0, path.lastIndexOf('/')) || '/'
}

function nameOf(folder: string) {
  const name = folder.split('/').at(-1)!.replaceAll(/[-_]/g, ' ')

  return name.charAt(0).toUpperCase() + name.slice(1)
}
